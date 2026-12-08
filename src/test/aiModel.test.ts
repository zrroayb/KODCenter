import { describe, expect, it } from "vitest";
import { aiConfig, aiMissingReason } from "../../server/aiModel";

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
