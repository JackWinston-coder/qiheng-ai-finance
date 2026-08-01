import { describe, it, expect } from "vitest";
import { classifyError } from "../src/errors.ts";

describe("classifyError", () => {
  it("ECONNREFUSED → ERP_UNREACHABLE", () => {
    const err = new Error("connect ECONNREFUSED 127.0.0.1:8081");
    const result = classifyError(err);
    expect(result.error_code).toBe("ERP_UNREACHABLE");
    expect(result.error_message).toContain("ERP");
  });

  it("401 → ERP_AUTH_FAILED or LLM_AUTH_FAILED", () => {
    const err = new Error("Request failed with status 401");
    const result = classifyError(err, "erp");
    expect(result.error_code).toBe("ERP_AUTH_FAILED");

    const result2 = classifyError(err, "llm");
    expect(result2.error_code).toBe("LLM_AUTH_FAILED");
  });

  it("429 → LLM_RATE_LIMIT", () => {
    const err = new Error("Request failed with status 429");
    const result = classifyError(err, "llm");
    expect(result.error_code).toBe("LLM_RATE_LIMIT");
  });

  it("unknown → INTERNAL", () => {
    const err = new Error("some weird error");
    const result = classifyError(err);
    expect(result.error_code).toBe("INTERNAL");
    expect(result.error_message).toContain("系统内部错误");
  });
});
