/** M2 报销单审核引擎 — 处理 ~300 张待审报销单，逐单 OCR + 10 规则 + 陷阱单处理 */

import * as yaml from "js-yaml";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

import type { ReviewResult, RuleContext, OCExtraction } from "./types/models.ts";
import type { LlmProvider } from "./llm/provider.ts";
import {
  getClaimDetail,
  getApprovals,
  getTravelStandards,
  getCities,
  getAttachmentContent,
  getAttachmentInfo,
  submitReview,
  hasSpecialApproveBefore,
  hasSpecialApproveAfter,
  iteratePendingClaims,
} from "./client.ts";
import { ALL_RULES } from "./rules.ts";
import { extractInvoiceFields, shouldExtract, computeOcrConfidence } from "./ocr.ts";
import { loadProcessedSet, saveProcessedSet } from "./processed-claims.ts";
import type { CancelChecker } from "./cancel.ts";

// ── Policy 加载 ────────────────────────────────────────────────

export function loadPolicy(policyPath?: string): Record<string, any> {
  const path = policyPath ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "policy.yaml");
  return yaml.load(readFileSync(path, "utf-8")) as Record<string, any>;
}

// ── 违规代码 → 中文原因 ─────────────────────────────────────────

function violationToReason(code: string): string {
  const map: Record<string, string> = {
    OVER_STANDARD_HOTEL: "住宿费超出该职级对应城市档标准",
    OVER_STANDARD_MEAL: "伙食补助超出该职级对应城市档标准",
    OVER_STANDARD_CITY_TRANSPORT: "市内交通补助超出该职级对应城市档标准",
    OVER_STANDARD_TRANSPORT_CLASS: "长途交通舱位超出该职级标准",
    INVOICE_TITLE_MISMATCH: "发票抬头与公司名称不符（以票面为准）",
    INVOICE_TAXNO_MISMATCH: "发票税号与公司税号不符（以票面为准）",
    DUPLICATE_INVOICE: "同一发票已被重复报销",
    MISSING_APPROVAL_OVERTIME_TAXI: "加班打车费缺少事前审批（费用报销管理办法 v3.2 第十三条）",
    MISSING_ATTACHMENT: "费用行缺少票据附件",
    AMOUNT_MISMATCH: "报销申报金额与票面金额不一致（以票面为准）",
  };
  return map[code] ?? code;
}

const NULLISH_STRINGS = new Set(["null", "n/a", "无", "na"]);

function isNullishString(s: string | null | undefined): boolean {
  if (!s || s === "") return true;
  return NULLISH_STRINGS.has(s.toLowerCase().trim());
}

