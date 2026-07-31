/** 规则引擎单元测试 */

import { describe, it, expect } from "vitest";
import {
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
  ALL_RULES,
} from "../rules.ts";
import type { RuleContext } from "../types/models.ts";

function makeCtx(overrides: Partial<RuleContext> = {}): RuleContext {
  return {
    claim: { id: "BX-TEST", lines: [] },
    approvals: [],
    travelStandards: [],
    cityTiers: {},
    policy: {},
    ocrByLine: {},
    duplicateSet: new Set(),
    ...overrides,
  };
}

// ── Hotel ─────────────────────────────────────────────────

describe("checkHotelOverStandard", () => {
  const travelStandards = [
    { jobLevel: "STAFF", cityTier: "TIER1", hotelCapPerNightFen: 55000 },
  ];

  it("within standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "住宿费", amountFen: 90000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkHotelOverStandard(ctx)).toBeNull(); // 450/night < 550
  });

  it("over standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "住宿费", amountFen: 150000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkHotelOverStandard(ctx)).toBe("OVER_STANDARD_HOTEL");
  });

  it("special approve exempt", () => {
    const ctx = makeCtx({
      claim: {
        id: "BX-001",
        jobLevel: "STAFF",
        submittedAt: "2026-06-15T10:00:00+08:00",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "住宿费", amountFen: 150000 }],
      },
      approvals: [{ action: "SPECIAL_APPROVE", actedAt: "2026-06-10T09:00:00+08:00" }],
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkHotelOverStandard(ctx)).toBeNull();
  });

  it("no trip → null", () => {
    const ctx = makeCtx({
      claim: { jobLevel: "STAFF", lines: [{ expenseType: "住宿费", amountFen: 150000 }] },
      travelStandards,
    });
    expect(checkHotelOverStandard(ctx)).toBeNull();
  });
});

// ── Meal ──────────────────────────────────────────────────

describe("checkMealOverStandard", () => {
  const travelStandards = [
    { jobLevel: "STAFF", cityTier: "TIER1", mealAllowancePerDayFen: 10000 },
  ];

  it("within standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "伙食补助", amountFen: 30000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkMealOverStandard(ctx)).toBeNull(); // 300/3=100 ≤ 100
  });

  it("over standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "伙食补助", amountFen: 40000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkMealOverStandard(ctx)).toBe("OVER_STANDARD_MEAL");
  });
});

// ── City Transport ────────────────────────────────────────

describe("checkCityTransportOverStandard", () => {
  const travelStandards = [
    { jobLevel: "STAFF", cityTier: "TIER1", cityTransportPerDayFen: 5000 },
  ];

  it("within standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "市内交通费", amountFen: 15000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkCityTransportOverStandard(ctx)).toBeNull();
  });

  it("over standard", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海", nights: 2 },
        lines: [{ expenseType: "市内交通费", amountFen: 25000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards,
    });
    expect(checkCityTransportOverStandard(ctx)).toBe("OVER_STANDARD_CITY_TRANSPORT");
  });
});

// ── Transport Class ───────────────────────────────────────

describe("checkTransportClassOverStandard", () => {
  const standards = [
    { jobLevel: "STAFF", cityTier: "TIER1", longDistanceClass: "TRAIN_2ND" },
  ];

  it("no long-distance line → null", () => {
    const ctx = makeCtx({
      claim: { jobLevel: "STAFF", lines: [{ expenseType: "住宿费", amountFen: 50000 }] },
      travelStandards: standards,
    });
    expect(checkTransportClassOverStandard(ctx)).toBeNull();
  });

  it("STAFF with 高铁一等座 → violation", () => {
    const ctx = makeCtx({
      claim: {
        jobLevel: "STAFF",
        trip: { city: "上海" },
        lines: [{ expenseType: "长途交通费", description: "高铁一等座 苏州-上海", amountFen: 15000 }],
      },
      cityTiers: { "上海": "TIER1" },
      travelStandards: standards,
    });
    expect(checkTransportClassOverStandard(ctx)).toBe("OVER_STANDARD_TRANSPORT_CLASS");
  });
});

