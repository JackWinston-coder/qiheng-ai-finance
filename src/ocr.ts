/** OCR 模块 — 基于 LlmProvider 的发票票据要素抽取 */

import type { OCExtraction, OcConfidenceResult, ConfidenceLevel } from "./types/models.ts";
import type { LlmProvider } from "./llm/provider.ts";

// ── 核心字段 ────────────────────────────────────────────────

const CORE_FIELDS: (keyof OCExtraction)[] = [
  "buyerName", "buyerTaxNo", "totalFen",
  "invoiceCode", "invoiceNo", "issuedOn",
];

export { CORE_FIELDS };

// ── 置信度判定 ──────────────────────────────────────────────

/**
 * 根据综合分数判定置信度等级。
 *
 *   HIGH   (≥0.85): OCR 结果可信，用于直接判定
 *   MEDIUM (≥0.40): OCR 结果存疑，触发 FLAG 人工复核
 *   LOW    (<0.40): OCR 结果不可用，放弃票面校验
 */
export function getConfidenceLevel(score: number): ConfidenceLevel {
  if (score >= 0.85) return "HIGH";
  if (score >= 0.40) return "MEDIUM";
  return "LOW";
}

/**
 * 综合字段完整度和 LLM 自我评估，计算 OCR 置信度。
 *
 *   score = fieldScore × 0.4 + llmScore × 0.6
 *
 * LLM 自我评估权重更高，因为模型自己知道什么时候看不清。
 * llmConfidence 为 0-100 的整数，由模型在 tool_use 中返回。
 * 未提供时默认 60（偏保守）。
 */
export function computeOcrConfidence(extraction: OCExtraction): OcConfidenceResult {
  // 1. 字段完整度
  let filled = 0;
  for (const field of CORE_FIELDS) {
    const v = extraction[field];
    if (v !== null && v !== undefined && v !== "") filled++;
  }
  const fieldScore = filled / CORE_FIELDS.length;

  // 2. LLM 自我评估 (0-100 → 0.0-1.0)，默认 60
  const rawLlm = extraction.llmConfidence ?? 60;
  const llmScore = Math.max(0, Math.min(100, rawLlm)) / 100;

  // 3. 综合分数 (LLM 自评权重 0.6)
  const score = fieldScore * 0.4 + llmScore * 0.6;

  // 4. 全 null 强制降为 LOW，分数上限 ≤0.3
  const level = filled === 0 ? "LOW" : getConfidenceLevel(score);
  const finalScore = filled === 0
    ? Math.round(Math.min(score, 0.3) * 10000) / 10000
    : Math.round(score * 10000) / 10000;

  return { score: finalScore, level };
}

// ── 公有函数 ──────────────────────────────────────────────────

/**
 * 从发票图片中提取结构化字段。
 * 委托给 LlmProvider 实现，与具体厂商解耦。
 */
export async function extractInvoiceFields(
  imageBytes: Buffer,
  mimeType: string,
  provider: LlmProvider,
): Promise<OCExtraction> {
  return provider.extractInvoice(imageBytes, mimeType);
}

/**
 * 判断一条附件记录是否值得送 OCR。
 * 条件：附件存在 且 attachment.migrated === true。
 */
export function shouldExtract(attachmentInfo: Record<string, any> | null): boolean {
  if (attachmentInfo === null || attachmentInfo === undefined) return false;
  return attachmentInfo.migrated === true;
}

/**
 * @deprecated 使用 computeOcrConfidence 替代。
 * 保留以维持向后兼容。
 */
export function computeConfidence(extraction: OCExtraction): number {
  return computeOcrConfidence(extraction).score;
}
