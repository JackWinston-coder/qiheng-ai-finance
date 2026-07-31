/** 规则引擎 — 10 类违规检测规则，纯函数 */

import type { RuleContext } from "./types/models.ts";
import { hasSpecialApproveBefore, hasApprovalBefore } from "./client.ts";
import { computeOcrConfidence } from "./ocr.ts";

// ── 常量 ─────────────────────────────────────────────────────

const CLASS_RANK: Record<string, number> = {
  TRAIN_2ND: 1,
  TRAIN_1ST: 2,
  FLIGHT_ECON: 3,
  FLIGHT_BIZ: 4,
};

const RANK_ABOVE_FLIGHT_BIZ = 99;

// [keyword, rank] — higher class checked first
const TRANSPORT_CLASS_HINTS: [string, number][] = [
  ["飞机头等舱", RANK_ABOVE_FLIGHT_BIZ],
  ["飞机商务舱", CLASS_RANK.FLIGHT_BIZ],
  ["飞机经济舱", CLASS_RANK.FLIGHT_ECON],
  ["高铁商务座", CLASS_RANK.FLIGHT_ECON],
  ["高铁一等座", CLASS_RANK.TRAIN_1ST],
  ["火车软卧", CLASS_RANK.TRAIN_1ST],
  ["高铁二等座", CLASS_RANK.TRAIN_2ND],
  ["火车硬卧", CLASS_RANK.TRAIN_2ND],
  ["火车硬座", CLASS_RANK.TRAIN_2ND],
];

const LONG_DISTANCE_MARKERS = ["长途", "高铁", "火车", "飞机", "机票"];
const TAXI_KEYWORDS = ["打车", "出租车", "网约车", "交通费"];

// Expense type canonical sets — covers both ERP English values and Chinese names
// ERP API returns English enum values (HOTEL, MEAL, etc.); policy.yaml uses Chinese names.
// Exact match first, then includes() fallback for partial Chinese matches.
const HOTEL_TYPES = new Set(["HOTEL", "住宿费"]);
const MEAL_TYPES = new Set(["MEAL", "伙食补助"]);
const CITY_TRANSPORT_ALLOWANCE_TYPES = new Set(["CITY_TRANSPORT", "市内交通费", "市内交通"]);

// CITY_TRANSPORT 有两类：出差市内交通补助（R3）和加班打车（R8）
// 仅靠 expenseType 无法区分，须结合 description 判定（isTaxiLine）
const LONG_DISTANCE_TYPES = new Set(["LONG_TRANSPORT", "长途交通费", "长途交通"]);
const TAXI_TYPES = new Set(["TAXI", "打车费", "出租车", "网约车"]);

// 业务招待费 — 需检查发票抬头/税号/附件（制度要求招待费须注明对象、事由及陪同人员）
const ENTERTAIN_TYPES = new Set(["ENTERTAIN", "业务招待费", "招待费", "餐饮费"]);

// 实名制交通票据关键词
const REAL_NAME_TRANSPORT_KEYWORDS = ["高铁", "火车", "飞机", "机票", "动车"];

// 公司抬头发票的 expenseType — 这些发票的抬头必须是公司全称
// 枚举值来自 ERP 系统 ExpenseClaimLine.expenseType 字段实际值（2026-07-30 从 858 行中拉取确认）
export const COMPANY_TITLE_TYPES = new Set([
  "HOTEL",          // 住宿费 — 160行
  "OFFICE",         // 办公费 — 70行
  "COMMUNICATION",  // 通讯费 — 47行
  "TRAINING",       // 培训费 — 43行
  "MEAL",           // 伙食补助 — 175行
  "LONG_TRANSPORT", // 长途交通 — 160行
  "ENTERTAIN",      // 业务招待费 — 5行（2026-07-30 补）
  "OTHER",          // 其他 — 74行
  // Chinese fallback
  "住宿费",
  "办公费",
  "通讯费",
  "培训费",
  "伙食补助",
  "业务招待费",
  "其他",
]);

// ── Helpers ──────────────────────────────────────────────────

/**
 * 判断某行是否为实名制交通票据（高铁/火车/飞机/动车）。
 * 这类票据票面上永远是个人姓名，无法开出公司抬头。
 */
export function isRealNameTransport(line: Record<string, any>): boolean {
  const desc = (line.description ?? "").toLowerCase();
  const expType = (line.expenseType ?? "").toLowerCase();
  const combined = `${desc} ${expType}`;
  return REAL_NAME_TRANSPORT_KEYWORDS.some((kw) => combined.includes(kw.toLowerCase()));
}

/**
 * 判断某行是否为公司抬头发票（住宿/办公/通讯/培训/招待/伙食/其他）。
 * 这类发票抬头必须是公司全称。
 */
