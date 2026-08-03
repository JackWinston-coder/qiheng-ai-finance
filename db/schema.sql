-- db/schema.sql
-- 启衡 AI 财务审核 Web 应用 — PG schema

-- 启用 UUID 扩展
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. 用户（2 个固定账号，无角色无权限矩阵）
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. 任务（PgBoss 队列 + 业务进度合一）
CREATE TABLE jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  type TEXT NOT NULL,                    -- RUN | EVAL
  status TEXT NOT NULL DEFAULT 'QUEUED', -- QUEUED | RUNNING | COMPLETED | FAILED
  params JSONB NOT NULL DEFAULT '{}',
  progress INT NOT NULL DEFAULT 0,
  progress_detail JSONB,
  result_summary JSONB,
  error_code TEXT,
  error_message TEXT,
  error_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);
CREATE INDEX idx_jobs_user_id ON jobs(user_id);
CREATE INDEX idx_jobs_status ON jobs(status);
CREATE INDEX idx_jobs_created_at ON jobs(created_at DESC);

-- 3. M2 每单审核结果
CREATE TABLE reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  result TEXT NOT NULL,                  -- AI 判定结果: APPROVE | REJECT | FLAG
  violations JSONB NOT NULL DEFAULT '[]',
  reasons JSONB NOT NULL DEFAULT '[]',
  confidence NUMERIC,
  ocr_extractions JSONB,
  -- 财务确认 + 回写 ERP 状态（AI 建议 → 财务确认 → 回写 ERP）
  writeback_status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | WRITTEN_BACK | FAILED
  confirmed_by UUID REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  final_result TEXT,                     -- 财务确认后的最终结果（可覆盖 AI 判定）
  notes TEXT,                            -- 财务备注
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_reviews_job_id ON reviews(job_id);
CREATE INDEX idx_reviews_claim_id ON reviews(claim_id);
CREATE INDEX idx_reviews_job_result ON reviews(job_id, result);
CREATE INDEX idx_reviews_writeback ON reviews(job_id, writeback_status);

-- 4. M3 重复发票
CREATE TABLE duplicate_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  invoice_code TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  claim_ids JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX idx_dup_invoices_job_id ON duplicate_invoices(job_id);

-- 5. M3 票面问题
CREATE TABLE invoice_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL,
  issue TEXT NOT NULL,                   -- TITLE_WRONG | TAXNO_WRONG | TAX_RATE_WRONG
  detail TEXT
);
CREATE INDEX idx_invoice_issues_job_id ON invoice_issues(job_id);
CREATE INDEX idx_invoice_issues_issue ON invoice_issues(issue);

-- 6. M4 匹配
CREATE TABLE bank_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  txn_id TEXT NOT NULL,
  receivable_ids JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX idx_bank_matches_job_id ON bank_matches(job_id);

-- 7. 银行流水文件管理
CREATE TABLE bank_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_filename TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  job_id UUID REFERENCES jobs(id)
);
CREATE UNIQUE INDEX idx_bank_uploads_one_current ON bank_uploads(is_current) WHERE is_current = TRUE;

-- 8. 报销单快照
CREATE TABLE claims_snapshot (
  id TEXT PRIMARY KEY,                   -- claim_id (BX-xxxxxx)
  status TEXT NOT NULL,
  employee_name TEXT,
  job_level TEXT,
  department TEXT,
  submitted_at TIMESTAMPTZ,
  total_amount_fen BIGINT,
  expense_types JSONB,
  city TEXT,
  nights INT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_job_id UUID REFERENCES jobs(id),
  last_reviewed_at TIMESTAMPTZ,
  refreshed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_claims_snapshot_active ON claims_snapshot(is_active) WHERE is_active = TRUE;
