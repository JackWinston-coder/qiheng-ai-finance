/** M3 发票扫描测试 */

import { describe, it, expect } from "vitest";
import { buildDuplicateSet } from "../m3_scanner.ts";

describe("buildDuplicateSet", () => {
  it("empty → empty", () => {
    expect(buildDuplicateSet([]).size).toBe(0);
  });

  it("no duplicates → empty", () => {
    const invoices = [
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: "002", invoiceNo: "002" },
    ];
    expect(buildDuplicateSet(invoices).size).toBe(0);
  });

  it("one duplicate → 1 element", () => {
    const invoices = [
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: "002", invoiceNo: "002" },
    ];
    expect(buildDuplicateSet(invoices)).toEqual(new Set(["001|001"]));
  });

  it("multiple duplicates", () => {
    const invoices = [
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: "002", invoiceNo: "002" },
      { invoiceCode: "002", invoiceNo: "002" },
    ];
    expect(buildDuplicateSet(invoices)).toEqual(new Set(["001|001", "002|002"]));
  });

  it("missing fields → skipped", () => {
    const invoices = [
      { invoiceCode: "001", invoiceNo: "001" },
      { invoiceCode: null, invoiceNo: "002" },
      {},
    ];
    expect(buildDuplicateSet(invoices).size).toBe(0);
  });
});
