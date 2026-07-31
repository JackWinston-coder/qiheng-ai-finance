/**
 * invoice-title-taxno-verifier 测试套件
 *
 * 3 条作业要求的测试用例：
 *   ① 正常 PASS（公司抬头发票，抬头税号都正确）
 *   ② 抬头不符 FAIL（公司抬头发票，抬头少写"有限"二字）
 *   ③ 火车票个人姓名 PASS（实名制交通票据，票面姓名=出差人）
 *
 * 额外测试覆盖边界场景与对齐 rules.ts Rule 5/6 的新逻辑：
 *   - 实名制票据姓名不符 FAIL（提供 travelerName 时比对）
 *   - TAXI 非公司抬头 FAIL（Rule 5 现覆盖所有非实名行，不再跳过）
 *   - ENTERTAIN 业务招待费纳入公司抬头校验
 */

import { describe, it, expect } from "vitest";
import { verifyInvoiceTitleAndTaxNo } from "../skills/invoice-title-taxno-verifier.mjs";

const COMPANY = "启衡精密制造有限公司";
const TAX_NO = "91320594MA1TXXXX7Q";

describe("verifyInvoiceTitleAndTaxNo", () => {
  // ── 作业要求 3 条测试 ──────────────────────────────────────

  describe("作业要求测试", () => {
    it("① 正常 PASS：公司抬头发票，抬头和税号都正确", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: COMPANY,
        buyerTaxNo: TAX_NO,
        expenseType: "HOTEL",
        description: "住宿费·苏州工业园区",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(true);
      expect(result.issues).toHaveLength(0);
      expect(result.details.checkedTitle).toBe(true);
      expect(result.details.checkedTaxNo).toBe(true);
    });

    it("② 抬头不符 FAIL：公司抬头发票，抬头少写'有限'二字", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "启衡精密制造公司", // 缺少"有限"二字
        buyerTaxNo: TAX_NO,
        expenseType: "OFFICE",
        description: "办公用品采购",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(false);
      expect(result.issues.length).toBeGreaterThanOrEqual(1);
      expect(result.issues.some((i) => i.includes("INVOICE_TITLE_MISMATCH"))).toBe(true);
      expect(result.details.checkedTitle).toBe(true);
    });

    it("③ 火车票个人姓名 PASS：实名制交通票据，票面姓名=出差人", () => {
      const travelerName = "张三";
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: travelerName,
        buyerTaxNo: "320102199001011234", // 个人身份证号
        expenseType: "LONG_TRANSPORT",
        description: "高铁二等座·苏州→上海",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
        travelerName,
      });

      expect(result.valid).toBe(true);
      expect(result.issues).toHaveLength(0);
      expect(result.details.isRealNameTransport).toBe(true);
      expect(result.details.note).toBeDefined();
    });
  });

  // ── 边界场景 ──────────────────────────────────────────────

  describe("边界场景", () => {
    it("抬头税号都错", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "某科技有限公司",
        buyerTaxNo: "123456789012345678",
        expenseType: "COMMUNICATION",
        description: "通讯费报销",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(false);
      expect(result.issues.length).toBe(2);
      expect(result.issues.some((i) => i.includes("INVOICE_TITLE_MISMATCH"))).toBe(true);
      expect(result.issues.some((i) => i.includes("INVOICE_TAXNO_MISMATCH"))).toBe(true);
    });

    it("无票面信息：跳过校验，不报错", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "",
        buyerTaxNo: "",
        expenseType: "HOTEL",
        description: "住宿费",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(true);
      expect(result.issues[0]).toContain("NO_INVOICE_DATA");
    });

    it("飞机票视为实名制交通票据（票面姓名=出差人 → PASS）", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "李四",
        buyerTaxNo: "110101198502031234",
        expenseType: "LONG_TRANSPORT",
        description: "飞机经济舱·上海→北京",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
        travelerName: "李四",
      });

      expect(result.valid).toBe(true);
      expect(result.details.isRealNameTransport).toBe(true);
    });

    it("实名制票据姓名不符 FAIL（提供 travelerName 时比对）", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "王五", // 票面姓名
        buyerTaxNo: "110101199001011234",
        expenseType: "LONG_TRANSPORT",
        description: "高铁二等座·苏州→上海",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
        travelerName: "张三", // 出差人 ≠ 票面姓名
      });

      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.includes("INVOICE_TITLE_MISMATCH"))).toBe(true);
      expect(result.details.isRealNameTransport).toBe(true);
    });

    it("TAXI 非公司抬头 FAIL：Rule 5 现覆盖所有非实名行（不再跳过）", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "滴滴出行", // 非公司全称
        buyerTaxNo: "91110108MA001234XY",
        expenseType: "TAXI",
        description: "加班打车",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.includes("INVOICE_TITLE_MISMATCH"))).toBe(true);
      // TAXI 不在 COMPANY_TITLE_TYPES 中，税号不强制校验
      expect(result.details.checkedTaxNo).toBe(false);
    });

    it("TAXI 公司抬头 PASS：抬头=公司全称，税号不校验", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: COMPANY,
        buyerTaxNo: "91110108MA001234XY", // 任意税号（TAXI 不校验税号）
        expenseType: "TAXI",
        description: "加班打车",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(true);
      expect(result.details.checkedTitle).toBe(true);
      expect(result.details.checkedTaxNo).toBe(false);
    });

    it("ENTERTAIN 业务招待费纳入公司抬头校验（抬头+税号都错）", () => {
      const result = verifyInvoiceTitleAndTaxNo({
        buyerName: "某餐饮公司",
        buyerTaxNo: "123456789012345678",
        expenseType: "ENTERTAIN",
        description: "客户招待·餐饮",
        companyName: COMPANY,
        companyTaxNo: TAX_NO,
      });

      expect(result.valid).toBe(false);
      expect(result.issues.length).toBe(2);
      expect(result.issues.some((i) => i.includes("INVOICE_TITLE_MISMATCH"))).toBe(true);
      expect(result.issues.some((i) => i.includes("INVOICE_TAXNO_MISMATCH"))).toBe(true);
      expect(result.details.checkedTaxNo).toBe(true);
    });
  });
});
