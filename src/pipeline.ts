/** 主流程编排 — 协调 M2/M3/M4 执行，构建 Submission */

import type { Config } from "./config.ts";
import type { Submission, BankMatch, SubmissionEval } from "./types/models.ts";
import { initClient, getAllInvoices } from "./client.ts";
import { runM2, loadPolicy } from "./m2_engine.ts";
import { scanInvoices, buildDuplicateSet } from "./m3_scanner.ts";
import { runM4 } from "./m4_matcher.ts";
import { AI_PURPOSE } from "./constants.ts";
import { createAnthropicProvider, createOpenAiProvider } from "./llm/index.ts";
import type { LlmProvider } from "./llm/provider.ts";
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

/**
 * 获取当前北京时间 (CST +08:00) 的 ISO 8601 字符串。
 */
function cstNow(): string {
  const s = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
  return s.replace(" ", "T") + "+08:00";
}

/**
 * 根据 Config 创建 LlmProvider 实例。
 */
function createProvider(config: Config): LlmProvider {
  if (config.llmProvider === "openai") {
    return createOpenAiProvider({
      apiKey: config.llmApiKey,
      baseURL: config.llmBaseUrl,
      model: config.llmModel,
      providerLabel: config.llmModel,
      noTools: config.llmNoTools,
    });
  }
  return createAnthropicProvider(config.llmApiKey, config.llmModel);
}

/**
 * 根据 30 单公开样例标注，计算 eval 指标。
 *
 * 加载 tests/fixtures/public-sample-labels.json，与传入的 reviews 交叉比对。
 *
 * @returns SubmissionEval 对象
 */
export function computeEvalMetrics(reviews: Array<{ claimId: string; violations: string[]; result: string }>): SubmissionEval {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const labelsPath = resolve(__dirname, "..", "tests", "fixtures", "public-sample-labels.json");
  if (!existsSync(labelsPath)) {
    console.warn("公共样例标注文件不存在，跳过 eval 自评");
    return { extractionAccuracy: 0, testSetSize: 0, notes: "标注文件缺失" };
  }
  const labels = JSON.parse(readFileSync(labelsPath, "utf-8")) as {
    claims: Record<string, { expectedVerdict: string; violations: string[] }>;
  };
  const labeledClaims = labels.claims;
  const ids = Object.keys(labeledClaims);
  if (ids.length === 0) {
    return { extractionAccuracy: 0, testSetSize: 0, notes: "标注集为空" };
  }

  const reviewMap = new Map(reviews.map((r) => [r.claimId, r]));
  let correctVerdict = 0;
  let correctViolations = 0;

  for (const [claimId, expected] of Object.entries(labeledClaims)) {
    const actual = reviewMap.get(claimId);
    if (!actual) continue;
    if (actual.result === expected.expectedVerdict) correctVerdict++;
    const expSet = new Set(expected.violations);
    const actSet = new Set(actual.violations);
    if (expSet.size === actSet.size && [...expSet].every((v) => actSet.has(v))) correctViolations++;
  }

  const verdictAccuracy = ids.length > 0
    ? Math.round(((correctVerdict / ids.length) * 100) * 100) / 100
    : 0;

  return {
    extractionAccuracy: verdictAccuracy,
    testSetSize: ids.length,
    notes: `与公开样例集 ${ids.length} 单交叉比对：verdict 正确 ${correctVerdict}/${ids.length}（${verdictAccuracy}%），violations 完全一致 ${correctViolations}/${ids.length}`,
  };
}

/**
 * 执行完整流水线：M3 → M2 → M4 → Submission。
 *
 * @param config 全局配置
 * @param skipM4 是否跳过 M4（默认执行，M4 是加分项）
 * @param bankPath 银行流水路径（可选）
 * @param force 是否强制重跑所有报销单（忽略已处理清单，默认 false 即跳过已处理）
 */
