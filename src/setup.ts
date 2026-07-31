/** 首次配置向导
 *
 * 当 .env 缺失或 Key 未配置时自动弹出，引导用户完成配置。
 * 配置完成后自动写入 .env，下次运行跳过。
 */

import * as readline from "readline";
import { writeFileSync, existsSync } from "fs";
import type { QihengClient } from "../libs/typescript/src/index.ts";

function ask(rl: readline.Interface, question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => resolve(answer.trim()));
  });
}

// ── 各步骤 ──────────────────────────────────────────────────────

async function askLlmProvider(rl: readline.Interface): Promise<string> {
  console.log();
  console.log("─".repeat(50));
  console.log("  🤖 第一步：AI 票据识别模型");
  console.log("─".repeat(50));
  console.log();
  console.log("  选择大模型供应商：");
  console.log("    [1] Anthropic Claude（推荐，原生多模态识别票据）");
  console.log("    [2] OpenAI 兼容（DeepSeek / 通义千问 / 智谱 GLM / 硅基流动）");
  console.log();

  while (true) {
    const a = await ask(rl, "  请输入 1 或 2（回车默认 1）：");
    if (!a || a === "1") return "anthropic";
    if (a === "2") return "openai";
    console.log("  ⚠️  请输入 1 或 2");
  }
}

async function askLlmKey(rl: readline.Interface, provider: string): Promise<{ key: string; baseUrl: string; model: string }> {
  console.log();
  console.log("─".repeat(50));
  console.log("  🔑 第二步：LLM API Key");
  console.log("─".repeat(50));
  console.log();

  if (provider === "anthropic") {
    console.log("  请前往 https://console.anthropic.com 创建 API Key。");
    console.log("  格式如：sk-ant-api03-xxx");
  } else {
    console.log("  支持 DeepSeek、通义千问、智谱 GLM、硅基流动 等 OpenAI 兼容接口。");
    console.log("  Key 格式如：sk-xxx");
  }
  console.log();

  let key = "";
  while (!key) {
    key = await ask(rl, "  API Key（必填）：");
    if (!key) console.log("  ⚠️  API Key 不能为空");
  }

  let baseUrl = "";
  if (provider === "openai") {
    baseUrl = await ask(rl, "  Base URL（回车默认 https://api.siliconflow.cn/v1）：");
    if (!baseUrl) baseUrl = "https://api.siliconflow.cn/v1";
  } else {
    baseUrl = "https://api.anthropic.com";
  }

  const model = await ask(rl, `  模型名称（回车默认 ${provider === "anthropic" ? "claude-sonnet-5-20251001" : "Qwen/Qwen3.6-35B-A3B"}）：`);

  return {
    key,
    baseUrl,
    model: model || (provider === "anthropic" ? "claude-sonnet-5-20251001" : "Qwen/Qwen3.6-35B-A3B"),
  };
}

async function askQihengKey(rl: readline.Interface): Promise<{ key: string; baseUrl: string }> {
  console.log();
  console.log("─".repeat(50));
  console.log("  🏢 第三步：启衡 ERP API Key");
  console.log("─".repeat(50));
  console.log();
  console.log("  请打开浏览器访问 http://localhost:8080");
  console.log("  登录后进入「开发者中心」→ 创建 API Key。");
  console.log();
  console.log("  需要勾选以下 7 个权限：");
  console.log("    expense:read     expense:review   approval:read");
  console.log("    attachment:read  invoice:read     master-data:read");
  console.log("    receivable:read");
  console.log();
  console.log("  格式如：qh_live_xxx");
  console.log();

  let key = "";
  while (!key) {
    key = await ask(rl, "  启衡 ERP API Key（必填）：");
    if (!key) console.log("  ⚠️  API Key 不能为空");
  }

  const baseUrl = await ask(rl, "  ERP 地址（回车默认 http://localhost:8081）：");

  // 尝试验证 Key
  const erpUrl = baseUrl || "http://localhost:8081";
  console.log();
  console.log("  ⏳ 验证 Key 有效性...");
  try {
    const { QihengClient } = await import("../libs/typescript/src/index.ts");
    const client = new QihengClient({ apiKey: key, baseUrl: erpUrl, maxRetries: 1, timeoutMs: 5000 });
    const me = await client.me() as { name?: string; scopes?: string[] };
    console.log(`  ✅ Key 有效（名称：${me.name ?? "未命名"}，权限：${(me.scopes ?? []).length} 个）`);
  } catch (e: any) {
    console.log(`  ⚠️  验证失败：${e.message ?? e}`);
    console.log("  将保存配置，但运行前请确保 Key 正确。");
  }

  console.log();
  return { key, baseUrl: erpUrl };
}

