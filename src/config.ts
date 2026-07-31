/** 配置管理 — 从 .env 加载 */

import { config as dotenvConfig } from "dotenv";

export interface Config {
  /** LLM provider: "anthropic" | "openai" */
  llmProvider: string;
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  /** 设为 true 时禁用 function calling，改为 JSON prompt（DeepSeek-OCR 等专用模型） */
  llmNoTools: boolean;

  qihengApiKey: string;
  qihengBaseUrl: string;
  dataDir: string;
  rawDataDir: string;
  outputDir: string;
  seed: string;
  team: string;
  members: string[];

  /** GitHub/GitLab 仓库地址，写入 submission.json meta.repoUrl */
  repoUrl: string;

  /** M2 OCR 并发数，默认 5，最小 1 */
  m2Concurrency: number;
}

export function loadConfig(dotenvPath?: string): Config {
  dotenvConfig({ path: dotenvPath ?? ".env", override: false });

  return {
    llmProvider: process.env.LLM_PROVIDER ?? "anthropic",
    llmApiKey: process.env.LLM_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? "",
    llmBaseUrl: process.env.LLM_BASE_URL ?? "https://api.anthropic.com",
    llmModel: process.env.LLM_MODEL ?? "claude-sonnet-5-20251001",
    llmNoTools: process.env.LLM_NO_TOOLS === "true",

    qihengApiKey: process.env.QIHENG_API_KEY ?? "",
    qihengBaseUrl: process.env.QIHENG_BASE_URL ?? "http://localhost:8081",
    dataDir: process.env.DATA_DIR ?? "./data",
    rawDataDir: process.env.RAW_DATA_DIR ?? "./data/raw",
    outputDir: process.env.OUTPUT_DIR ?? "./data/outputs",
    seed: process.env.QIHENG_SEED ?? "qiheng-2026-v1",
    team: process.env.TEAM_NAME ?? "",
    members: (process.env.TEAM_MEMBERS ?? "").split(",").map((m) => m.trim()).filter(Boolean),
    repoUrl: process.env.REPO_URL ?? "",
    m2Concurrency: Math.max(1, parseInt(process.env.M2_CONCURRENCY ?? "5", 10) || 1),
  };
}

export function validateConfig(config: Config): string[] {
  const errors: string[] = [];
  if (!config.llmApiKey) errors.push("LLM_API_KEY (或 ANTHROPIC_API_KEY) 未设置");
  if (!config.qihengApiKey) errors.push("QIHENG_API_KEY 未设置");
  return errors;
}
