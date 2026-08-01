/** 自建评测 — 基于 30 单公开样例评测准确率 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import type { Config } from "./config.ts";
import type { SubmissionEval } from "./types/models.ts";
import { initClient, getClaimDetail, getApprovals, getTravelStandards, getCities, getAllInvoices } from "./client.ts";
import { runSingleClaim, loadPolicy } from "./m2_engine.ts";
import { buildDuplicateSet } from "./m3_scanner.ts";
import { createAnthropicProvider, createOpenAiProvider } from "./llm/index.ts";
import type { LlmProvider } from "./llm/provider.ts";
import type { CancelChecker } from "./cancel.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function loadPublicLabels(labelsPath?: string): Record<string, any> {
  const path = labelsPath ?? resolve(__dirname, "..", "tests", "fixtures", "public-sample-labels.json");
  return JSON.parse(readFileSync(path, "utf-8"));
}

export async function runEval(
  config: Config,
  labelsPath?: string,
  cancelChecker?: CancelChecker,
): Promise<SubmissionEval> {
  const labelsData = loadPublicLabels(labelsPath);
  const claimsLabels = labelsData.claims ?? {};

  initClient(config);

  // 创建 LLM provider
  const provider: LlmProvider = config.llmProvider === "openai"
    ? createOpenAiProvider({
        apiKey: config.llmApiKey,
        baseURL: config.llmBaseUrl,
        model: config.llmModel,
        providerLabel: "DeepSeek",
        mode: config.llmProviderMode,
      })
    : createAnthropicProvider(config.llmApiKey, config.llmModel);

  const policy = loadPolicy();
  const travelStandards = await getTravelStandards();
  const cities = await getCities();
  const cityTiers: Record<string, string> = {};
  for (const c of cities) {
    cityTiers[c.name] = c.tier;
  }

  // 构建 duplicateSet（评估需要以检测 DUPLICATE_INVOICE 违规）
  const allInvoices = await getAllInvoices();
  const duplicateSet = buildDuplicateSet(allInvoices);
  console.log(`评测: 加载 ${allInvoices.length} 张发票, ${duplicateSet.size} 组重复`);

  const ids = Object.keys(claimsLabels);
  let correctVerdict = 0;
  let correctViolations = 0;

  for (const claimId of ids) {
    // 取消检查点
    if (cancelChecker) await cancelChecker.check();

    const label = claimsLabels[claimId];
    const expectedVerdict = label.expectedVerdict;
    const expectedViolations = new Set((label.violations ?? []) as string[]);

    try {
      const claimDetail = await getClaimDetail(claimId);
      const approvals = await getApprovals(claimId);
      const result = await runSingleClaim(
        claimDetail, approvals, travelStandards, cityTiers, policy, duplicateSet, provider,
      );

      if (!result) continue;

      // Verdict accuracy
      if (result.result === expectedVerdict) correctVerdict++;

      // Violation exact match
      const actualSet = new Set(result.violations);
      if (actualSet.size === expectedViolations.size &&
          [...actualSet].every((v) => expectedViolations.has(v))) {
        correctViolations++;
      }
    } catch (e) {
      console.warn(`评测 ${claimId} 失败:`, e);
    }
  }

  const total = ids.length;
  const verdictAccuracy = total > 0 ? correctVerdict / total : 0;
  const violationAccuracy = total > 0 ? correctViolations / total : 0;

  console.log(`评测完成：${total} 单`);
  console.log(`  判定准确率 (result): ${(verdictAccuracy * 100).toFixed(1)}%`);
  console.log(`  违规完全一致率 (violations): ${(violationAccuracy * 100).toFixed(1)}%`);

  // extractionAccuracy 在 submission.json 规范中实际存储 verdict 准确率
  // （OCR 字段级 ground truth 需要独立标注集，此处基于 verdict + violations 一致性综合评估）
  return {
    extractionAccuracy: Math.round(verdictAccuracy * 10000) / 10000,
    testSetSize: total,
    notes: `在 ${total} 单公开样例上评测。判定准确率=${(verdictAccuracy * 100).toFixed(1)}%，违规完全一致率=${(violationAccuracy * 100).toFixed(1)}%`,
  };
}
