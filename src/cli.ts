/** CLI 入口 — 启衡精密 · AI 财务提效 POC
 *
 * 三个命令覆盖日常操作：
 *
 *   npx tsx src/cli.ts run      全量执行 M2+M3+M4 → submission.json
 *   npx tsx src/cli.ts eval     自建评测（基于 30 单公开样例）
 *   npx tsx src/cli.ts status   查看输出统计
 */

import { Command } from "commander";
import { readFileSync, existsSync, readdirSync } from "fs";
import { resolve } from "path";
import * as readline from "readline";
import { loadConfig, validateConfig } from "./config.ts";
import { runPipeline } from "./pipeline.ts";
import { writeSubmission } from "./reporter.ts";
import { runEval } from "./eval.ts";
import { runSetup } from "./setup.ts";

/**
 * 确保配置完整。缺失时弹出交互式配置向导。
 * @returns 配置是否准备就绪
 */
let _configReady = false;
async function ensureConfig(envFile: string): Promise<boolean> {
  if (_configReady) return true;

  // quick check before full load
  const config = loadConfig(envFile);
  const errors = validateConfig(config);
  if (errors.length === 0) {
    _configReady = true;
    return true;
  }

  // 有缺失 → 启动向导
  const ok = await runSetup(envFile);
  if (ok) {
    _configReady = true;
  }
  return ok;
}

const DEFAULT_BANK_DIR = "./data/raw";

/**
 * 检查目录下是否有 CSV 文件。
 */
function hasCsvFiles(dir: string): boolean {
  try {
    return readdirSync(dir).some((f) => f.toLowerCase().endsWith(".csv"));
  } catch {
    return false;
  }
}

/**
 * 交互式提问：让用户输入银行流水路径，回车自动检测默认目录。
 */
function askBankPath(): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const csvDetected = hasCsvFiles(DEFAULT_BANK_DIR);

  return new Promise((resolvePath) => {
    const prompt = csvDetected
      ? `🏦 银行流水 CSV 路径（回车使用 ${DEFAULT_BANK_DIR}/）：`
      : `🏦 银行流水 CSV 路径（推荐放入 ${DEFAULT_BANK_DIR}/，回车跳过 M4）：`;

    rl.question(prompt, (answer) => {
      rl.close();
      const trimmed = answer.trim();

      if (!trimmed) {
        // 回车：自动检测默认目录
        if (csvDetected) {
          console.log(`   使用默认目录 ${DEFAULT_BANK_DIR}/\n`);
          resolvePath(DEFAULT_BANK_DIR);
        } else {
          console.log(`   ${DEFAULT_BANK_DIR}/ 下无 CSV 文件，跳过 M4。\n`);
          resolvePath("");
        }
      } else if (!existsSync(trimmed)) {
        console.log(`   ⚠️  路径不存在，将跳过 M4。\n`);
        resolvePath("");
      } else {
        console.log(`   已选择：${trimmed}\n`);
        resolvePath(trimmed);
      }
    });
  });
}

const program = new Command();

program
  .name("qiheng-ai")
  .description("启衡精密 · AI 财务提效 POC — 命令行工具")
  .version("1.0.0");

// ── run ─────────────────────────────────────────────────────

program
  .command("run")
  .description(
    "全量执行：M2 报销审核 + M3 发票扫描 + M4 银行对账 → submission.json",
  )
  .option("-o, --output <path>", "输出文件路径", "data/outputs/submission.json")
  .option("--skip-m4", "跳过 M4 银行对账")
  .option("--force", "强制重跑所有报销单（忽略已处理清单，重新消耗 LLM 调用）")
  .option("--env-file <path>", ".env 文件路径", ".env")
  .action(async (opts) => {
    // 1. 确保配置就绪（缺失时弹出向导）
    const ready = await ensureConfig(opts.envFile);
    if (!ready) {
      console.log("配置未完成，已退出。");
      process.exit(0);
    }

    // 2. 重新加载完整配置
    const config = loadConfig(opts.envFile);

    // 3. 打印 banner
    console.log("=".repeat(60));
    console.log("  启衡精密 · AI 财务提效 POC");
    console.log("=".repeat(60));
    console.log();
    if (opts.force) {
      console.log("  ⚠️  --force 已开启：将忽略已处理清单，重跑全部报销单");
      console.log();
    }

    // 3. 交互式：询问银行流水路径
    let bankPath: string | undefined;
    let skipM4 = opts.skipM4;
    if (!skipM4) {
      const answer = await askBankPath();
      if (!answer) {
        skipM4 = true; // 用户没输路径，跳过 M4
      } else {
        bankPath = answer;
      }
    }

    // 4. 执行流水线
    let submission;
    try {
      submission = await runPipeline(config, skipM4, bankPath, opts.force);
    } catch (e: any) {
      console.error(`\n执行失败：${e.message ?? e}`);
      console.error(e.stack);
      process.exit(1);
    }

    // 5. 写入 submission.json
    try {
      const outputPath = writeSubmission(submission, opts.output, true);
      console.log(`\n✅ 完成！submission.json → ${outputPath}`);
      console.log();
      console.log("下一步：");
      console.log(
        `  node deploy/qiheng-package/validate-submission.mjs ${opts.output}`,
      );
    } catch (e: any) {
      console.error(`\n❌ 校验失败：${e.message ?? e}`);
      process.exit(1);
    }
  });

