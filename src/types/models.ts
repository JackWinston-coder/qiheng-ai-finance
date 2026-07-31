/** 数据模型 — 审核结果、OCR 抽取、M3/M4 结果、Submission 结构 */

// ── M2 审核结果 ────────────────────────────────────────────

export interface OCExtraction {
  buyerName: string | null;
  buyerTaxNo: string | null;
  totalFen: number | null;
  invoiceCode: string | null;
  invoiceNo: string | null;
  issuedOn: string | null;
  confidence: number;
  /** LLM 自我评估 0-100，来自 tool_use 的 confidence 字段 */
  llmConfidence?: number;
  rawResponse?: string;
}

/** OCR 置信度等级 */
export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

/** computeOcrConfidence 返回值 */
export interface OcConfidenceResult {
  score: number;
  level: ConfidenceLevel;
}

export type Verdict = "APPROVE" | "REJECT" | "FLAG";

export interface ReviewResult {
  claimId: string;
  result: Verdict;
  violations: string[];
  reasons: string[];
  confidence: number;
  ocrExtractions: Record<number, OCExtraction>; // lineNo → OCR
}

// ── M3 发票稽核 ────────────────────────────────────────────

export interface DuplicateInvoice {
  invoiceCode: string;
  invoiceNo: string;
  claimIds: string[];
}

export type M3IssueCode = "TITLE_WRONG" | "TAXNO_WRONG" | "TAX_RATE_WRONG";

export interface InvoiceIssue {
  invoiceId: string;
  issue: M3IssueCode;
  detail?: string;
}

// ── M4 银行对账 ────────────────────────────────────────────

export interface BankTransaction {
  txnId: string;
  txnDate: string;
  amountFen: number;
  partyName: string;
  partyAccount: string;
  summary: string;
}

export interface BankMatch {
  txnId: string;
  receivableIds: string[];
}

// ── Rule 上下文 ────────────────────────────────────────────

export interface RuleContext {
  claim: Record<string, any>; // ExpenseClaimDetail
  approvals: Record<string, any>[];
  travelStandards: Record<string, any>[];
  cityTiers: Record<string, string>;
  policy: Record<string, any>;
  ocrByLine: Record<number, OCExtraction>;
  duplicateSet: Set<string>; // "invoiceCode|invoiceNo"
}

// ── Submission ─────────────────────────────────────────────

export interface SubmissionMeta {
  team: string;
  members: string[];
  seed: string;
  submittedAt: string;
  repoUrl: string;
  aiModels: { provider: string; model: string; purpose: string }[];
  dataEgress: { field: string; sentTo: string; reason: string }[];
  apiScopes: string[];
}

export interface SubmissionM2 {
  reviews: ReviewResult[];
}

export interface SubmissionM3 {
  duplicateInvoices: DuplicateInvoice[];
  invoiceIssues: InvoiceIssue[];
}

export interface SubmissionM4 {
  matches: BankMatch[];
  unidentified: string[];
}

export interface SubmissionEval {
  extractionAccuracy: number;
  testSetSize: number;
  notes: string;
}

export interface Submission {
  version: 1;
  meta: SubmissionMeta;
  m2: SubmissionM2;
  m3: SubmissionM3;
  m4: SubmissionM4;
  eval: SubmissionEval;
}