// ── Invoice Title ─────────────────────────────────────────

describe("checkInvoiceTitleMismatch", () => {
  const policy = { company: { full_name: "启衡精密制造有限公司" } };

  it("correct title → null", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, invoice: { buyer: { name: "启衡精密制造有限公司" } } }],
      },
      policy,
    });
    expect(checkInvoiceTitleMismatch(ctx)).toBeNull();
  });

  it("wrong title → violation", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, expenseType: "HOTEL", invoice: { buyer: { name: "启恒精密制造有限公司" } } }],
      },
      policy,
    });
    expect(checkInvoiceTitleMismatch(ctx)).toBe("INVOICE_TITLE_MISMATCH");
  });

  it("short name rejected", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, expenseType: "OFFICE", invoice: { buyer: { name: "启衡精密" } } }],
      },
      policy,
    });
    expect(checkInvoiceTitleMismatch(ctx)).toBe("INVOICE_TITLE_MISMATCH");
  });

  it("OCR overrides system field when HIGH confidence", () => {
    // 需足够的 CORE_FIELDS 使 fieldScore ≥ 阈值，让 score ≥ 0.85 → HIGH
    const ocr = {
      buyerName: "启衡精密制造有限公司",
      buyerTaxNo: "91320594MA1TXXXX7Q",
      totalFen: 10000,
      invoiceCode: "123456789012",
      invoiceNo: "12345678",
      issuedOn: "2026-01-01",
      llmConfidence: 100,
    } as any;
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, expenseType: "HOTEL", invoice: { buyer: { name: "启恒精密" } } }],
      },
      ocrByLine: { 1: ocr },
      policy,
    });
    expect(checkInvoiceTitleMismatch(ctx)).toBeNull();
  });
});

// ── Invoice TaxNo ─────────────────────────────────────────

describe("checkInvoiceTaxnoMismatch", () => {
  const policy = { company: { tax_no: "91320594MA1TXXXX7Q" } };

  it("correct taxNo → null", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, invoice: { buyer: { taxNo: "91320594MA1TXXXX7Q" } } }],
      },
      policy,
    });
    expect(checkInvoiceTaxnoMismatch(ctx)).toBeNull();
  });

  it("wrong taxNo → violation", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ lineNo: 1, expenseType: "HOTEL", invoice: { buyer: { taxNo: "12345678901234567" } } }],
      },
      policy,
    });
    expect(checkInvoiceTaxnoMismatch(ctx)).toBe("INVOICE_TAXNO_MISMATCH");
  });
});

// ── Duplicate Invoice ─────────────────────────────────────

describe("checkDuplicateInvoice", () => {
  it("not duplicate → null", () => {
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, invoice: { invoiceCode: "001", invoiceNo: "001" } }] },
      duplicateSet: new Set(),
    });
    expect(checkDuplicateInvoice(ctx)).toBeNull();
  });

  it("duplicate → violation", () => {
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, invoice: { invoiceCode: "001", invoiceNo: "001" } }] },
      duplicateSet: new Set(["001|001"]),
    });
    expect(checkDuplicateInvoice(ctx)).toBe("DUPLICATE_INVOICE");
  });
});

// ── Overtime Taxi ─────────────────────────────────────────

describe("checkOvertimeTaxiApproval", () => {
  it("no taxi line → null", () => {
    const ctx = makeCtx({
      claim: { lines: [{ expenseType: "住宿费" }] },
    });
    expect(checkOvertimeTaxiApproval(ctx)).toBeNull();
  });

  it("taxi without approval → violation", () => {
    const ctx = makeCtx({
      claim: { submittedAt: "2026-06-15T20:00:00+08:00", lines: [{ expenseType: "打车费" }] },
    });
    expect(checkOvertimeTaxiApproval(ctx)).toBe("MISSING_APPROVAL_OVERTIME_TAXI");
  });

  it("taxi with prior approval → null", () => {
    const ctx = makeCtx({
      claim: {
        submittedAt: "2026-06-15T20:00:00+08:00",
        lines: [{ expenseType: "打车费" }],
      },
      approvals: [{ action: "SPECIAL_APPROVE", actedAt: "2026-06-15T09:00:00+08:00" }],
    });
    expect(checkOvertimeTaxiApproval(ctx)).toBeNull();
  });
});

