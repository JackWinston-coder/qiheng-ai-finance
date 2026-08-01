// web/lib/env.ts
// 读写 .env 文件（web 配置页用）
// 路径解析：Docker 容器 WORKDIR=/app/web，.env 挂载在 /app/.env；本地开发 .env 在项目根

import fs from "node:fs/promises";
import path from "node:path";
import { accessSync } from "node:fs";

const ENV_PATH = (() => {
  const cwd = process.cwd();
  const parent = path.join(cwd, "..", ".env");
  const local = path.join(cwd, ".env");
  try {
    accessSync(parent);
    return parent;
  } catch {
    return local;
  }
})();

export interface EnvConfig {
  LLM_PROVIDER: string;
  LLM_API_KEY: string;
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  LLM_PROVIDER_MODE: string;
  QIHENG_API_KEY: string;
  QIHENG_BASE_URL: string;
  ERP_PORTAL_URL: string;
  TEAM_NAME: string;
  TEAM_MEMBERS: string;
  M2_CONCURRENCY: string;
}

/** 读 .env 为 key-value 对象 */
export async function readEnv(): Promise<EnvConfig> {
  try {
    const content = await fs.readFile(ENV_PATH, "utf-8");
    const config: Record<string, string> = {};
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      config[key] = value;
    }
    return {
      LLM_PROVIDER: config.LLM_PROVIDER ?? "anthropic",
      LLM_API_KEY: config.LLM_API_KEY ?? "",
      LLM_BASE_URL: config.LLM_BASE_URL ?? "https://api.anthropic.com",
      LLM_MODEL: config.LLM_MODEL ?? "claude-sonnet-5-20251001",
      LLM_PROVIDER_MODE: config.LLM_PROVIDER_MODE ?? "json",
      QIHENG_API_KEY: config.QIHENG_API_KEY ?? "",
      QIHENG_BASE_URL: config.QIHENG_BASE_URL ?? "http://qiheng:8081",
      ERP_PORTAL_URL: config.ERP_PORTAL_URL ?? "http://localhost:8080",
      TEAM_NAME: config.TEAM_NAME ?? "",
      TEAM_MEMBERS: config.TEAM_MEMBERS ?? "",
      M2_CONCURRENCY: config.M2_CONCURRENCY ?? "5",
    };
  } catch {
    return {
      LLM_PROVIDER: "anthropic",
      LLM_API_KEY: "",
      LLM_BASE_URL: "https://api.anthropic.com",
      LLM_MODEL: "claude-sonnet-5-20251001",
      LLM_PROVIDER_MODE: "json",
      QIHENG_API_KEY: "",
      QIHENG_BASE_URL: "http://qiheng:8081",
      ERP_PORTAL_URL: "http://localhost:8080",
      TEAM_NAME: "",
      TEAM_MEMBERS: "",
      M2_CONCURRENCY: "5",
    };
  }
}

/** 写 .env（保留注释，更新已有 key，追加新 key） */
export async function writeEnv(updates: Partial<EnvConfig>): Promise<void> {
  let content = "";
  try {
    content = await fs.readFile(ENV_PATH, "utf-8");
  } catch {
    // 文件不存在，用空内容
  }

  const lines = content.split("\n");
  const updatedLines: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      updatedLines.push(line);
      continue;
    }
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) {
      updatedLines.push(line);
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim();
    if (key in updates) {
      updatedLines.push(`${key}=${updates[key as keyof EnvConfig]}`);
      seen.add(key);
    } else {
      updatedLines.push(line);
    }
  }

  // 追加未处理的 key
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) {
      updatedLines.push(`${key}=${value}`);
    }
  }

  await fs.writeFile(ENV_PATH, updatedLines.join("\n"), "utf-8");
}

/** Key 掩码：sk-ant-abc123def456 → sk-a***456 */
export function maskKey(key: string): string {
  if (!key) return "";
  if (key.length < 10) return `${key.slice(0, 3)}***`;
  return `${key.slice(0, 4)}***${key.slice(-3)}`;
}
