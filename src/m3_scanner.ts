/** M3 Invoice Anomaly Scanner
 *
 * 扫描全量 ~23,509 张发票记录，检测重复报销和发票数据问题。
 * 使用 SYSTEM RECORDS（非 OCR 影像）—— M3 与 M2 的证据标准不同。
 *
 * buildDuplicateSet 的 key 格式 `${invoiceCode}|${invoiceNo}` ——
 * M2 规则引擎的 checkDuplicateInvoice 依赖此格式，不得修改。
 */

import type { Config } from "./config.ts";
import type { DuplicateInvoice, InvoiceIssue } from "./types/models.ts";
import { getAllInvoices } from "./client.ts";

// ── 常量 ────────────────────────────────────────────────────────

/** 有效税率集合（小数形式，与发票 taxRate 字段一致） */
const VALID_TAX_RATES: ReadonlySet<number> = new Set([0, 0.03, 0.06, 0.09, 0.13]);

/** invoiceKind → 期望税率（小数形式）
 *  来源：发票合规指引 第二章，结合发票台账实际 taxRate 分布验证。
 *  hotel→6%, train/flight→9%, taxi→3%, vat_special→13%, vat_general→6% */
function loadInvoiceKindRates(policy: Record<string, any>): Record<string, number> {
  // 从 policy.yaml 的 invoice.tax_rates 读取中文品类 → 整数税率 %
  // 再映射到 invoiceKind (英文) → 小数税率
  const raw = policy?.invoice?.tax_rates;
  if (raw && typeof raw === "object") {
    // 直接构建 invoiceKind → 小数税率映射
    const map: Record<string, number> = {};
    // policy.yaml 的 tax_rates key 是中文品类名，value 是整数 %
    // 把中文品类映射到英文 invoiceKind：
    const kindMap: Record<string, string> = {
      "住宿服务": "HOTEL",
      "旅客运输": "TRAIN",  // TRAIN, FLIGHT 都是 9%
      "出租车客运": "TAXI",
      "原材料采购": "VAT_SPECIAL",
      "外协加工": "VAT_SPECIAL",
      "服务类": "VAT_GENERAL",
      "办公采购": "VAT_SPECIAL",
    };
    for (const [cnName, rateInt] of Object.entries(raw as Record<string, any>)) {
      const ik = kindMap[cnName];
      if (ik && typeof rateInt === "number") {
        // 整数 % → 小数（policy.yaml 中 tax_rates 的值就是整数百分比）
        // 但我们需要区分：policy.yaml 的数值是整数百分比，发票 taxRate 是小数
        const rate = rateInt > 1 ? rateInt / 100 : rateInt; // 智能适配
        map[ik] = rate;
        // FLIGHT 和 TRAIN 税率相同
        if (ik === "TRAIN") map["FLIGHT"] = rate;
      }
    }
    if (Object.keys(map).length > 0) return map;
  }
  // 硬编码兜底（小数形式，与发票 taxRate 字段一致）
  return {
    HOTEL: 0.06,
    TRAIN: 0.09,
    FLIGHT: 0.09,
    TAXI: 0.03,
    VAT_SPECIAL: 0.13,
    VAT_GENERAL: 0.06,
  };
}

// ── 从 policy 提取税率映射 ────────────────────────────────────

function loadVendorCategoryRates(policy: Record<string, any>): Record<string, number> {
  const raw = policy?.invoice?.vendor_category_tax;
  if (raw && typeof raw === "object") {
    const map: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
      if (typeof v === "object" && v !== null && "rate" in v) {
        // policy.yaml 存整数百分比 (13=13%)，发票 taxRate 是小数 (0.13=13%)
        // 除以 100 统一为小数
        map[k] = (v as { rate: number }).rate / 100;
      }
    }
    if (Object.keys(map).length > 0) return map;
  }
  // 硬编码兜底：整数% → 小数
  return {
    MATERIAL: 0.13,
    OUTSOURCE: 0.13,
    SERVICE: 0.06,
    OFFICE: 0.13,
  };
}

function loadExpenseKeywordRates(policy: Record<string, any>): [string, number][] {
  const raw = policy?.invoice?.expense_tax_rate;
  if (raw && typeof raw === "object") {
    const entries: [string, number][] = [];
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
      if (typeof v === "number") entries.push([k, v]);
    }
    if (entries.length > 0) {
      // policy.yaml 存整数%，转为小数
      return entries.map(([k, v]) => [k, v / 100] as [string, number]);
    }
  }
  // 硬编码兜底：整数% → 小数
  return [
    ["住宿", 0.06],
    ["长途", 0.09],
    ["高铁", 0.09],
    ["火车", 0.09],
    ["飞机", 0.09],
    ["机票", 0.09],
    ["打车", 0.03],
    ["出租车", 0.03],
    ["网约车", 0.03],
    ["办公", 0.13],
    ["耗材", 0.13],
    ["设备", 0.13],
  ];
}

