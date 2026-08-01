/** 配置管理 — 从 .env 加载 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Config {
  /** LLM provider: "anthropic" | "openai" */
  llmProvider: string;
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  /** Provider 调用模式（在 .env 配置，部署参数）：
   *  - "json"  默认。强制 JSON 模式，所有模型统一走 prompt 输出 JSON（最稳妥）
   *  - "tools" 强制 function calling（Claude/GPT/glm-4.6v-flash 等）
   *  - "auto"  按模型名自动判定（思考模型走 JSON，其余走 tools） */
  llmProviderMode: "json" | "tools" | "auto";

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

/**
 * 解析 .env 文件为 key-value 对象（每次调用都重新读文件，不缓存）
 * 兼容注释、空行、引号、= 两端空格
 */
function parseEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  try {
    const content = readFileSync(resolve(filePath), "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      // 去掉两端引号
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      result[key] = value;
    }
  } catch {
    // 文件不存在或读取失败，返回空对象
  }
  return result;
}

/**
 * 解析 LLM_PROVIDER_MODE，默认 "json"（最稳妥，所有模型统一走 JSON）。
 */
function parseProviderMode(v: string): "json" | "tools" | "auto" {
  return v === "tools" || v === "auto" ? v : "json";
}

/**
 * 加载配置：每次调用都重新读 .env 文件，确保用户在 settings 页面改的值即时生效
 * @param dotenvPath .env 文件路径，默认 ".env"
 */
export function loadConfig(dotenvPath?: string): Config {
  const path = dotenvPath ?? ".env";
  const env = parseEnvFile(path);

  // 同时 fallback 到 process.env（docker-compose 注入的 DATABASE_URL 等）
  const get = (key: string): string => env[key] ?? process.env[key] ?? "";

  return {
    llmProvider: get("LLM_PROVIDER") || "anthropic",
    llmApiKey: get("LLM_API_KEY") || get("ANTHROPIC_API_KEY") || "",
    llmBaseUrl: get("LLM_BASE_URL") || "https://api.anthropic.com",
    llmModel: get("LLM_MODEL") || "claude-sonnet-5-20251001",
    llmProviderMode: parseProviderMode(get("LLM_PROVIDER_MODE")),

    qihengApiKey: get("QIHENG_API_KEY") || "",
    qihengBaseUrl: get("QIHENG_BASE_URL") || "http://localhost:8081",
    dataDir: get("DATA_DIR") || "./data",
    rawDataDir: get("RAW_DATA_DIR") || "./data/raw",
    outputDir: get("OUTPUT_DIR") || "./data/outputs",
    seed: get("QIHENG_SEED") || "qiheng-2026-v1",
    team: get("TEAM_NAME") || "",
    members: (get("TEAM_MEMBERS") || "").split(",").map((m) => m.trim()).filter(Boolean),
    repoUrl: get("REPO_URL") || "",
    m2Concurrency: Math.max(1, parseInt(get("M2_CONCURRENCY") || "5", 10) || 1),
  };
}

export function validateConfig(config: Config): string[] {
  const errors: string[] = [];
  if (!config.llmApiKey) errors.push("LLM_API_KEY (或 ANTHROPIC_API_KEY) 未设置");
  if (!config.qihengApiKey) errors.push("QIHENG_API_KEY 未设置");
  return errors;
}
