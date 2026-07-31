/** OCR 置信度系统测试 */

import { describe, it, expect } from "vitest";
import {
  computeOcrConfidence,
  getConfidenceLevel,
  CORE_FIELDS,
} from "../ocr.ts";
import type { OCExtraction } from "../types/models.ts";

// ── computeOcrConfidence ─────────────────────────────────────

describe("computeOcrConfidence", () => {
  function makeExtraction(overrides: Partial<OCExtraction> = {}): OCExtraction {
    return {
      buyerName: "启衡精密制造有限公司",
      buyerTaxNo: "91320594MA1TXXXX7Q",
      totalFen: 90000,
      invoiceCode: "001",
      invoiceNo: "001",
      issuedOn: "2026-06-15",
      confidence: 0,
      llmConfidence: undefined,
      ...overrides,
    };
  }

  it("all 6 fields + llmConfidence=95 → HIGH", () => {
    const e = makeExtraction({ llmConfidence: 95 });
    const c = computeOcrConfidence(e);
    expect(c.level).toBe("HIGH");
    expect(c.score).toBeGreaterThanOrEqual(0.88);
  });

  it("all 6 fields + llmConfidence=60 → MEDIUM", () => {
    const e = makeExtraction({ llmConfidence: 60 });
    const c = computeOcrConfidence(e);
    expect(c.level).toBe("MEDIUM");
    expect(c.score).toBeGreaterThanOrEqual(0.4);
    expect(c.score).toBeLessThan(0.85);
  });

  it("all 6 fields + no llmConfidence → MEDIUM (default 0.6)", () => {
    const e = makeExtraction();
    const c = computeOcrConfidence(e);
    // fieldScore=1.0 * 0.4 + 0.6 * 0.6 = 0.76 → MEDIUM
    expect(c.level).toBe("MEDIUM");
    expect(c.score).toBeGreaterThan(0.7);
    expect(c.score).toBeLessThan(0.85);
  });

  it("3 of 6 fields + llmConfidence=80 → MEDIUM", () => {
    const e = makeExtraction({
      buyerName: null, buyerTaxNo: null, issuedOn: null,
      llmConfidence: 80,
    });
    const c = computeOcrConfidence(e);
    expect(c.level).toBe("MEDIUM");
  });

  it("all null fields → LOW", () => {
    const e = makeExtraction({
      buyerName: null, buyerTaxNo: null, totalFen: null,
      invoiceCode: null, invoiceNo: null, issuedOn: null,
      llmConfidence: 50,
    });
    const c = computeOcrConfidence(e);
    expect(c.level).toBe("LOW");
    expect(c.score).toBeLessThanOrEqual(0.3);
  });

  it("only 1 field + llmConfidence=30 → LOW", () => {
    const e = makeExtraction({
      buyerName: "启衡精密",
      buyerTaxNo: null, totalFen: null,
      invoiceCode: null, issuedOn: null,
      llmConfidence: 30,
    });
    const c = computeOcrConfidence(e);
    // 1/6 * 0.4 + 0.3 * 0.6 ≈ 0.247 → LOW
    expect(c.level).toBe("LOW");
    expect(c.score).toBeLessThan(0.4);
  });

  it("llmConfidence out of range → clamped to 0–100", () => {
    const e = makeExtraction({ llmConfidence: 120 });
    const c = computeOcrConfidence(e);
    expect(c.score).toBeLessThanOrEqual(1.0);
    // Clamped: fieldScore=1.0*0.4 + min(120,100)/100*0.6 = 0.4 + 0.6 = 1.0 → HIGH
    expect(c.level).toBe("HIGH");
  });

  it("llmConfidence=0 → still weighted by fieldScore", () => {
    const e = makeExtraction({ llmConfidence: 0 });
    const c = computeOcrConfidence(e);
    // 1.0*0.4 + 0.0*0.6 = 0.4 → MEDIUM
    expect(c.level).toBe("MEDIUM");
    expect(c.score).toBe(0.4);
  });

  it("both perfect → score=1.0", () => {
    const e = makeExtraction({ llmConfidence: 100 });
    const c = computeOcrConfidence(e);
    // 1.0*0.4 + 1.0*0.6 = 1.0
    expect(c.score).toBe(1.0);
    expect(c.level).toBe("HIGH");
  });
});

// ── getConfidenceLevel ───────────────────────────────────────

describe("getConfidenceLevel", () => {
  it("≥0.85 → HIGH", () => {
    expect(getConfidenceLevel(0.85)).toBe("HIGH");
    expect(getConfidenceLevel(0.95)).toBe("HIGH");
    expect(getConfidenceLevel(1.0)).toBe("HIGH");
  });

  it("0.40–0.84 → MEDIUM", () => {
    expect(getConfidenceLevel(0.84)).toBe("MEDIUM");
    expect(getConfidenceLevel(0.5)).toBe("MEDIUM");
    expect(getConfidenceLevel(0.4)).toBe("MEDIUM");
  });

  it("<0.40 → LOW", () => {
    expect(getConfidenceLevel(0.39)).toBe("LOW");
    expect(getConfidenceLevel(0.1)).toBe("LOW");
    expect(getConfidenceLevel(0)).toBe("LOW");
  });
});

// ── CORE_FIELDS 常量 ─────────────────────────────────────────

describe("CORE_FIELDS", () => {
  it("contains exactly 6 fields in the expected order", () => {
    expect(CORE_FIELDS).toEqual([
      "buyerName", "buyerTaxNo", "totalFen",
      "invoiceCode", "invoiceNo", "issuedOn",
    ]);
  });
});