// ── eval ────────────────────────────────────────────────────

program
  .command("eval")
  .description("自建评测：对 30 单公开样例评测准确率")
  .option("-l, --labels <path>", "公开样例标签文件路径")
  .option("--env-file <path>", ".env 文件路径", ".env")
  .action(async (opts) => {
    // 1. 确保配置就绪（缺失时弹出向导）
    const ready = await ensureConfig(opts.envFile);
    if (!ready) {
      console.log("配置未完成，已退出。");
      process.exit(0);
    }

    // 2. 重新加载完整配置
    const config = loadConfig(opts.envFile);

    // 3. 打印 banner
    console.log("=".repeat(60));
    console.log("  自建评测 — 基于 30 单公开样例");
    console.log("=".repeat(60));
    console.log();

    // 3. 执行评测
    try {
      const evalResult = await runEval(config, opts.labels);
      console.log();
      console.log(
        `  抽取准确率: ${(evalResult.extractionAccuracy * 100).toFixed(2)}%`,
      );
      console.log(`  测试集大小: ${evalResult.testSetSize}`);
      console.log(`  备注: ${evalResult.notes}`);
    } catch (e: any) {
      console.error(`\n❌ 评测失败：${e.message ?? e}`);
      console.error(e.stack);
      process.exit(1);
    }
  });

// ── status ──────────────────────────────────────────────────

program
  .command("status")
  .description("查看输出统计：读 submission.json 并展示摘要")
  .option(
    "-s, --submission <path>",
    "submission.json 路径",
    "data/outputs/submission.json",
  )
  .action(async (opts) => {
    const subPath = resolve(opts.submission);

    // 1. 读取文件
    let data: any;
    try {
      data = JSON.parse(readFileSync(subPath, "utf-8"));
    } catch {
      console.error(`❌ 文件不存在：${subPath}`);
      console.log("请先运行：npx tsx src/cli.ts run");
      process.exit(1);
    }

    // 2. 提取计数
    const reviews: any[] = data.m2?.reviews ?? [];
    const approve = reviews.filter(
      (r: any) => r.result === "APPROVE",
    ).length;
    const reject = reviews.filter(
      (r: any) => r.result === "REJECT",
    ).length;
    const flag = reviews.filter(
      (r: any) => r.result === "FLAG",
    ).length;

    const dupCount = (data.m3?.duplicateInvoices ?? []).length;
    const issueCount = (data.m3?.invoiceIssues ?? []).length;
    const matchCount = (data.m4?.matches ?? []).length;
    const unidentifiedCount = (data.m4?.unidentified ?? []).length;

    // 3. 打印摘要
    console.log("=".repeat(60));
    console.log("  提交摘要");
    console.log("=".repeat(60));
    console.log();
    console.log(
      `  团队: ${data.meta?.team}  |  成员: ${(
        data.meta?.members ?? []
      ).join(", ")}`,
    );
    console.log(`  seed: ${data.meta?.seed}`);
    console.log();
    console.log(`  M2 审核: ${reviews.length} 单`);
    console.log(`    APPROVE (建议通过): ${approve}`);
    console.log(`    REJECT  (建议驳回): ${reject}`);
    console.log(`    FLAG    (提请复核): ${flag}`);
    console.log();
    console.log(`  M3 发票: ${dupCount} 组重复, ${issueCount} 个票面问题`);
    console.log(
      `  M4 对账: ${matchCount} 笔匹配, ${unidentifiedCount} 笔未识别`,
    );
    console.log();
    console.log(
      `  评测: extractionAccuracy=${
        data.eval?.extractionAccuracy ?? "N/A"
      }`,
    );
    console.log();

    // 4. 快速格式检查
    const ids = new Set(reviews.map((r: any) => r.claimId));
    const noDupes = ids.size === reviews.length;
    const allLegalResult = reviews.every((r: any) =>
      ["APPROVE", "REJECT", "FLAG"].includes(r.result),
    );
    console.log("  格式校验：");
    console.log(`    ✅ reviews 条数: ${reviews.length}`);
    console.log(
      `    ${noDupes ? "✅" : "❌"} 无重复 claimId: ${ids.size === reviews.length}`,
    );
    console.log(
      `    ${allLegalResult ? "✅" : "❌"} result 合法: ${allLegalResult}`,
    );
  });

// ── 启动 ────────────────────────────────────────────────────

program.parse();
