import { describe, it, expect } from "vitest";
import { buildResultSummary } from "../src/results.ts";
import type { Submission } from "../../src/types/models.ts";

function makeSubmission(overrides: Partial<Submission> = {}): Submission {
  return {
    version: 1,
    meta: {
      team: "test",
      members: ["tester"],
      seed: "test-seed",
      submittedAt: "2026-08-01T00:00:00+08:00",
      repoUrl: "",
      aiModels: [],
      dataEgress: [],
      apiScopes: [],
    },
    m2: {
      reviews: [
        { claimId: "BX-001", result: "APPROVE", violations: [], reasons: [], confidence: 0.9, ocrExtractions: {} },
        { claimId: "BX-002", result: "REJECT", violations: ["OVER_STANDARD_HOTEL"], reasons: ["超标"], confidence: 0.8, ocrExtractions: {} },
      ],
    },
    m3: {
      duplicateInvoices: [{ invoiceCode: "C1", invoiceNo: "N1", claimIds: ["BX-001", "BX-002"] }],
      invoiceIssues: [{ invoiceId: "INV1", issue: "TITLE_WRONG", detail: "错" }],
    },
    m4: {
      matches: [{ txnId: "T1", receivableIds: ["R1"] }],
      unidentified: ["U1", "U2"],
    },
    eval: { extractionAccuracy: 0.933, testSetSize: 30, notes: "test" },
    ...overrides,
  };
}

describe("buildResultSummary", () => {
  it("统计 approve/reject/flag", () => {
    const sub = makeSubmission();
    const summary = buildResultSummary(sub);
    expect(summary.approve).toBe(1);
    expect(summary.reject).toBe(1);
    expect(summary.flag).toBe(0);
  });

  it("统计 M3 重复组和票面问题", () => {
    const sub = makeSubmission();
    const summary = buildResultSummary(sub);
    expect(summary.dupGroups).toBe(1);
    expect(summary.invoiceIssues).toBe(1);
  });

  it("统计 M4 匹配和未识别", () => {
    const sub = makeSubmission();
    const summary = buildResultSummary(sub);
    expect(summary.matches).toBe(1);
    expect(summary.unidentified).toBe(2);
  });

  it("EVAL 任务带 evalAccuracy", () => {
    const sub = makeSubmission();
    const summary = buildResultSummary(sub, true);
    expect(summary.evalAccuracy).toBe(0.933);
  });
});