export function isCompanyTitleInvoice(line: Record<string, any>): boolean {
  return COMPANY_TITLE_TYPES.has(line.expenseType ?? "");
}

function findTravelStandard(
  standards: any[],
  jobLevel: string,
  cityTier: string,
): Record<string, any> | undefined {
  return standards.find((s) => s.jobLevel === jobLevel && s.cityTier === cityTier);
}

function resolveCityTier(ctx: RuleContext): string | null {
  const trip = ctx.claim.trip;
  if (!trip || typeof trip !== "object") return null;
  const city = trip.city;
  if (!city) return null;
  return ctx.cityTiers[city] ?? "TIER3";
}

function tripNights(claim: Record<string, any>): number | null {
  const trip = claim.trip;
  if (!trip || typeof trip !== "object") return null;
  const n = trip.nights;
  if (n == null || n <= 0) return null;
  return n;
}

function tripDays(claim: Record<string, any>): number | null {
  const n = tripNights(claim);
  return n !== null ? n + 1 : null;
}

function inferTransportRank(expenseType: string, description: string): number | null {
  const text = `${description} ${expenseType}`;
  for (const [kw, rank] of TRANSPORT_CLASS_HINTS) {
    if (text.includes(kw)) return rank;
  }
  return null;
}

function isLongDistanceLine(line: Record<string, any>): boolean {
  const et = line.expenseType ?? "";
  if (LONG_DISTANCE_TYPES.has(et)) return true;
  if (LONG_DISTANCE_MARKERS.some((kw) => et.includes(kw))) return true;
  // 检查 description — expenseType 可能是通用类别但描述中有长途交通信息
  const desc = line.description ?? "";
  return LONG_DISTANCE_MARKERS.some((kw) => desc.includes(kw));
}

function isTaxiLine(line: Record<string, any>): boolean {
  const et = line.expenseType ?? "";
  if (TAXI_TYPES.has(et)) return true;
  if (TAXI_KEYWORDS.some((kw) => et.includes(kw))) return true;
  // 仅当 expenseType 为 CITY_TRANSPORT 时，额外检查 description（防止误报）
  // CITY_TRANSPORT 包括市内交通补助和加班打车，仅 description 含打车关键词时判定为出租车行
  if (et === "CITY_TRANSPORT" || et.includes("市内交通")) {
    const desc = line.description ?? "";
    return TAXI_KEYWORDS.some((kw) => desc.includes(kw));
  }
  return false;
}

/**
 * 解析买方名称。
 * 按文档要求"以票面为准"：OCR（票据影像）优先于系统发票字段（人工录入）。
 * 但仅当 OCR 置信度 HIGH 时采纳 OCR；MEDIUM/LOW 时回退系统记录，
 * 防止 OCR 单字符误读（如"启衡"→"启衢"）造成误报。
 */
function resolveBuyerName(line: Record<string, any>, ctx: RuleContext): string | null {
  const lineNo = line.lineNo;
  const ocr = ctx.ocrByLine[lineNo];
  const ocrBuyerName = ocr?.buyerName ?? null;

  // 系统发票记录（人工录入，可能不可靠）
  const invoice = line.invoice;
  let invoiceBuyerName: string | null = null;
  if (invoice && typeof invoice === "object") {
    const buyer = invoice.buyer;
    if (buyer && typeof buyer === "object") invoiceBuyerName = buyer.name ?? null;
  }

  // 无 OCR 结果 → 回退系统记录
  if (!ocrBuyerName) return invoiceBuyerName;

  // 两者一致 → 无冲突
  if (ocrBuyerName === invoiceBuyerName) return ocrBuyerName;

  // 不一致时：OCR 置信度 HIGH → 以票面为准（OCR 覆盖人工录入）
  const cr = computeOcrConfidence(ocr);
  if (cr.level === "HIGH") return ocrBuyerName;

  // MEDIUM/LOW：OCR 可能误读，回退系统记录（宁可漏报不误报）
  return invoiceBuyerName ?? ocrBuyerName;
}

// ── Rule 1: 住宿费超标 ───────────────────────────────────────