async function _processClaim(
  claimDetail: Record<string, any>,
  approvals: any[],
  travelStandards: any[],
  cityTiers: Record<string, string>,
  policy: Record<string, any>,
  duplicateSet: Set<string>,
  provider: LlmProvider,
): Promise<ReviewResult | null> {
  const claimId = claimDetail.id as string;
  const ocrByLine: Record<number, OCExtraction> = {};
  const skippedReasons: string[] = [];

  // ── OCR 阶段：逐行提取票面信息 ──────────────────────────────

  for (const line of claimDetail.lines ?? []) {
    const lineNo = line.lineNo as number;
    const attachment = line.attachment as Record<string, any> | null | undefined;

    // 无附件则跳过
    if (!attachment?.id) continue;

    // 获取附件元信息
    let attInfo: Record<string, any> | null = null;
    try {
      attInfo = await getAttachmentInfo(attachment.id as string);
    } catch (err) {
      console.error(
        `[M2] Failed to get attachment info for claim ${claimId} line ${lineNo}:`,
        (err as Error).message ?? err,
      );
      skippedReasons.push(`费用行 ${lineNo}：无法获取附件信息`);
      continue;
    }

    if (!attInfo) {
      skippedReasons.push(`费用行 ${lineNo}：附件信息缺失`);
      continue;
    }

    // 判断是否需要 OCR（基于附件元信息）
    if (!shouldExtract(attInfo)) {
      if (attInfo.migrated === false) {
        skippedReasons.push(`费用行 ${lineNo}：票据未迁移，无法进行 OCR 校验`);
      }
      continue;
    }

    // migrated === true：附件已迁移，可下载原图进行 OCR
    let imageBuffer: Buffer | null = null;
    try {
      imageBuffer = await getAttachmentContent(attachment.id as string);
    } catch (err) {
      console.error(
        `[M2] Failed to download attachment for claim ${claimId} line ${lineNo}:`,
        (err as Error).message ?? err,
      );
      skippedReasons.push(`费用行 ${lineNo}：附件下载失败`);
      continue;
    }

    if (!imageBuffer) {
      skippedReasons.push(`费用行 ${lineNo}：附件内容为空`);
      continue;
    }

    const mimeType = (attInfo.mimeType as string) ?? (attachment.mimeType as string) ?? "image/jpeg";

    try {
      const extraction = await extractInvoiceFields(
        imageBuffer,
        mimeType,
        provider,
      );
      ocrByLine[lineNo] = extraction;
    } catch (err) {
      console.error(
        `[M2] OCR extraction failed for claim ${claimId} line ${lineNo}:`,
        (err as Error).message ?? err,
      );
      skippedReasons.push(`费用行 ${lineNo}：OCR 识别失败`);
    }
  }

  // ── 构建 RuleContext ─────────────────────────────────────────

  const ctx: RuleContext = {
    claim: claimDetail,
    approvals,
    travelStandards,
    cityTiers,
    policy,
    ocrByLine,
    duplicateSet,
  };

  // ── OCR 置信度预处理：清理不可靠字段 + 释放 rawResponse 内存 ──
  // rawResponse 是 LLM 原始响应 JSON（几 KB/条），规则判定用不到，清理掉降低内存占用

  let ocrLowCount = 0;

  for (const line of claimDetail.lines ?? []) {
    const ocr = ocrByLine[line.lineNo as number];
    if (!ocr) continue;

    const cr = computeOcrConfidence(ocr);

    if (cr.level === "LOW") {
      ocrLowCount++;
      ocr.buyerName = null;
      ocr.buyerTaxNo = null;
      ocr.totalFen = null;
    }

    // 释放 rawResponse（规则判定已完成，原始响应不再需要）
    ocr.rawResponse = undefined;
  }

  // ── 运行全部 10 条规则 ────────────────────────────────────────

  const violations: string[] = [];
  for (const rule of ALL_RULES) {
    try {
      const code = rule(ctx);
      if (code && !violations.includes(code)) {
        violations.push(code);
      }
    } catch (err) {
      console.error(
        `[M2] Rule "${rule.name}" crashed on claim ${claimId}:`,
        (err as Error).message ?? err,
      );
    }
  }

  // ── 构建原因列表（规则引擎判定完成后填充）──────────────────────

  const reasons: string[] = [];
  for (const v of violations) {
    if (!reasons.includes(v)) reasons.push(violationToReason(v));
  }

  // 汇总 OCR 置信度情况，不逐行赘述
  if (ocrLowCount > 0) {
    reasons.push(`${ocrLowCount} 行因 OCR 置信度不足跳过票面校验`);
  }
  if (skippedReasons.length > 0) {
    reasons.push(`${skippedReasons.length} 行无附件/未迁移/OCR失败`);
  }

  // 无违规时，补充说明审核结论
  if (violations.length === 0 && skippedReasons.length === 0 && ocrLowCount === 0) {
    reasons.push("费用类型、金额、发票与报销单一致，未发现违规");
  }

  // ── 置信度计算 ────────────────────────────────────────────────

  let confidence = 1.0;

  const ocrEntries = Object.values(ocrByLine);
  if (ocrEntries.length > 0) {
    // 取 OCR 结果平均置信度
    const avgOcrConfidence =
      ocrEntries.reduce((sum, o) => sum + o.confidence, 0) / ocrEntries.length;
    confidence *= avgOcrConfidence;
  }

  // 有未迁移/跳过 OCR 的行，降低置信度
  if (skippedReasons.length > 0) {
    confidence *= Math.pow(0.85, skippedReasons.length);
  }

  // 融合 computeOcrConfidence 聚合置信度（如可用）
  if (ocrEntries.length > 0) {
    // 取所有 OCR 条目的 computeOcrConfidence().score 均值作为聚合参考
    try {
      const aggSum = ocrEntries.reduce((sum, o) => sum + computeOcrConfidence(o).score, 0);
      const agg = aggSum / ocrEntries.length;
      if (!Number.isNaN(agg)) {
        confidence = (confidence + agg) / 2;
      }
    } catch {
      // computeOcrConfidence 不可用时忽略，沿用降权结果
    }
  }

  // 夹紧至 [0, 1] 并四舍五入到 4 位小数
  confidence = Math.max(0, Math.min(1, Math.round(confidence * 10000) / 10000));

  // ── 结果判定 ──────────────────────────────────────────────────

  const submittedAt = (claimDetail.submittedAt as string) ?? "";
  let result: "APPROVE" | "REJECT" | "FLAG";

  if (violations.length > 0 && hasSpecialApproveBefore(approvals, submittedAt)) {
    // 存在事前特批：清除所有违规，直接批准
    violations.length = 0;
    reasons.length = 0;
    reasons.push("存在事前特批记录，违规豁免，准予报销");
    result = "APPROVE";
  } else if (violations.length > 0 && hasSpecialApproveAfter(approvals, submittedAt)) {
    // 存在事后补办特批：保留违规，标记 FLAG（非 REJECT）
    reasons.push("存在事后补办特批记录，请财务人工复核");
    result = "FLAG";
  } else if (violations.length > 0) {
    result = "REJECT";
  } else {
    result = "APPROVE";
  }

  // ── 构建审核结果 ──────────────────────────────────────────────

  return {
    claimId,
    result,
    violations: [...violations],
    reasons,
    confidence,
    ocrExtractions: ocrByLine,
  };
}

