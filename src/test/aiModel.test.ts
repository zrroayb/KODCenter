import { describe, expect, it } from "vitest";
import { aiConfig, aiErrorText, aiMissingReason, callAiModel } from "../../server/aiModel";

describe("AI provider selection", () => {
  it("an OpenAI-compatible key + model wins over Gemini", () => {
    const config = aiConfig({ AI_API_KEY: "k", AI_MODEL: "some-model", GEMINI_API_KEY: "g" });
    expect(config).toMatchObject({ provider: "openai-compatible", model: "some-model", baseUrl: "https://api.deepseek.com" });
    expect(aiConfig({ AI_API_KEY: "k", AI_MODEL: "m", AI_BASE_URL: "https://openrouter.ai/api/v1/" })?.baseUrl).toBe("https://openrouter.ai/api/v1");
  });
  it("falls back to Gemini, and says what is missing", () => {
    expect(aiConfig({ GEMINI_API_KEY: "g" })?.provider).toBe("gemini");
    expect(aiConfig({ AI_API_KEY: "k" })).toBeUndefined();
    expect(aiMissingReason({ AI_API_KEY: "k" })).toContain("AI_MODEL missing");
    expect(aiConfig({})).toBeUndefined();
  });
});

describe("AI overload handling", () => {
  const config = { provider: "gemini" as const, apiKey: "k", model: "main", baseUrl: "https://example.test", fallbackModel: "backup" };
  const ok = { candidates: [{ content: { parts: [{ text: "merhaba" }] } }] };
  const busy = { error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } };

  it("retries a 503 and succeeds without the fallback", async () => {
    const calls: string[] = [];
    const responses = [busy, ok];
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url));
      const body = responses.shift()!;
      return new Response(JSON.stringify(body), { status: body === busy ? 503 : 200 });
    }) as typeof fetch;
    const result = await callAiModel(config, { prompt: "x", temperature: 0, maxTokens: 10 }, undefined, { delays: [0, 0] });
    expect(result.ok).toBe(true);
    expect(result.text).toBe("merhaba");
    expect(calls.every((url) => url.includes("/models/main:"))).toBe(true);
  });

  it("falls back to the second model after repeated 503s and explains the failure in words", async () => {
    globalThis.fetch = (async (url: string) => {
      const backup = String(url).includes("/models/backup:");
      return new Response(JSON.stringify(backup ? ok : busy), { status: backup ? 200 : 503 });
    }) as typeof fetch;
    const result = await callAiModel(config, { prompt: "x", temperature: 0, maxTokens: 10 }, undefined, { delays: [0, 0] });
    expect(result.ok).toBe(true);
    expect(result.model).toBe("backup");

    globalThis.fetch = (async () => new Response(JSON.stringify(busy), { status: 503 })) as typeof fetch;
    const failed = await callAiModel({ ...config, fallbackModel: undefined }, { prompt: "x", temperature: 0, maxTokens: 10 }, undefined, { delays: [0] });
    expect(failed.ok).toBe(false);
    expect(aiErrorText(failed)).toContain("yoğun");
  });
});