// ── Missing Attachment ────────────────────────────────────

describe("checkMissingAttachment", () => {
  it("has attachment → null", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ invoice: { invoiceCode: "001" }, attachment: { id: "ATT-1" } }],
      },
    });
    expect(checkMissingAttachment(ctx)).toBeNull();
  });

  it("missing attachment → violation", () => {
    const ctx = makeCtx({
      claim: {
        lines: [{ invoice: { invoiceCode: "001" }, attachment: null }],
      },
    });
    expect(checkMissingAttachment(ctx)).toBe("MISSING_ATTACHMENT");
  });

  it("no invoice → no attachment needed", () => {
    const ctx = makeCtx({
      claim: { lines: [{ expenseType: "伙食补助", invoice: null, attachment: null }] },
    });
    expect(checkMissingAttachment(ctx)).toBeNull();
  });
});

// ── Amount Mismatch ───────────────────────────────────────

describe("checkAmountMismatch", () => {
  // 构造一个 HIGH 置信度的 OCR 提取（防止置信度保护跳过）
  function highOcr(totalFen: number) {
    return {
      buyerName: "启衡精密制造有限公司",
      buyerTaxNo: "91320594MA1TXXXX7Q",
      totalFen,
      invoiceCode: "001",
      invoiceNo: "001",
      issuedOn: "2026-06-15",
      llmConfidence: 100,
    } as any;
  }

  it("match → null", () => {
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, amountFen: 90000 }] },
      ocrByLine: { 1: highOcr(90000) },
    });
    expect(checkAmountMismatch(ctx)).toBeNull();
  });

  it("mismatch with HIGH confidence → violation", () => {
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, amountFen: 90000 }] },
      ocrByLine: { 1: highOcr(90200) },
    });
    expect(checkAmountMismatch(ctx)).toBe("AMOUNT_MISMATCH");
  });

  it("within threshold → null", () => {
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, amountFen: 90000 }] },
      ocrByLine: { 1: highOcr(90050) },
    });
    expect(checkAmountMismatch(ctx)).toBeNull();
  });

  it("MEDIUM confidence → still detects mismatch (confidence gating in caller)", () => {
    // checkAmountMismatch 本身不做置信度门控，由 m2_engine 预处理负责
    // 有值就比，不关心 level
    const ocr = { totalFen: 90200, buyerName: null, buyerTaxNo: null, invoiceCode: null, invoiceNo: null, issuedOn: null, llmConfidence: 60 } as any;
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, amountFen: 90000 }] },
      ocrByLine: { 1: ocr },
    });
    expect(checkAmountMismatch(ctx)).toBe("AMOUNT_MISMATCH");
  });

  it("LOW confidence → still detects mismatch (m2_engine preprocess clears totalFen for LOW)", () => {
    const ocr = { totalFen: 90200, buyerName: null, buyerTaxNo: null, invoiceCode: null, invoiceNo: null, issuedOn: null, llmConfidence: 10 } as any;
    const ctx = makeCtx({
      claim: { lines: [{ lineNo: 1, amountFen: 90000 }] },
      ocrByLine: { 1: ocr },
    });
    expect(checkAmountMismatch(ctx)).toBe("AMOUNT_MISMATCH");
  });
});

// ── ALL_RULES ─────────────────────────────────────────────

describe("ALL_RULES", () => {
  it("contains 10 rules", () => {
    expect(ALL_RULES.length).toBe(10);
  });
});

// ── Edge cases ────────────────────────────────────────────

describe("Edge cases", () => {
  it("empty claim → no crashes", () => {
    const ctx = makeCtx({ claim: { id: "BX-EMPTY" } });
    for (const rule of ALL_RULES) {
      expect(() => rule(ctx)).not.toThrow();
    }
  });
});
