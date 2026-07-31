/** M4 Bank Reconciliation Matcher
 *
 * 匹配银行流水 CSV 记录与 ERP 应收账款。
 * 保守策略：宁可漏匹不可错配（better to miss a match than make a wrong match）。
 *
 * CSV 格式为 GBK 编码：
 *   第 1-4 行：元信息（账户名称、账号、账户类型、打印日期）
 *   第 5 行：表头
 *   第 6 行起：数据行，列为 交易日期,交易时间,借贷标志,交易金额,账户余额,
 *            对方名称,对方账号,摘要,用途,交易流水号
 */

import { readFileSync, readdirSync, statSync } from "fs";
import { resolve, extname } from "path";
import type { Config } from "./config.ts";
import type { BankTransaction, BankMatch } from "./types/models.ts";
import { getAllReceivables } from "./client.ts";

// ── GBK 解码 ────────────────────────────────────────────────────

/**
 * 使用 GBK 编码解析 Buffer。
 * Node 22+ 内置 TextDecoder("gbk")，低版本回退到 latin1。
 */
function decodeGbk(buf: Buffer): string {
  try {
    const decoder = new TextDecoder("gbk");
    return decoder.decode(buf);
  } catch {
    // 回退方案：优先尝试常用编码
    console.warn("[M4] TextDecoder('gbk') 不可用，尝试回退解码");
    try {
      const decoder = new TextDecoder("gb2312");
      return decoder.decode(buf);
    } catch {
      // 最后尝试 latin1（单字节映射，中文字符乱码但结构化数据可读）
      return buf.toString("latin1");
    }
  }
}

// ── CSV 行解析 ──────────────────────────────────────────────────

/**
 * 引号感知的 CSV 行解析。
 * 金额字段如 "64,738.76" 内部含有逗号，不能用 na ve split(",") 处理。
 */
function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '"') {
        inQuote = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuote = true;
    } else if (ch === ",") {
      cols.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

// ── 金额解析 ────────────────────────────────────────────────────

/**
 * 解析 CSV 中的金额字段。
 * 格式如 "64,738.76" — 先去掉逗号，解析为 float，乘以 100，四舍五入。
 */
function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").replace(/"/g, "").trim();
  const val = parseFloat(cleaned);
  if (isNaN(val) || val < 0) return null;
  return Math.round(val * 100);
}

// ── parseBankCsv ────────────────────────────────────────────────

/**
 * 从目录或单文件解析银行流水 CSV。
 *
 * @param bankPath 银行流水 CSV 文件路径或包含 CSV 的目录
 *                  - 如果是目录：递归查找所有 .csv 文件（不限于 "银行流水_" 前缀）
 *                  - 如果是 .csv 文件：直接解析该文件
 * @returns 解析出的流水记录数组
 */
export function parseBankCsv(bankPath: string): BankTransaction[] {
  const resolvedPath = resolve(bankPath);

  let csvFiles: string[] = [];
  try {
    const st = statSync(resolvedPath);
    if (st.isFile()) {
      // ── 单文件模式 ──
      if (extname(resolvedPath).toLowerCase() === ".csv") {
        csvFiles = [resolvedPath];
      } else {
        console.warn(`[M4] 不是 CSV 文件: ${resolvedPath}`);
        return [];
      }
    } else if (st.isDirectory()) {
      // ── 目录模式 ──
      try {
        csvFiles = readdirSync(resolvedPath)
          .filter((f) => f.toLowerCase().endsWith(".csv"))
          .map((f) => resolve(resolvedPath, f));
      } catch (err) {
        console.warn(`[M4] CSV 目录无法读取: ${bankPath}`, err);
        return [];
      }
    } else {
      console.warn(`[M4] 路径无效: ${bankPath}`);
      return [];
    }
  } catch {
    console.warn(`[M4] 路径不存在: ${bankPath}`);
    return [];
  }

  if (csvFiles.length === 0) {
    console.warn(`[M4] 未找到 CSV 文件: ${bankPath}`);
    return [];
  }

  const transactions: BankTransaction[] = [];

  for (const filePath of csvFiles) {
    let text: string;
    try {
      const buf = readFileSync(filePath);
      text = decodeGbk(buf);
    } catch (err) {
      console.warn(`[M4] 无法读取文件: ${filePath}`, err);
      continue;
    }

    const lines = text.split("\n");

    // 不足 6 行：不够元信息 + 表头 + 至少一行数据
    if (lines.length < 6) {
      console.warn(`[M4] ${filePath} 行数不足，跳过`);
      continue;
    }

    // 第 1-4 行：元信息（账户名称、账号、类型、打印日期）—— 跳过
    // 第 5 行：表头 —— 跳过
    // 第 6 行起：数据行
    // 列：0=交易日期, 1=交易时间, 2=借贷标志, 3=交易金额, 4=账户余额,
    //     5=对方名称, 6=对方账号, 7=摘要, 8=用途, 9=交易流水号

    for (let i = 5; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const cols = parseCsvLine(line);
      if (cols.length < 10) continue;

      try {
        const amountFen = parseAmount(cols[3] ?? "");
        if (amountFen === null) continue;

        transactions.push({
          txnId: (cols[9] ?? "").trim(),
          txnDate: (cols[0] ?? "").trim(),
          amountFen,
          partyName: (cols[5] ?? "").trim(),
          partyAccount: (cols[6] ?? "").trim(),
          summary: `${cols[7] ?? ""} ${cols[8] ?? ""}`.trim(),
        });
      } catch {
        // skip malformed row
      }
    }
  }

  console.warn(`[M4] 解析 ${transactions.length} 笔银行流水 (${csvFiles.length} 个文件)`);
  return transactions;
}

