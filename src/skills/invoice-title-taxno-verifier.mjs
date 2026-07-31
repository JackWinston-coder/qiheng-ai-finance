#!/usr/bin/env node
/**
 * invoice-title-taxno-verifier — 发票抬头/税号合规校验 Skill
 *
 * 从启衡精密 AI 财务提效 POC 的规则引擎中提取，封装为独立 Skill。
 * 逻辑对齐 src/rules.ts 的 Rule 5（checkInvoiceTitleMismatch）与 Rule 6（checkInvoiceTaxnoMismatch）。
 *
 * 使用方式：
 *   node invoice-title-taxno-verifier.mjs <buyerName> <buyerTaxNo> <expenseType> <description> <companyName> <companyTaxNo> [travelerName]
 *
 * 示例（正常 PASS）：
 *   node invoice-title-taxno-verifier.mjs "启衡精密制造有限公司" "91320594MA1TXXXX7Q" "HOTEL" "住宿费" "启衡精密制造有限公司" "91320594MA1TXXXX7Q"
 *
 * 示例（抬头不符 FAIL）：
 *   node invoice-title-taxno-verifier.mjs "启衡精密制造公司" "91320594MA1TXXXX7Q" "HOTEL" "住宿费" "启衡精密制造有限公司" "91320594MA1TXXXX7Q"
 *
 * 示例（火车票个人姓名 PASS）：
 *   node invoice-title-taxno-verifier.mjs "张三" "320102199001011234" "LONG_TRANSPORT" "高铁二等座" "启衡精密制造有限公司" "91320594MA1TXXXX7Q" "张三"
 */

// ── 常量 ─────────────────────────────────────────────────────

/** 实名制交通票据关键词 — 票面为个人姓名，非公司抬头 */
const REAL_NAME_TRANSPORT_KEYWORDS = ["高铁", "火车", "飞机", "机票", "动车"];

/**
 * 公司抬头发票 expenseType 集合 — 这些发票的抬头与税号都必须是公司全称/税号。
 * 与 src/rules.ts 的 COMPANY_TITLE_TYPES 保持一致（含 ENTERTAIN 业务招待费）。
 */
const COMPANY_TITLE_TYPES = new Set([
  "HOTEL",          // 住宿费
  "OFFICE",         // 办公费
  "COMMUNICATION",  // 通讯费
  "TRAINING",       // 培训费
  "MEAL",           // 伙食补助
  "LONG_TRANSPORT", // 长途交通
  "ENTERTAIN",      // 业务招待费
  "OTHER",          // 其他
  // Chinese fallback
  "住宿费",
  "办公费",
  "通讯费",
  "培训费",
  "伙食补助",
  "长途交通费",
  "业务招待费",
  "其他",
]);

// ── 核心逻辑 ─────────────────────────────────────────────────

/**
 * 判断是否为实名制交通票据（高铁/火车/飞机/动车）。
 * 这类票据票面上永远是个人姓名，无法开出公司抬头。
 */
function isRealNameTransport(expenseType, description) {
  const combined = `${description ?? ""} ${expenseType ?? ""}`.toLowerCase();
  return REAL_NAME_TRANSPORT_KEYWORDS.some((kw) =>
    combined.includes(kw.toLowerCase())
  );
}

/**
 * 判断是否为公司抬头发票（住宿/办公/通讯/培训/招待/伙食/长途交通/其他）。
 * 这类发票税号必须是公司税号（对应 Rule 6）。
 */
function isCompanyTitleInvoice(expenseType) {
  return COMPANY_TITLE_TYPES.has(expenseType ?? "");
}

/**
 * 发票抬头/税号合规校验 · 主入口
 *
 * 对齐 rules.ts：
 *   - Rule 5（抬头）：实名制票据比对待核对出差人姓名；其余所有有 buyerName 的行
 *     均比对 buyerName == companyName（含 TAXI/CITY_TRANSPORT）。
 *   - Rule 6（税号）：仅公司抬头发票（COMPANY_TITLE_TYPES）比对 buyerTaxNo == companyTaxNo，
 *     实名制票据跳过税号比对。
 *
 * @param {Object} input
 * @param {string} input.buyerName      - 票面 / 系统记录的购买方名称
 * @param {string} input.buyerTaxNo     - 票面 / 系统记录的购买方税号
 * @param {string} input.expenseType    - ERP 费用类型（如 HOTEL / LONG_TRANSPORT / TAXI / ENTERTAIN）
 * @param {string} input.description    - 报销行描述
 * @param {string} input.companyName    - 公司标准全称
 * @param {string} input.companyTaxNo   - 公司标准税号
 * @param {string} [input.travelerName] - 出差人姓名（实名制票据姓名比对用，可选）
 * @returns {{ valid: boolean, issues: string[], details: object }}
 */