// ── buildDuplicateSet ───────────────────────────────────────────
// key 格式 `${invoiceCode}|${invoiceNo}` —— M2 引擎依赖此格式

export function buildDuplicateSet(invoices: any[]): Set<string> {
  const counts = new Map<string, number>();

  for (const inv of invoices) {
    const code = ((inv.invoiceCode ?? "") as string).trim();
    const no = ((inv.invoiceNo ?? "") as string).trim();
    if (!code || !no) continue;
    const key = `${code}|${no}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return new Set(
    [...counts].filter(([, c]) => c >= 2).map(([k]) => k),
  );
}

// ── 标题校验 ────────────────────────────────────────────────────

function checkTitle(
  inv: any,
  companyFullName: string,
): { issue: "TITLE_WRONG"; detail: string } | null {
  const buyer = inv.buyer;
  const buyerName: string | null | undefined =
    buyer && typeof buyer === "object" ? (buyer.name ?? null) : null;

  // 买方名称为空
  if (!buyerName || (typeof buyerName === "string" && buyerName.trim() === "")) {
    return { issue: "TITLE_WRONG", detail: "购方名称为空" };
  }

  const name = buyerName.trim();
  if (name === companyFullName) return null;

  // 已知常见错误（来源：发票合规指引 第一章）
  const knownErrors: string[] = [
    "启恒精密制造有限公司", // 错别字 "启恒"
    "启衡精密", // 简称，缺少 "制造有限公司"
  ];

  for (const known of knownErrors) {
    if (name.includes(known) || known.includes(name)) {
      return {
        issue: "TITLE_WRONG",
        detail: `购方名称 "${name}" 为已知常见错误（匹配: "${known}"），正确应为 "${companyFullName}"`,
      };
    }
  }

  return {
    issue: "TITLE_WRONG",
    detail: `购方名称 "${name}" 不等于 "${companyFullName}"`,
  };
}

// ── 税号校验 ────────────────────────────────────────────────────

function checkTaxNo(
  inv: any,
  companyTaxNo: string,
): { issue: "TAXNO_WRONG"; detail: string } | null {
  const buyer = inv.buyer;
  const buyerTaxNo: string | null | undefined =
    buyer && typeof buyer === "object" ? (buyer.taxNo ?? null) : null;

  // 税号为空
  if (!buyerTaxNo || (typeof buyerTaxNo === "string" && buyerTaxNo.trim() === "")) {
    return { issue: "TAXNO_WRONG", detail: "购方税号为空" };
  }

  if (buyerTaxNo.trim() !== companyTaxNo) {
    return {
      issue: "TAXNO_WRONG",
      detail: `购方税号 "${buyerTaxNo}" 不等于 "${companyTaxNo}"`,
    };
  }

  return null;
}

// ── 确定期望税率 ─────────────────────────────────────────────────

function determineExpectedRate(
  inv: any,
  vendorCategoryRates: Record<string, number>,
  _expenseKeywordRates: [string, number][],
  invoiceKindRates: Record<string, number>,
): number | null {
  // 策略优先级：vendor category > invoiceKind > 不可确定

  // 1) 供应商类别（来源：policy.invoice.vendor_category_tax）
  const vendorCategory: string | undefined =
    inv.vendorCategory ?? inv.sellerCategory ?? inv.vendor_category ?? inv.category;
  if (vendorCategory && vendorCategoryRates[vendorCategory] !== undefined) {
    return vendorCategoryRates[vendorCategory];
  }

  // 2) invoiceKind 映射（来源：发票合规指引 第二章 + 发票台账实际分布）
  //    例如 HOTEL→6%, TAXI→3%, TRAIN→9%, VAT_SPECIAL→13%, VAT_GENERAL→6%
  const ik = (inv.invoiceKind ?? "") as string;
  if (ik && invoiceKindRates[ik] !== undefined) {
    return invoiceKindRates[ik];
  }

  // 3) 无法确定期望税率
  return null;
}

// ── 税率校验 ────────────────────────────────────────────────────

function checkTaxRate(
  inv: any,
  vendorCategoryRates: Record<string, number>,
  expenseKeywordRates: [string, number][],
  invoiceKindRates: Record<string, number>,
): { issue: "TAX_RATE_WRONG"; detail: string } | null {
  const taxRate = inv.taxRate;
  if (taxRate == null) return null; // 无税率数据，不判定

  const expectedRate = determineExpectedRate(inv, vendorCategoryRates, expenseKeywordRates, invoiceKindRates);
  const trNum = Number(taxRate);

  if (expectedRate !== null) {
    if (trNum !== expectedRate) {
      return {
        issue: "TAX_RATE_WRONG",
        detail: `发票类型 ${inv.invoiceKind ?? "?"} 期望税率为 ${expectedRate} (${Math.round(expectedRate * 100)}%)，实际为 ${trNum} (${Math.round(trNum * 100)}%)`,
      };
    }
    return null;
  }

  // 无法确定期望税率——仅校验是否在有效集合内
  if (!VALID_TAX_RATES.has(trNum)) {
    return {
      issue: "TAX_RATE_WRONG",
      detail: `税率 ${trNum} 不在有效范围 (0%, 3%, 6%, 9%, 13%)`,
    };
  }

  return null;
}

// ── 提取 claimId ─────────────────────────────────────────────────

function extractClaimId(inv: any): string | null {
  return (inv.claimId ?? inv.claim_id ?? inv.refClaimId ?? inv.refId ?? null) as string | null;
}

// ── scanInvoices ─────────────────────────────────────────────────

export async function scanInvoices(
  config: Config,
  policy: Record<string, any>,
): Promise<{ duplicateInvoices: DuplicateInvoice[]; invoiceIssues: InvoiceIssue[] }> {
  void config; // config 用于 initClient 初始化后的全局客户端，此处保留接口一致性
  // 1) 加载全量发票
  const invoices: any[] = await getAllInvoices();
  console.warn(`[M3] 共加载 ${invoices.length} 张发票记录`);

  // 2) 按 (invoiceCode, invoiceNo) 分组
  const groups = new Map<string, any[]>();
  const invalidInvoices: any[] = [];

  for (const inv of invoices) {
    const code = ((inv.invoiceCode ?? "") as string).trim();
    const no = ((inv.invoiceNo ?? "") as string).trim();
    if (!code || !no) {
      invalidInvoices.push(inv);
      continue;
    }
    const key = `${code}|${no}`;
    const list = groups.get(key) ?? [];
    list.push(inv);
    groups.set(key, list);
  }

  if (invalidInvoices.length > 0) {
    console.warn(`[M3] ${invalidInvoices.length} 张发票缺少发票代码/号码，跳过重复检测`);
  }

  // 3) 构建 DuplicateInvoice 列表
  const duplicateInvoices: DuplicateInvoice[] = [];

  for (const [key, invList] of groups) {
    if (invList.length < 2) continue;

    const claimIds: string[] = [];
    for (const inv of invList) {
      const cid = extractClaimId(inv);
      if (cid && !claimIds.includes(cid)) {
        claimIds.push(cid);
      }
    }

    const [code, no] = key.split("|");
    duplicateInvoices.push({ invoiceCode: code, invoiceNo: no, claimIds });
  }

  // 4) 逐张发票检查数据问题（每张发票 id 只检查一次）
  // 只检查启衡作为买方的发票（TITLE_WRONG/TAXNO_WRONG 检查的是购方信息）。
  // SALES_OUTPUT 类型中启衡是卖方(seller)，买方是客户，购方≠启衡不构成质量问题。
  const companyFullName: string = policy?.company?.full_name ?? "启衡精密制造有限公司";
  const companyTaxNo: string = policy?.company?.tax_no ?? "91320594MA1TXXXX7Q";

  // 从 policy 加载税率映射（优先 policy.yaml，兜底硬编码）
  const vendorCategoryRates = loadVendorCategoryRates(policy);
  const expenseKeywordRates = loadExpenseKeywordRates(policy);
  const invoiceKindRates = loadInvoiceKindRates(policy);

  const invoiceIssues: InvoiceIssue[] = [];
  const processedIds = new Set<string>();

  for (const inv of invoices) {
    const invId: string =
      (inv.id ?? `${inv.invoiceCode ?? "?"}|${inv.invoiceNo ?? "?"}`) as string;
    if (!invId || processedIds.has(invId)) continue;
    processedIds.add(invId);

    // TITLE_WRONG / TAXNO_WRONG 仅检查启衡作为购方的发票（进项/费用类）
    // SALES_OUTPUT 的 buyer 是客户，buyer≠启衡不构成质量问题
    const isQihengBuyer = inv.type !== "SALES_OUTPUT";

    // a. TITLE_WRONG: buyer.name 不等于或不包含公司全称
    if (isQihengBuyer) {
      const titleIssue = checkTitle(inv, companyFullName);
      if (titleIssue) {
        invoiceIssues.push({ invoiceId: invId, ...titleIssue });
      }

      // b. TAXNO_WRONG: buyer.taxNo 为空或不等于公司税号
      const taxNoIssue = checkTaxNo(inv, companyTaxNo);
      if (taxNoIssue) {
        invoiceIssues.push({ invoiceId: invId, ...taxNoIssue });
      }
    }

    // c. TAX_RATE_WRONG: taxRate 与期望值不符（全量检查，不限发票类型）
    const taxRateIssue = checkTaxRate(inv, vendorCategoryRates, expenseKeywordRates, invoiceKindRates);
    if (taxRateIssue) {
      invoiceIssues.push({ invoiceId: invId, ...taxRateIssue });
    }
  }

  console.warn(
    `[M3] 扫描完成：${duplicateInvoices.length} 组重复发票，${invoiceIssues.length} 个发票问题`,
  );

  return { duplicateInvoices, invoiceIssues };
}