// ── 名称模糊匹配 ────────────────────────────────────────────────

/** 公司名称中常见的可剥离后缀 */
const COMPANY_SUFFIXES = [
  "有限公司",
  "有限责任公司",
  "股份有限公司",
  "责任公司",
  "分公司",
  "（",
  "）",
  "(",
  ")",
];

/**
 * 剥离公司名称中的常见后缀，得到核心名称用于模糊匹配。
 * 例："深圳华为技术有限公司" → "深圳华为技术"
 */
function stripCompany(name: string): string {
  let s = name.trim();
  for (const suffix of COMPANY_SUFFIXES) {
    while (s.includes(suffix)) {
      s = s.replace(suffix, "");
    }
  }
  return s.trim();
}

/**
 * 模糊名称匹配：剥离公司后缀后检查是否一方包含另一方。
 * 返回 true 表示名称可接受为匹配。
 */
function fuzzyMatchName(bankName: string, receivableName: string): boolean {
  if (!bankName || !receivableName) return false;

  // 完全一致
  if (bankName.trim() === receivableName.trim()) return true;

  const b = stripCompany(bankName);
  const r = stripCompany(receivableName);
  if (!b || !r) return false;

  return b.includes(r) || r.includes(b);
}

// ── matchTransactions ───────────────────────────────────────────

export function matchTransactions(
  transactions: BankTransaction[],
  receivables: any[],
): { matches: BankMatch[]; unidentified: string[] } {
  // 按金额建立索引：amountFen → receivables[]
  const byAmount = new Map<number, any[]>();
  for (const rec of receivables) {
    const af = rec.amountFen ?? 0;
    const list = byAmount.get(af) ?? [];
    list.push(rec);
    byAmount.set(af, list);
  }

  const matches: BankMatch[] = [];
  const unidentified: string[] = [];

  for (const txn of transactions) {
    const candidates = byAmount.get(txn.amountFen) ?? [];

    // 0 候选 → 未识别
    if (candidates.length === 0) {
      unidentified.push(txn.txnId);
      continue;
    }

    // 1 候选 → 做名称模糊匹配
    if (candidates.length === 1) {
      const only = candidates[0];
      const receivablesName = (only.customerName ?? "") as string;
      if (fuzzyMatchName(txn.partyName, receivablesName)) {
        matches.push({ txnId: txn.txnId, receivableIds: [only.id] });
      } else {
        unidentified.push(txn.txnId);
      }
      continue;
    }

    // 多候选 → 用名称模糊匹配缩小范围
    const nameMatches = candidates.filter((c) =>
      fuzzyMatchName(txn.partyName, ((c.customerName ?? "") as string)),
    );

    // 过滤后仅剩 1 个 → 匹配
    if (nameMatches.length === 1) {
      matches.push({ txnId: txn.txnId, receivableIds: [nameMatches[0].id] });
    } else {
      // 0 个或仍大于 1 个 → 模糊不清，保守到底（宁可漏匹不可错配）
      unidentified.push(txn.txnId);
    }
  }

  console.warn(`[M4] 匹配完成: ${matches.length} 笔匹配, ${unidentified.length} 笔未识别`);
  return { matches, unidentified };
}

// ── runM4 ───────────────────────────────────────────────────────

/**
 * M4 主入口：解析银行流水 CSV + 获取应收账款 + 执行匹配。
 *
 * @param config 全局配置（用于默认路径兜底）
 * @param bankPath 用户指定的银行流水路径（单文件或目录），未提供时回退到 config.rawDataDir
 */
export async function runM4(
  config: Config,
  bankPath?: string,
): Promise<{ matches: BankMatch[]; unidentified: string[] }> {
  const csvPath = bankPath || config.rawDataDir || "./data/raw";

  const transactions = parseBankCsv(csvPath);
  if (transactions.length === 0) {
    return { matches: [], unidentified: [] };
  }

  const receivables = await getAllReceivables();
  console.warn(`[M4] 共获取 ${receivables.length} 条应收记录`);

  return matchTransactions(transactions, receivables);
}