export function verifyInvoiceTitleAndTaxNo(input) {
  const {
    buyerName,
    buyerTaxNo,
    expenseType,
    description,
    companyName,
    companyTaxNo,
    travelerName,
  } = input;

  const issues = [];
  const details = { checkedTitle: false, checkedTaxNo: false, isRealNameTransport: false };

  // --- 0. 边界：无票面信息 ---
  if (!buyerName && !buyerTaxNo) {
    issues.push("NO_INVOICE_DATA: 无票面抬头/税号信息，跳过校验");
    return { valid: true, issues, details };
  }

  // --- 1. 实名制交通票据（高铁/火车/飞机/动车） ---
  // 对应 Rule 5：票面为个人姓名，税号为身份证号，不适用公司税号比对。
  // 若提供出差人姓名，且票面姓名既非出差人也非公司 → INVOICE_TITLE_MISMATCH。
  if (isRealNameTransport(expenseType, description)) {
    details.isRealNameTransport = true;
    details.checkedTitle = true;
    details.checkedTaxNo = true;
    if (travelerName && buyerName && buyerName !== travelerName && buyerName !== companyName) {
      issues.push(
        `INVOICE_TITLE_MISMATCH: 实名制票据票面姓名"${buyerName}" ≠ 出差人"${travelerName}"`
      );
    } else {
      details.note = "实名制交通票据（高铁/火车/飞机），票面为个人姓名，税号为身份证号，不适用公司比对";
    }
    return { valid: issues.length === 0, issues, details };
  }

  // --- 2. 非实名制：所有有 buyerName 的行均比对公司全称（对应 Rule 5）---
  // 覆盖 HOTEL/MEAL/LONG_TRANSPORT/COMMUNICATION/ENTERTAIN/OTHER + TAXI/CITY_TRANSPORT 等场景。
  if (buyerName) {
    details.checkedTitle = true;
    if (buyerName !== companyName) {
      issues.push(
        `INVOICE_TITLE_MISMATCH: 票面抬头"${buyerName}" ≠ 公司全称"${companyName}"`
      );
    }
  }

  // --- 3. 税号校验：仅公司抬头发票（对应 Rule 6）---
  if (isCompanyTitleInvoice(expenseType)) {
    if (buyerTaxNo) {
      details.checkedTaxNo = true;
      if (buyerTaxNo !== companyTaxNo) {
        issues.push(
          `INVOICE_TAXNO_MISMATCH: 票面税号"${buyerTaxNo}" ≠ 公司税号"${companyTaxNo}"`
        );
      }
    }
  } else {
    // 非公司抬头类型（TAXI/CITY_TRANSPORT 等）：抬头仍需为公司全称，但税号不强制校验
    details.note = `费用类型"${expenseType}"不在公司抬头发票类型中，跳过税号校验`;
  }

  return {
    valid: issues.length === 0,
    issues,
    details,
  };
}

// ── CLI 入口 ─────────────────────────────────────────────────
if (import.meta.url === `file://${process.argv[1]}`) {
  const [,, buyerName, buyerTaxNo, expenseType, description, companyName, companyTaxNo, travelerName] = process.argv;

  if (!buyerName || !buyerTaxNo || !expenseType || !description || !companyName || !companyTaxNo) {
    console.error("用法: node invoice-title-taxno-verifier.mjs <buyerName> <buyerTaxNo> <expenseType> <description> <companyName> <companyTaxNo> [travelerName]");
    process.exit(1);
  }

  const result = verifyInvoiceTitleAndTaxNo({
    buyerName, buyerTaxNo, expenseType, description, companyName, companyTaxNo, travelerName,
  });

  console.log(JSON.stringify(result, null, 2));
  process.exit(result.valid ? 0 : 1);
}