async function askTeamInfo(rl: readline.Interface): Promise<{ team: string; members: string }> {
  console.log();
  console.log("─".repeat(50));
  console.log("  👥 第四步：团队信息（可选）");
  console.log("─".repeat(50));
  console.log();

  const team = await ask(rl, "  队伍名称（回车跳过）：");
  const members = await ask(rl, "  成员姓名，逗号分隔（回车跳过）：");

  return { team, members };
}

// ── 写入 .env ───────────────────────────────────────────────────

function generateEnv(answers: {
  provider: string;
  llmKey: string;
  llmBaseUrl: string;
  llmModel: string;
  qihengKey: string;
  qihengBaseUrl: string;
  team: string;
  members: string;
}): string {
  const lines = [
    "# === OCR Provider（由配置向导自动生成） ===",
    `LLM_PROVIDER=${answers.provider}`,
    `LLM_API_KEY=${answers.llmKey}`,
    `LLM_BASE_URL=${answers.llmBaseUrl}`,
    `LLM_MODEL=${answers.llmModel}`,
    answers.provider === "openai" ? "# LLM_NO_TOOLS=false" : "",
    "",
    "# === Qiheng ERP ===",
    `QIHENG_API_KEY=${answers.qihengKey}`,
    `QIHENG_BASE_URL=${answers.qihengBaseUrl}`,
    `QIHENG_SEED=qiheng-2026-v1`,
    "",
    "# === Team ===",
    `TEAM_NAME=${answers.team}`,
    `TEAM_MEMBERS=${answers.members}`,
    "",
    "# === Concurrency ===",
    "M2_CONCURRENCY=5",
    "",
    "# === Project Paths ===",
    "DATA_DIR=./data",
    "RAW_DATA_DIR=./data/raw",
    "OUTPUT_DIR=./data/outputs",
    "",
  ];
  return lines.join("\n");
}

// ── 主入口 ──────────────────────────────────────────────────────

/**
 * 运行首次配置向导。
 * @returns true 表示配置完成，false 表示用户取消
 */
export async function runSetup(envPath: string = ".env"): Promise<boolean> {
  console.log();
  console.log("=".repeat(56));
  console.log("  启衡精密 · AI 财务提效 POC — 首次配置");
  console.log("=".repeat(56));
  console.log();
  console.log("  检测到配置缺失，请按提示完成设置（共 4 步）。");
  console.log("  中途可按 Ctrl+C 退出，下次运行会重新配置。");

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    // Step 1: LLM Provider
    const provider = await askLlmProvider(rl);

    // Step 2: LLM Key
    const llm = await askLlmKey(rl, provider);

    // Step 3: Qiheng Key
    const qiheng = await askQihengKey(rl);

    // Step 4: Team（可选）
    const team = await askTeamInfo(rl);

    // 生成 .env
    const envContent = generateEnv({
      provider,
      llmKey: llm.key,
      llmBaseUrl: llm.baseUrl,
      llmModel: llm.model,
      qihengKey: qiheng.key,
      qihengBaseUrl: qiheng.baseUrl,
      team: team.team,
      members: team.members,
    });

    writeFileSync(envPath, envContent, "utf-8");

    console.log("═".repeat(56));
    console.log();
    console.log(`  ✅ 配置已保存到 ${envPath}`);
    console.log("  现在开始执行审核任务...");
    console.log();

    return true;
  } catch (e: any) {
    if (e?.name === "ExitPromptError" || e?.code === "ERR_USE_AFTER_CLOSE") {
      console.log();
      console.log("  ⚠️  配置未完成，下次运行会重新配置。");
      return false;
    }
    throw e;
  } finally {
    rl.close();
  }
}
