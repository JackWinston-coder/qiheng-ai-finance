/** submission.json 生成与校验
 *
 * 校验逻辑与 deploy/qiheng-package/validate-submission.mjs 保持一致。
 */

import { writeFileSync, mkdirSync } from "fs";
import { dirname, resolve } from "path";
import type {
  Submission,
  ReviewResult,
  DuplicateInvoice,
  InvoiceIssue,
  BankMatch,
} from "./types/models.ts";

// ── 常量 ──────────────────────────────────────────────────────
//  与校验脚本保持一致的合法取值集合

/** M2 违规代码合法取值 */
export const VIOLATION_CODES = new Set([
  "OVER_STANDARD_HOTEL",
  "OVER_STANDARD_MEAL",
  "OVER_STANDARD_CITY_TRANSPORT",
  "OVER_STANDARD_TRANSPORT_CLASS",
  "INVOICE_TITLE_MISMATCH",
  "INVOICE_TAXNO_MISMATCH",
  "DUPLICATE_INVOICE",
  "MISSING_APPROVAL_OVERTIME_TAXI",
  "MISSING_ATTACHMENT",
  "AMOUNT_MISMATCH",
]);

/** M3 票面问题代码合法取值 */
export const INVOICE_ISSUE_CODES = new Set([
  "TITLE_WRONG",
  "TAXNO_WRONG",
  "TAX_RATE_WRONG",
]);

/** 合法的审核结果 */
export const VALID_RESULTS = new Set(["APPROVE", "REJECT", "FLAG"]);

/** 待审池单据数 */
const PENDING_CLAIM_COUNT = 300;

/** 单条校验问题 */
export interface ValidationIssue {
  path: string;
  message: string;
  severity: "error" | "warning";
}

// ── validateSubmission ─────────────────────────────────────────

/**
 * 校验 submission 对象，返回问题列表。
 *
 * 检查项：
 * - version === 1
 * - meta 必填字段
 * - m2.reviews: 300 条、无重复 claimId、valid result/violations、
 *   REJECT 需要理由、confidence ∈ [0, 1]
 * - m3: invoiceId 非空、issue 取值合法
 * - m4: txnId / receivableIds 非空
 */
export function validateSubmission(submission: Submission): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const err = (path: string, message: string) =>
    issues.push({ path, message, severity: "error" });
  const warn = (path: string, message: string) =>
    issues.push({ path, message, severity: "warning" });

  // ── version ──
  if (submission.version !== 1) {
    err("version", `version 必须为 1，实际为 ${submission.version}`);
  }

  // ── meta ──
  const m = submission.meta;
  if (!m.team) {
    warn("meta.team", "队伍名称未填写");
  }
  if (!m.members || m.members.length === 0) {
    warn("meta.members", "成员列表未填写");
  } else if (m.members.length > 4) {
    err("meta.members", "组队人数上限为 4 人");
  }
  if (!m.seed) {
    err("meta.seed", "必须填写环境 seed");
  }
  if (!m.aiModels || m.aiModels.length === 0) {
    warn("meta.aiModels", "未声明所用模型服务");
  }
  if (!m.dataEgress || m.dataEgress.length === 0) {
    warn("meta.dataEgress", "未提交数据出域说明");
  }
  if (!m.apiScopes || m.apiScopes.length === 0) {
    warn("meta.apiScopes", "未声明申请的 API 权限范围");
  }

  // ── m2.reviews ──
  const reviews = submission.m2?.reviews ?? [];
  if (reviews.length === 0) {
    err("m2.reviews", "M2 是主线必做项，reviews 缺失");
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < reviews.length; i++) {
      const r = reviews[i];
      const p = `m2.reviews[${i}]`;

      // claimId
      if (!r.claimId) {
        err(`${p}.claimId`, "claimId 不能为空");
      } else if (seen.has(r.claimId)) {
        err(`${p}.claimId`, `claimId 重复：${r.claimId}`);
      } else {
        seen.add(r.claimId);
      }

      // result
      if (!VALID_RESULTS.has(r.result)) {
        err(
          `${p}.result`,
          `result 必须是 APPROVE / REJECT / FLAG，实际为 ${r.result}`,
        );
      }

      // violations
      for (const v of r.violations) {
        if (!VIOLATION_CODES.has(v)) {
          err(`${p}.violations`, `未知违规代码 ${v}`);
        }
      }

      // REJECT needs reasons
      if (r.result === "REJECT" && (!r.reasons || r.reasons.length === 0)) {
        warn(`${p}.reasons`, "判定为 REJECT 但未给出理由，主观分会扣分");
      }

      // confidence ∈ [0, 1]
      if (
        r.confidence != null &&
        (typeof r.confidence !== "number" ||
          r.confidence < 0 ||
          r.confidence > 1)
      ) {
        err(`${p}.confidence`, "confidence 须为 0–1 之间的数字");
      }
    }

    // count check
    if (reviews.length < PENDING_CLAIM_COUNT) {
      warn(
        "m2.reviews",
        `只提交了 ${reviews.length} 条，待审池共 ${PENDING_CLAIM_COUNT} 单，未覆盖的按未判定计分`,
      );
    }
  }

  // ── m3 ──
  const m3 = submission.m3;
  if (!m3 || (!m3.duplicateInvoices && !m3.invoiceIssues)) {
    warn("m3", "未提交 m3，该部分不得分");
  }
  if (m3?.invoiceIssues) {
    for (let i = 0; i < m3.invoiceIssues.length; i++) {
      const x = m3.invoiceIssues[i];
      const p = `m3.invoiceIssues[${i}]`;

      if (!x.invoiceId) {
        err(`${p}.invoiceId`, "invoiceId 不能为空");
      }
      if (!INVOICE_ISSUE_CODES.has(x.issue)) {
        err(
          `${p}.issue`,
          `issue 取值须为 TITLE_WRONG / TAXNO_WRONG / TAX_RATE_WRONG，实际为 ${x.issue}`,
        );
      }
    }
  }

  // ── m4 ──
  if (submission.m4?.matches) {
    for (let i = 0; i < submission.m4.matches.length; i++) {
      const x = submission.m4.matches[i];
      const p = `m4.matches[${i}]`;

      if (!x.txnId) {
        err(`${p}.txnId`, "txnId 不能为空");
      }
      if (!x.receivableIds || x.receivableIds.length === 0) {
        err(`${p}.receivableIds`, "receivableIds 不能为空");
      }
    }
  }

  return issues;
}

