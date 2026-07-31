/** Config 单元测试 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadConfig, validateConfig } from "../config.ts";

describe("loadConfig - m2Concurrency", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    // 清除相关环境变量
    delete process.env.M2_CONCURRENCY;
  });

  afterEach(() => {
    // 恢复
    process.env = { ...saved };
  });

  it("defaults to 5 when M2_CONCURRENCY not set", () => {
    // 确保没有 LLM_API_KEY 干扰（loadConfig 不会报错，只是值为空）
    delete process.env.LLM_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const config = loadConfig();
    expect(config.m2Concurrency).toBe(5);
  });

  it("parses M2_CONCURRENCY from env", () => {
    delete process.env.LLM_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.M2_CONCURRENCY = "10";
    const config = loadConfig();
    expect(config.m2Concurrency).toBe(10);
  });

  it("clamps M2_CONCURRENCY=0 to 1", () => {
    delete process.env.LLM_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.M2_CONCURRENCY = "0";
    const config = loadConfig();
    expect(config.m2Concurrency).toBe(1);
  });

  it("clamps negative M2_CONCURRENCY to 1", () => {
    delete process.env.LLM_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.M2_CONCURRENCY = "-5";
    const config = loadConfig();
    expect(config.m2Concurrency).toBe(1);
  });
});