export function checkHotelOverStandard(ctx: RuleContext): string | null {
  const nights = tripNights(ctx.claim);
  if (nights === null) return null;

  const jobLevel = ctx.claim.jobLevel;
  const cityTier = resolveCityTier(ctx);
  if (!jobLevel || !cityTier) return null;

  const std = findTravelStandard(ctx.travelStandards, jobLevel, cityTier);
  if (!std || std.hotelCapPerNightFen == null) return null;

  const cap = std.hotelCapPerNightFen as number;

  for (const line of ctx.claim.lines ?? []) {
    const et = line.expenseType ?? "";
    const isHotel = HOTEL_TYPES.has(et) || et.includes("住宿");
    if (!isHotel) continue;
    const totalFen = (line.amountFen ?? 0) as number;
    const perNight = totalFen / nights;
    if (perNight > cap) {
      if (hasSpecialApproveBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;
      return "OVER_STANDARD_HOTEL";
    }
  }
  return null;
}

// ── Rule 2: 伙食补助超标 ─────────────────────────────────────

export function checkMealOverStandard(ctx: RuleContext): string | null {
  const days = tripDays(ctx.claim);
  if (days === null) return null;

  const jobLevel = ctx.claim.jobLevel;
  const cityTier = resolveCityTier(ctx);
  if (!jobLevel || !cityTier) return null;

  const std = findTravelStandard(ctx.travelStandards, jobLevel, cityTier);
  if (!std || std.mealAllowancePerDayFen == null) return null;

  const cap = std.mealAllowancePerDayFen as number;

  for (const line of ctx.claim.lines ?? []) {
    const et = line.expenseType ?? "";
    const isMeal = MEAL_TYPES.has(et) || et.includes("伙食补助") || et.includes("伙食");
    if (!isMeal) continue;
    const perDay = (line.amountFen ?? 0) / days;
    if (perDay > cap) {
      if (hasSpecialApproveBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;
      return "OVER_STANDARD_MEAL";
    }
  }
  return null;
}

// ── Rule 3: 市内交通补助超标 ─────────────────────────────────

export function checkCityTransportOverStandard(ctx: RuleContext): string | null {
  const days = tripDays(ctx.claim);
  if (days === null) return null;

  const jobLevel = ctx.claim.jobLevel;
  const cityTier = resolveCityTier(ctx);
  if (!jobLevel || !cityTier) return null;

  const std = findTravelStandard(ctx.travelStandards, jobLevel, cityTier);
  if (!std || std.cityTransportPerDayFen == null) return null;

  const cap = std.cityTransportPerDayFen as number;

  for (const line of ctx.claim.lines ?? []) {
    const et = line.expenseType ?? "";
    const isCityTransport = CITY_TRANSPORT_ALLOWANCE_TYPES.has(et) || et.includes("市内交通");
    if (!isCityTransport) continue;
    const perDay = (line.amountFen ?? 0) / days;
    if (perDay > cap) {
      if (hasSpecialApproveBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;
      return "OVER_STANDARD_CITY_TRANSPORT";
    }
  }
  return null;
}

// ── Rule 4: 长途交通舱位超标 ─────────────────────────────────

export function checkTransportClassOverStandard(ctx: RuleContext): string | null {
  const jobLevel = ctx.claim.jobLevel;
  const cityTier = resolveCityTier(ctx);
  const std = findTravelStandard(ctx.travelStandards, jobLevel ?? "", cityTier ?? "");
  const allowedClass = (std?.longDistanceClass as string) ?? "";
  const allowedRank = CLASS_RANK[allowedClass] ?? 0;

  for (const line of ctx.claim.lines ?? []) {
    if (!isLongDistanceLine(line)) continue;
    const actualRank = inferTransportRank(line.expenseType ?? "", line.description ?? "");
    if (actualRank === null) continue;
    if (actualRank > allowedRank) {
      if (hasSpecialApproveBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;
      return "OVER_STANDARD_TRANSPORT_CLASS";
    }
  }
  return null;
}

// ── Rule 5: 发票抬头不符 ─────────────────────────────────────

export function checkInvoiceTitleMismatch(ctx: RuleContext): string | null {
  const companyName = ctx.policy?.company?.full_name ?? "启衡精密制造有限公司";
  const traveler = ctx.claim.employeeName as string | undefined;

  for (const line of ctx.claim.lines ?? []) {
    const buyerName = resolveBuyerName(line, ctx);
    if (!buyerName) continue;

    // 实名制交通票据（高铁/火车/飞机）：比对出差人 vs 票面姓名
    // 注意：系统记录的是发票购方信息（可能是公司抬头），仅当购方非公司时才做实名比对
    if (isRealNameTransport(line)) {
      if (traveler && buyerName !== traveler && buyerName !== companyName) {
        return "INVOICE_TITLE_MISMATCH";
      }
      continue; // 姓名匹配或公司抬头 → 通过，不在此规则范围内
    }

    // 有发票买方信息的行，均需验证抬头是否为公司全称
    // （覆盖 HOTEL/MEAL/LONG_TRANSPORT/COMMUNICATION/OTHER + CITY_TRANSPORT/TAXI 等含公司发票的场景）
    if (buyerName !== companyName) return "INVOICE_TITLE_MISMATCH";
  }
  return null;
}

/**
 * 解析买方税号。
 * 与 resolveBuyerName 策略一致：系统记录优先（避免 OCR 单字符误读），
 * 但 OCR 置信度 HIGH 时可覆盖系统记录（以票面为准）。
 */
function resolveBuyerTaxNo(line: Record<string, any>, ctx: RuleContext): string | null {
  const lineNo = line.lineNo;
  const ocr = ctx.ocrByLine[lineNo];
  const ocrBuyerTaxNo = ocr?.buyerTaxNo ?? null;

  // 系统发票记录
  const invoice = line.invoice;
  let invoiceTaxNo: string | null = null;
  if (invoice && typeof invoice === "object") {
    const buyer = invoice.buyer;
    if (buyer && typeof buyer === "object") invoiceTaxNo = buyer.taxNo ?? null;
  }

  // 无 OCR 结果 → 回退系统记录
  if (!ocrBuyerTaxNo) return invoiceTaxNo;

  // 两者一致 → 无冲突
  if (ocrBuyerTaxNo === invoiceTaxNo) return ocrBuyerTaxNo;

  // 不一致时：OCR 置信度 HIGH → 以票面为准
  const cr = computeOcrConfidence(ocr);
  if (cr.level === "HIGH") return ocrBuyerTaxNo;

  // MEDIUM/LOW：回退系统记录
  return invoiceTaxNo ?? ocrBuyerTaxNo;
}

export function checkInvoiceTaxnoMismatch(ctx: RuleContext): string | null {
  const companyTaxNo = ctx.policy?.company?.tax_no ?? "91320594MA1TXXXX7Q";

  for (const line of ctx.claim.lines ?? []) {
    // 仅公司抬头发票行才需要税号校验
    if (!isCompanyTitleInvoice(line)) continue;

    // 实名制交通票据：税号必定不是公司税号（是个人身份证号），跳过
    if (isRealNameTransport(line)) continue;

    const buyerTaxNo = resolveBuyerTaxNo(line, ctx);
    if (!buyerTaxNo) continue;

    // 税号精确匹配
    if (buyerTaxNo !== companyTaxNo) return "INVOICE_TAXNO_MISMATCH";
  }
  return null;
}

// ── Rule 7: 重复报销 ─────────────────────────────────────────

export function checkDuplicateInvoice(ctx: RuleContext): string | null {
  if (!ctx.duplicateSet || ctx.duplicateSet.size === 0) return null;

  for (const line of ctx.claim.lines ?? []) {
    const inv = line.invoice;
    if (!inv) continue;
    const code = inv.invoiceCode ?? "";
    const no = inv.invoiceNo ?? "";
    if (!code || !no) continue;
    if (ctx.duplicateSet.has(`${code}|${no}`)) return "DUPLICATE_INVOICE";
  }
  return null;
}

// ── Rule 8: 加班打车缺少事前审批 ─────────────────────────────

export function checkOvertimeTaxiApproval(ctx: RuleContext): string | null {
  const hasTaxi = (ctx.claim.lines ?? []).some((l: any) => isTaxiLine(l));
  if (!hasTaxi) return null;

  if (hasSpecialApproveBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;

  // 检查是否存在提交前的前置审批（APPROVE 视为事前审批，用于加班打车场景）
  if (hasApprovalBefore(ctx.approvals, ctx.claim.submittedAt ?? "")) return null;

  return "MISSING_APPROVAL_OVERTIME_TAXI";
}

// ── Rule 9: 缺少票据附件 ─────────────────────────────────────

export function checkMissingAttachment(ctx: RuleContext): string | null {
  for (const line of ctx.claim.lines ?? []) {
    if (line.invoice != null && line.attachment == null) {
      return "MISSING_ATTACHMENT";
    }
  }
  return null;
}

// ── Rule 10: 金额不符 ────────────────────────────────────────

export function checkAmountMismatch(ctx: RuleContext): string | null {
  const threshold = ctx.policy?.amount?.threshold_fen ?? 100;

  for (const line of ctx.claim.lines ?? []) {
    const ocr = ctx.ocrByLine[line.lineNo];
    if (!ocr || ocr.totalFen == null) continue;

    if (Math.abs(ocr.totalFen - (line.amountFen ?? 0)) > threshold) {
      return "AMOUNT_MISMATCH";
    }
  }
  return null;
}

// ── ALL_RULES ─────────────────────────────────────────────────

export const ALL_RULES = [
  checkHotelOverStandard,
  checkMealOverStandard,
  checkCityTransportOverStandard,
  checkTransportClassOverStandard,
  checkInvoiceTitleMismatch,
  checkInvoiceTaxnoMismatch,
  checkDuplicateInvoice,
  checkOvertimeTaxiApproval,
  checkMissingAttachment,
  checkAmountMismatch,
];
