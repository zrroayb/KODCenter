// One model call for every AI feature (2026-12-08). The owner asked for DeepSeek instead of Gemini;
// DeepSeek's own API and OpenRouter both speak the OpenAI chat-completions protocol, so the provider is
// chosen by environment only:
//   AI_API_KEY (+ AI_BASE_URL, AI_MODEL) → OpenAI-compatible endpoint (DeepSeek: https://api.deepseek.com,
//   OpenRouter: https://openrouter.ai/api/v1). Model names are NOT hard-coded: the owner sets AI_MODEL.
//   Otherwise GEMINI_API_KEY → Google Gemini, as before.
// The CRT knowledge, system instructions and output guards are provider-independent: every model is
// "taught" the same rules and every answer is validated the same way.
import type { TelegramEnv } from "./http";

export type AiConfig = { provider: "openai-compatible" | "gemini"; apiKey: string; model: string; baseUrl: string; fallbackModel?: string };

export function aiConfig(env: TelegramEnv): AiConfig | undefined {
  if (env.AI_API_KEY) {
    if (!env.AI_MODEL) return undefined;
    return { provider: "openai-compatible", apiKey: env.AI_API_KEY, model: env.AI_MODEL, baseUrl: (env.AI_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, ""), fallbackModel: env.AI_FALLBACK_MODEL };
  }
  const gemini = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (gemini) return { provider: "gemini", apiKey: gemini, model: env.GEMINI_MODEL || "gemini-3.8-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta", fallbackModel: env.GEMINI_FALLBACK_MODEL };
  return undefined;
}

export function aiMissingReason(env: TelegramEnv): string {
  if (env.AI_API_KEY && !env.AI_MODEL) return "AI_MODEL missing (AI_API_KEY is set)";
  return "AI_API_KEY / GEMINI_API_KEY missing";
}

export type AiCall = { system?: string; prompt: string; temperature: number; maxTokens: number; json?: { schema: unknown } };
export type AiResult = { ok: boolean; status: number; body: unknown; text?: string; model?: string };

function extractGeminiParts(body: unknown): string | undefined {
  const candidates = (body as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })?.candidates;
  const parts = candidates?.[0]?.content?.parts;
  return parts?.map((part) => part.text ?? "").join("") || undefined;
}

// Overload / rate-limit answers are temporary ("model is currently experiencing high demand"):
// retry twice with a short backoff, then try GEMINI_FALLBACK_MODEL / AI_FALLBACK_MODEL if set.
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [1_000, 3_000];

export function isBusyStatus(status: number) {
  return RETRYABLE.has(status);
}

export async function callAiModel(config: AiConfig, call: AiCall, signal?: AbortSignal, options: { fallbackModel?: string; delays?: number[] } = {}): Promise<AiResult> {
  const delays = options.delays ?? RETRY_DELAYS_MS;
  let result = await callAiModelOnce(config, call, signal);
  for (const delay of delays) {
    if (result.ok || !RETRYABLE.has(result.status) || signal?.aborted) break;
    await new Promise((resolve) => globalThis.setTimeout(resolve, delay));
    result = await callAiModelOnce(config, call, signal);
  }
  const fallback = (options.fallbackModel ?? config.fallbackModel)?.trim();
  if (!result.ok && RETRYABLE.has(result.status) && fallback && fallback !== config.model && !signal?.aborted) {
    const second = await callAiModelOnce({ ...config, model: fallback }, call, signal);
    if (second.ok) return { ...second, model: fallback };
  }
  return result;
}

async function callAiModelOnce(config: AiConfig, call: AiCall, signal?: AbortSignal): Promise<AiResult> {
  if (config.provider === "openai-compatible") {
    // JSON mode needs the schema in words (no schema enforcement on these endpoints); the caller's
    // validators still check the result.
    const system = [call.system, call.json ? `Return ONLY one valid json object matching this JSON schema:\n${JSON.stringify(call.json.schema)}` : undefined].filter(Boolean).join("\n\n");
    const upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: call.prompt }],
        temperature: call.temperature,
        max_tokens: call.maxTokens,
        ...(call.json ? { response_format: { type: "json_object" } } : {})
      }),
      signal
    });
    const body = await upstream.json().catch(async () => ({ error: await upstream.text().catch(() => "") }));
    const text = (body as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]?.message?.content;
    return { ok: upstream.ok, status: upstream.status, body, text: typeof text === "string" ? text : undefined };
  }
  const upstream = await fetch(`${config.baseUrl}/models/${config.model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
    body: JSON.stringify({
      ...(call.system ? { systemInstruction: { parts: [{ text: call.system }] } } : {}),
      contents: [{ parts: [{ text: call.prompt }] }],
      generationConfig: {
        temperature: call.temperature,
        maxOutputTokens: call.maxTokens,
        ...(call.json ? { responseMimeType: "application/json", responseSchema: call.json.schema } : {})
      }
    }),
    signal
  });
  const body = await upstream.json().catch(async () => ({ error: await upstream.text().catch(() => "") }));
  return { ok: upstream.ok, status: upstream.status, body, text: extractGeminiParts(body) };
}

// A readable reason for a failed call. Overload answers become one plain sentence instead of the raw
// upstream JSON ("This model is currently experiencing high demand…").
export function aiErrorText(result: AiResult): string {
  if (result.status === 429) return "AI kotası doldu ya da çok sık istek var (429) — birkaç dakika sonra tekrar dene.";
  if (RETRYABLE.has(result.status)) return `AI sağlayıcısı şu an yoğun (${result.status}) — birazdan tekrar dene.`;
  return JSON.stringify(result.body).slice(0, 600);
}