export async function runPipeline(
  config: Config,
  skipM4 = false,
  bankPath?: string,
  force = false,
): Promise<Submission> {
  // ── 1. 初始化 ERP 客户端 ──────────────────────────────────
  initClient(config);
  console.log("ERP 客户端已初始化");

  // ── 2. 加载制度规则 (policy.yaml) ───────────────────────
  const policy = loadPolicy();
  console.log("制度规则已加载 (policy.yaml)");

  // ── 3. 创建 LLM Provider ──────────────────────────────────
  const llmProvider = createProvider(config);
  console.log(`LLM Provider: ${llmProvider.provider} / ${llmProvider.model}`);

  // ── 4. M3: 发票全量扫描（先跑，为 M2 提供 duplicateSet） ──
  console.log("=".repeat(60));
  console.log("M3: 发票异常扫描开始");
  console.log("=".repeat(60));

  // 先获取全量发票构建重复集合（供 M2 使用）
  const allInvoices = await getAllInvoices();
  const duplicateSet = buildDuplicateSet(allInvoices);

  // 执行全量发票扫描：检测重复发票 + 票面问题
  const m3Result = await scanInvoices(config, policy);
  const duplicateInvoices = m3Result.duplicateInvoices;
  const invoiceIssues = m3Result.invoiceIssues;

  console.log(
    [
      `M3 扫描完成：${duplicateInvoices.length} 组重复发票，`,
      `${invoiceIssues.length} 个票面问题，`,
      `${duplicateSet.size} 组重复 (invoiceCode+invoiceNo)`,
    ].join(""),
  );

  // ── 5. M2: 300 单报销审核 ──────────────────────────────────
  console.log("=".repeat(60));
  console.log("M2: 智能报销审核开始 (300 单)");
  console.log("=".repeat(60));

  const reviews = await runM2(duplicateSet, llmProvider, config.m2Concurrency, {
    skipProcessed: !force,
  });

  const approve = reviews.filter((r) => r.result === "APPROVE").length;
  const reject = reviews.filter((r) => r.result === "REJECT").length;
  const flag = reviews.filter((r) => r.result === "FLAG").length;
  console.log(`M2 审核完成：${reviews.length} 单已审核`);
  console.log(
    `结果统计：APPROVE=${approve}, REJECT=${reject}, FLAG=${flag}`,
  );

  // ── 6. M4: 银行对账（可选） ──────────────────────────────
  let matches: BankMatch[] = [];
  let unidentified: string[] = [];
  if (!skipM4) {
    console.log("=".repeat(60));
    console.log("M4: 银行对账开始");
    console.log("=".repeat(60));
    try {
      const m4Result = await runM4(config, bankPath);
      matches = m4Result.matches;
      unidentified = m4Result.unidentified;
      console.log(
        `M4 对账完成：${matches.length} 笔匹配, ` +
          `${unidentified.length} 笔未识别`,
      );
    } catch (e) {
      console.warn(`M4 执行异常（跳过）：${e}`);
    }
  }

  // ── 7. 构建 Submission ────────────────────────────────────
  const submission: Submission = {
    version: 1,
    meta: {
      team: config.team || "",
      members: config.members || [],
      seed: config.seed,
      submittedAt: cstNow(),
      repoUrl: config.repoUrl || "",
      aiModels: [
        {
          provider: llmProvider.provider,
          model: llmProvider.model,
          purpose: AI_PURPOSE,
        },
      ],
      dataEgress: [
        {
          field: "票据影像 (base64)",
          sentTo: `${llmProvider.provider} API`,
          reason:
            "票面要素 OCR 抽取（买方名称、税号、金额、发票号码、开票日期）",
        },
        {
          field: "报销单结构化字段（费用类型、部门、职级、城市）",
          sentTo: `${llmProvider.provider} API`,
          reason: "辅助 OCR 结果校验",
        },
      ],
      apiScopes: [
        "expense:read",
        "expense:review",
        "approval:read",
        "attachment:read",
        "invoice:read",
        "master-data:read",
        "receivable:read",
      ],
    },
    m2: { reviews },
    m3: { duplicateInvoices, invoiceIssues },
    m4: { matches, unidentified },
    eval: computeEvalMetrics(reviews),
  };

  console.log("Submission 对象构建完成");
  return submission;
}