// ── submissionToDict ───────────────────────────────────────────

/**
 * 将 Submission 对象转为 submission.json 的纯 JS 字典结构。
 *
 * 注意：TypeScript 模型使用 camelCase 字段名，但 JSON 输出使用 camelCase
 *（submission.json 规范中使用 camelCase，与 TS 模型一致）。
 */
export function submissionToDict(submission: Submission): Record<string, any> {
  const reviewToDict = (r: ReviewResult) => {
    const dict: Record<string, any> = {
      claimId: r.claimId,
      result: r.result,
      violations: r.violations,
      reasons: r.reasons,
      confidence: r.confidence,
    };
    // 附带 OCR 抽取结果作为判定证据（仅输出非空的条目）
    const ocrEntries = Object.entries(r.ocrExtractions ?? {}).filter(
      ([, ocr]) => ocr != null,
    );
    if (ocrEntries.length > 0) {
      dict.ocrExtractions = Object.fromEntries(ocrEntries);
    }
    return dict;
  };

  const dupToDict = (d: DuplicateInvoice) => ({
    invoiceCode: d.invoiceCode,
    invoiceNo: d.invoiceNo,
    claimIds: d.claimIds,
  });

  const issueToDict = (i: InvoiceIssue) => {
    const obj: Record<string, any> = { invoiceId: i.invoiceId, issue: i.issue };
    if (i.detail) obj.detail = i.detail;
    return obj;
  };

  const matchToDict = (m: BankMatch) => ({
    txnId: m.txnId,
    receivableIds: m.receivableIds,
  });

  return {
    version: submission.version,
    meta: {
      team: submission.meta.team,
      members: submission.meta.members,
      seed: submission.meta.seed,
      submittedAt: submission.meta.submittedAt,
      repoUrl: submission.meta.repoUrl,
      aiModels: submission.meta.aiModels,
      dataEgress: submission.meta.dataEgress,
      apiScopes: submission.meta.apiScopes,
    },
    m2: {
      reviews: submission.m2.reviews.map(reviewToDict),
    },
    m3: {
      duplicateInvoices: submission.m3.duplicateInvoices.map(dupToDict),
      invoiceIssues: submission.m3.invoiceIssues.map(issueToDict),
    },
    m4: {
      matches: submission.m4.matches.map(matchToDict),
      unidentified: submission.m4.unidentified,
    },
    eval: {
      extractionAccuracy: submission.eval.extractionAccuracy,
      testSetSize: submission.eval.testSetSize,
      notes: submission.eval.notes,
    },
  };
}

// ── writeSubmission ────────────────────────────────────────────

/**
 * 将 Submission 序列化写入 submission.json 文件。
 *
 * @param submission  待写入的 Submission 对象
 * @param outputPath  输出文件路径（相对或绝对）
 * @param doValidate  是否先执行校验（默认 true）
 * @returns           输出文件的绝对路径
 * @throws            Error 当校验发现 error 级别问题时抛出
 */
export function writeSubmission(
  submission: Submission,
  outputPath: string,
  doValidate = true,
): string {
  if (doValidate) {
    const issues = validateSubmission(submission);
    const errors = issues.filter((i) => i.severity === "error");
    const warnings = issues.filter((i) => i.severity === "warning");

    // 先输出所有警告
    for (const w of warnings) {
      console.warn(`  [${w.path}] ${w.message}`);
    }

    if (errors.length > 0) {
      // 输出所有错误
      for (const e of errors) {
        console.error(`  [${e.path}] ${e.message}`);
      }
      throw new Error(
        `submission.json 校验失败：${errors.length} 处错误，${warnings.length} 处警告。请修正后再试。`,
      );
    }

    if (warnings.length > 0) {
      console.log(
        `校验通过（有 ${warnings.length} 处提示不影响提交，但会影响得分）`,
      );
    } else {
      console.log("校验通过，可以提交");
    }
  }

  // 序列化
  const data = submissionToDict(submission);
  const outPath = resolve(outputPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(data, null, 2), "utf-8");
  console.log(`submission.json 已写入：${outPath}`);
  return outPath;
}