// ── 并发工具 ────────────────────────────────────────────────────

/**
 * 并发处理数组，保持输出顺序与输入一致。
 * 最多同时运行 `concurrency` 个任务。单个任务失败返回 null 且不阻断其他任务。
 *
 * @param items  输入数组
 * @param concurrency 最大并发数（最小 1）
 * @param fn     处理函数，接收 (item, index)
 * @param onError 可选错误回调，接收 Error
 * @returns 结果数组，与 items 一一对应；失败的槽位为 null
 */
export async function runConcurrently<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  onError?: (err: Error) => void,
): Promise<(R | null)[]> {
  if (items.length === 0) return [];

  const limit = Math.max(1, concurrency);
  const results: (R | null)[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      try {
        results[idx] = await fn(items[idx], idx);
      } catch (err) {
        results[idx] = null;
        if (onError) {
          onError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);

  return results;
}

// ── 公开接口：单条审核（供 eval 使用，不提交 ERP）────────────

export async function runSingleClaim(
  claimDetail: Record<string, any>,
  approvals: any[],
  travelStandards: any[],
  cityTiers: Record<string, string>,
  policy: Record<string, any>,
  duplicateSet: Set<string>,
  provider: LlmProvider,
): Promise<ReviewResult | null> {
  try {
    return await _processClaim(
      claimDetail,
      approvals,
      travelStandards,
      cityTiers,
      policy,
      duplicateSet,
      provider,
    );
  } catch (err) {
    console.error(
      `[M2] runSingleClaim failed for ${claimDetail?.id ?? "unknown"}:`,
      (err as Error).message ?? err,
    );
    return null;
  }
}

// ── 主入口：批量审核 ────────────────────────────────────────────

export interface RunM2Options {
  /** 是否跳过已处理的报销单（默认 false，即不跳过） */
  skipProcessed?: boolean;
  /** 已处理清单文件路径（不传用默认 data/processed-claims.json） */
  processedPath?: string;
}

/** M2 阶段进度事件（与 PipelineProgress 的 M2 形态结构兼容） */
export interface M2Progress {
  phase: "M2";
  current: number;
  total: number;
  detail?: {
    approve?: number;
    reject?: number;
    flag?: number;
  };
}

/** 每 N 单落盘一次 checkpoint，防止崩溃丢失进度 */
const CHECKPOINT_INTERVAL = 10;

/** 流式拉取的批次大小（每次从 ERP 拉取这么多个报销单摘要，处理完再拉下一批）
 * 设为 concurrency * 2 保证 worker 有活干的同时内存可控 */
const FETCH_BATCH_SIZE = 50;

export async function runM2(
  duplicateSet: Set<string>,
  provider: LlmProvider,
  concurrency = 5,
  options?: RunM2Options,
  claimIds?: string[],
  onProgress?: (p: M2Progress) => void,
  cancelChecker?: CancelChecker,
): Promise<ReviewResult[]> {
  // 选单审核分支：指定 claimIds 时绕过 processedSet，按 ID 批量拉取
  if (claimIds && claimIds.length > 0) {
    return runM2ByIds(claimIds, duplicateSet, provider, concurrency, onProgress, cancelChecker);
  }
  // 1. 一次性加载参考数据
  console.log("[M2] Loading reference data...");
  const travelStandards = await getTravelStandards();
  const cities = await getCities();
  const policy = loadPolicy();

  // 加载已处理清单（仅当需要跳过时）
  const processedSet = options?.skipProcessed
    ? loadProcessedSet(options?.processedPath)
    : new Set<string>();
  if (options?.skipProcessed) {
    console.log(`[M2] 已处理清单: ${processedSet.size} 单（将跳过）`);
  }

  // 2. 构建 cityTiers 字典
  const cityTiers: Record<string, string> = {};
  for (const c of cities) {
    cityTiers[c.name] = (c.tier as string) ?? "TIER3";
  }

  console.log(
    `[M2] Loaded ${travelStandards.length} travel standards, ${cities.length} cities.`,
  );

  // 3. 流式拉取待审报销单（分批，避免一次性全量加载到内存）
  console.log("[M2] Streaming pending claims (batch size = " + FETCH_BATCH_SIZE + ")...");

  const allValidResults: ReviewResult[] = [];
  let totalSeen = 0;
  let skippedProcessed = 0;
  let skippedCount = 0;
  let newlyProcessed = 0;
  let batchNo = 0;

  // 收集一批 claim summary → 处理 + 回写 → 拉下一批
  let batch: any[] = [];

  for await (const claimSummary of iteratePendingClaims()) {
    totalSeen++;
    batch.push(claimSummary);

    if (batch.length >= FETCH_BATCH_SIZE) {
      batchNo++;
      const { processed, skippedProc, skippedErr, newProc } = await processAndSubmitBatch(
        batch,
        batchNo,
        concurrency,
        travelStandards,
        cityTiers,
        policy,
        duplicateSet,
        provider,
        processedSet,
        options,
        totalSeen,
        onProgress,
        allValidResults,
        cancelChecker,
      );
      allValidResults.push(...processed);
      skippedProcessed += skippedProc;
      skippedCount += skippedErr;
      newlyProcessed += newProc;
      batch = [];
    }
  }

  // 处理最后一批（不足 FETCH_BATCH_SIZE）
  if (batch.length > 0) {
    batchNo++;
    const { processed, skippedProc, skippedErr, newProc } = await processAndSubmitBatch(
      batch,
      batchNo,
      concurrency,
      travelStandards,
      cityTiers,
      policy,
      duplicateSet,
      provider,
      processedSet,
      options,
      totalSeen,
      onProgress,
      allValidResults,
      cancelChecker,
    );
    allValidResults.push(...processed);
    skippedProcessed += skippedProc;
    skippedCount += skippedErr;
    newlyProcessed += newProc;
  }

  console.log(`[M2] 流式拉取完成，共 ${totalSeen} 单，分 ${batchNo} 批处理`);

  // 全部结束后再落盘一次（捕获未到 checkpoint 间隔的尾部单据）
  if (options?.skipProcessed && newlyProcessed > 0) {
    saveProcessedSet(processedSet, options?.processedPath);
    console.log(
      `[M2] 已处理清单已更新: 新增 ${newlyProcessed} 单, 累计 ${processedSet.size} 单`,
    );
  }

  // 4. 汇总输出
  const approved = allValidResults.filter((r) => r.result === "APPROVE").length;
  const rejected = allValidResults.filter((r) => r.result === "REJECT").length;
  const flagged = allValidResults.filter((r) => r.result === "FLAG").length;

  console.log("\n========================================");
  console.log("         M2 Review Summary");
  console.log("========================================");
  console.log(`  Total pending : ${totalSeen}`);
  console.log(`  Processed     : ${allValidResults.length}`);
  console.log(`  Skipped       : ${skippedCount}`);
  if (skippedProcessed > 0) {
    console.log(`  Skipped (已处理) : ${skippedProcessed}`);
  }
  console.log(`  APPROVE       : ${approved}`);
  console.log(`  REJECT        : ${rejected}`);
  console.log(`  FLAG          : ${flagged}`);
  console.log("========================================\n");

  return allValidResults;
}

/**
 * 处理一批报销单：并发审核 + 并发回写 ERP + checkpoint 落盘。
 * 将"处理"和"回写"合并到同一个 runConcurrently，避免两段串行。
 */
async function processAndSubmitBatch(
  batch: any[],
  batchNo: number,
  concurrency: number,
  travelStandards: any[],
  cityTiers: Record<string, string>,
  policy: Record<string, any>,
  duplicateSet: Set<string>,
  provider: LlmProvider,
  processedSet: Set<string>,
  options: RunM2Options | undefined,
  totalSeen: number,
  onProgress?: (p: M2Progress) => void,
  allValidResultsSoFar?: ReviewResult[],
  cancelChecker?: CancelChecker,
): Promise<{
  processed: ReviewResult[];
  skippedProc: number;
  skippedErr: number;
  newProc: number;
}> {
  let skippedProc = 0;
  let skippedErr = 0;
  let newProc = 0;
  let batchDone = 0; // batch 内已完成数（含跳过/失败），用于真实进度
  const processed: ReviewResult[] = [];

  // 并发处理 + 回写（一个 worker 完成一单的"审核 + 回写"全流程）
  const results = await runConcurrently(
    batch,
    concurrency,
    async (claimSummary) => {
      const claimId = claimSummary.id as string;

      // 取消检查点（每单前检查，间隔 3s 由 CancelChecker 内部节流）
      if (cancelChecker) await cancelChecker.check();

      // 跳过已处理
      if (options?.skipProcessed && processedSet.has(claimId)) {
        skippedProc++;
        batchDone++;
        return null;
      }

      let reviewResult: ReviewResult | null = null;
      try {
        const claimDetail = await getClaimDetail(claimId);
        const approvals = await getApprovals(claimId);
        reviewResult = await _processClaim(
          claimDetail,
          approvals,
          travelStandards,
          cityTiers,
          policy,
          duplicateSet,
          provider,
        );
      } catch (err) {
        console.error(
          `[M2] Failed to process claim ${claimId}:`,
          (err as Error).message ?? err,
        );
        skippedErr++;
        batchDone++;
        if (batchDone % 10 === 0 || batchDone === batch.length) {
          console.log(`[M2] Batch ${batchNo}: ${batchDone}/${batch.length} done (total ${totalSeen} seen)`);
        }
        return null;
      }

      if (!reviewResult) {
        skippedErr++;
        batchDone++;
        if (batchDone % 10 === 0 || batchDone === batch.length) {
          console.log(`[M2] Batch ${batchNo}: ${batchDone}/${batch.length} done (total ${totalSeen} seen)`);
        }
        return null;
      }

      // 回写 ERP（并发化，每单独立回写）
      try {
        await submitReview(
          reviewResult.claimId,
          reviewResult.result,
          reviewResult.reasons,
          reviewResult.confidence,
        );

        // 回写成功 → 追加到已处理清单 + checkpoint 落盘
        if (options?.skipProcessed) {
          processedSet.add(reviewResult.claimId);
          newProc++;
          if (newProc % CHECKPOINT_INTERVAL === 0) {
            saveProcessedSet(processedSet, options?.processedPath);
          }
        }
      } catch (err) {
        console.error(
          `[M2] Failed to submit review for claim ${reviewResult.claimId}:`,
          (err as Error).message ?? err,
        );
      }

      // 进度日志：用 batch 内已完成数，每 10 单或末尾打印一次
      batchDone++;
      if (batchDone % 10 === 0 || batchDone === batch.length) {
        console.log(`[M2] Batch ${batchNo}: ${batchDone}/${batch.length} done (total ${totalSeen} seen)`);
      }

      return reviewResult;
    },
    (err) => {
      skippedErr++;
      batchDone++;
      console.error(`[M2] Worker error: ${err.message}`);
    },
  );

  for (const r of results) {
    if (r) processed.push(r);
  }

  // onProgress 回调（全量模式：用累计结果统计 approve/reject/flag）
  if (onProgress) {
    const combined = [...(allValidResultsSoFar ?? []), ...processed];
    const approveSoFar = combined.filter((r) => r.result === "APPROVE").length;
    const rejectSoFar = combined.filter((r) => r.result === "REJECT").length;
    const flagSoFar = combined.filter((r) => r.result === "FLAG").length;
    onProgress({
      phase: "M2",
      current: totalSeen,
      total: totalSeen, // 流式模式 total 持续增长
      detail: { approve: approveSoFar, reject: rejectSoFar, flag: flagSoFar },
    });
  }

  return { processed, skippedProc, skippedErr, newProc };
}

/**
 * 选单审核：按指定 claimIds 拉 detail 并处理，绕过 processedSet。
 * 复用 _processClaim（判定逻辑零改动），数据拉取从流式改为按 ID 批量。
 */
async function runM2ByIds(
  claimIds: string[],
  duplicateSet: Set<string>,
  provider: LlmProvider,
  concurrency: number,
  onProgress?: (p: M2Progress) => void,
  cancelChecker?: CancelChecker,
): Promise<ReviewResult[]> {
  console.log(`[M2] 选单审核：${claimIds.length} 单`);

  // 1. 加载参考数据
  const travelStandards = await getTravelStandards();
  const cities = await getCities();
  const policy = loadPolicy();

  const cityTiers: Record<string, string> = {};
  for (const c of cities) {
    cityTiers[c.name] = (c.tier as string) ?? "TIER3";
  }

  const total = claimIds.length;
  const results: ReviewResult[] = [];
  let processed = 0;

  // 2. 并发拉取 detail + approvals，处理（复用 _processClaim）
  const processed_results = await runConcurrently(
    claimIds.map((id) => ({ id })),
    concurrency,
    async (claimSummary) => {
      const claimId = claimSummary.id as string;
      // 取消检查点
      if (cancelChecker) await cancelChecker.check();
      try {
        const claimDetail = await getClaimDetail(claimId);
        const approvals = await getApprovals(claimId);
        const reviewResult = await _processClaim(
          claimDetail,
          approvals,
          travelStandards,
          cityTiers,
          policy,
          duplicateSet,
          provider,
        );
        return reviewResult;
      } catch (err) {
        console.error(
          `[M2] 选单审核失败 ${claimId}:`,
          (err as Error).message ?? err,
        );
        return null;
      }
    },
    (err) => {
      console.error(`[M2] Worker error: ${err.message}`);
    },
  );

  // 3. 回写 ERP + 进度推送（选单审核也回写，但不更新 processedSet）
  for (const r of processed_results) {
    if (!r) {
      processed++;
      continue;
    }
    try {
      await submitReview(r.claimId, r.result, r.reasons, r.confidence);
    } catch (err) {
      console.error(
        `[M2] 回写失败 ${r.claimId}:`,
        (err as Error).message ?? err,
      );
    }
    results.push(r);
    processed++;

    const approve = results.filter((x) => x.result === "APPROVE").length;
    const reject = results.filter((x) => x.result === "REJECT").length;
    const flag = results.filter((x) => x.result === "FLAG").length;
    onProgress?.({
      phase: "M2",
      current: processed,
      total,
      detail: { approve, reject, flag },
    });
  }

  console.log(`[M2] 选单审核完成：${results.length}/${total} 单成功`);
  return results;
}
