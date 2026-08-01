# 02 — 技术方案设计

> **版本**：v2.0
> **最后更新**：2026-08-01
> **负责人**：ocean

> **变更说明（v2.0）**：项目从 TypeScript CLI 工具（`npx tsx src/cli.ts run`）升级为 Web 应用，架构为 Next.js 14 + PostgreSQL + PgBoss + Docker Compose，4 进程分离（qiheng / postgres / web / worker）。`src/` 下判定逻辑（rules.ts / ocr.ts / m2_engine.ts / m3_scanner.ts / m4_matcher.ts）零改动，仅 `pipeline.ts` 签名扩展为 options 对象 + onProgress 回调。本文档同步更新架构、技术选型、模块划分、数据流、系统接入、关键决策等章节。v1.x 历史版本（CLI 形态）见 Git 历史。

---

## 1. 架构概览

整体形态从单一 CLI 进程升级为 Docker Compose 编排的 4 进程 Web 应用：`web`（Next.js）负责交互与入队，`worker`（独立 Node 进程）消费队列并执行判定，`postgres` 存业务数据与 PgBoss 队列，`qiheng` 为现有 ERP 容器。判定逻辑 `src/` 原位保留、零改动。

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              浏览器（周晓 / 沈一鸣）                          │
│            http://localhost:3000  +  http://localhost:8080（ERP 门户）        │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │ HTTP（cookie 鉴权）+ SSE
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  web 容器（Next.js 14，端口 3000）                                            │
│  ├─ app/                SSR 页面（7 项侧边栏）+ API Routes（14 个）           │
│  ├─ components/         shadcn/ui                                            │
│  └─ lib/                auth(bcrypt+cookie) / db / erp / pgboss / env        │
│  职责：不跑长任务，只做 ① 入队 ② 查询 ③ SSE 订阅 ④ 直连 ERP 拉 PENDING 摘要   │
└─────────────┬───────────────────────────────────────┬───────────────────────┘
              │ ① PgBoss 入队                          │ ④ GET /v1/expense-claims
              │ ② 查询 jobs/reviews/invoices/...       │   （拉 PENDING 摘要列表）
              │ ③ 500ms 轮询 progress 字段              │
              ▼                                        ▼
┌──────────────────────────────────┐        ┌──────────────────────────────┐
│  postgres 容器（PostgreSQL 16）   │        │  qiheng ERP 容器（已有）       │
│  ├─ PgBoss 队列表（jobs 入队）    │        │  ├─ 门户 localhost:8080       │
│  └─ 业务表（8 张，见 §6.3）       │        │  └─ 开放平台 localhost:8081   │
│     jobs / reviews / dup_inv /   │        │     • expense-claims         │
│     invoice_issues / bank_match /│        │     • approvals              │
│     bank_uploads / claims_snap / │        │     • attachments            │
│     users                        │        │     • travel-std / invoices  │
└──────────────┬───────────────────┘        │     • receivables / employees│
               │ PgBoss 消费                  │     • cities                 │
               ▼                             └──────────────┬───────────────┘
┌─────────────────────────────────────────────────────────────┼──────────────┐
│  worker 容器（独立 Node 进程，端口 3001）                                    │
│  ├─ src/index.ts              PgBoss 消费者 + 调 runPipeline/runEval         │
│  ├─ src/handlers/run.ts       队列任务 → pipeline.runPipeline()              │
│  ├─ src/handlers/eval.ts      队列任务 → eval.ts                              │
│  ├─ src/progress.ts           onProgress → 写 PG jobs.progress 字段           │
│  ├─ src/results.ts            完成后写 reviews/duplicate_invoices/... 结果表  │
│  ├─ src/errors.ts             失败捕获 → 写 jobs.error_*                      │
│  └─ src/health.ts             /health（供 web 健康检查）                       │
│                                                                              │
│  import src/ 下的判定模块作为库（零改动）：                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐     │
│  │  M2 审核引擎  │  │  M3 发票扫描  │  │  M4 银行对账  │  │  Pipeline    │     │
│  │  m2_engine.ts│  │ m3_scanner.ts│  │ m4_matcher.ts│  │ pipeline.ts  │     │
│  │ ┌──────────┐ │  │  /v1/invoices│  │  银行流水CSV │  │  M3→M2→M4→  │     │
│  │ │ rules.ts │ │  │  全量查重+   │  │  +应收匹配   │  │  Submission  │     │
│  │ └──────────┘ │  │  TITLE/TAXNO/│  │              │  │ + onProgress │     │
│  │ ┌──────────┐ │  │  TAX_RATE 扫描│  └──────────────┘  └──────────────┘     │
│  │ │ ocr.ts   │ │  └──────────────┘                                            │
│  │ └──────────┘ │                                                              │
│  │ ┌──────────┐ │       ┌──────────┐                                          │
│  │ │LlmProvider│ │ ←─── │policy.yaml│ ← 制度规则配置（唯一配置源，worker 读文件）│
│  │ │ llm/*.ts │ │       └──────────┘                                          │
│  │ └──────────┘ │                                                              │
│  └──────────────┘                                                              │
└──────────────────────────────┬──────────────────────────────────┬────────────┘
                               │ POST /v1/expense-claims/{id}/review            │
                               │ GET /v1/invoices / approvals / ...            │
                               ▼                                                ▼
                  ┌───────────────────────────┐         ┌─────────────────────┐
                  │  qiheng ERP 开放平台        │         │  Claude / OpenAI API │
                  │  7 scope 最小权限回写        │         │  票面影像 OCR 抽取    │
                  │  claimStatus 保持 PENDING  │         │  LlmProvider 接口    │
                  └───────────────────────────┘         │  ├─ AnthropicClaude  │
                                                        │  │   (tool_use)       │
                                                        │  └─ OpenAI/DeepSeek  │
                                                        │     (function call)  │
                                                        └─────────────────────┘
```

**核心思路**：判定逻辑沿用 v1.x —— 规则引擎处理确定性校验（超标、查重、缺附件），LLM 处理非确定性任务（票面影像 OCR 提取字段）。判定以票面为准——OCR 结果覆盖系统 `invoice` 字段。`policy.yaml` 作为制度规则的唯一配置源，与 API 标准（差旅标准等）共同构成判定依据。`LlmProvider` 接口抽象掉厂商差异，支持 Anthropic（tool_use）和 OpenAI/DeepSeek（function calling）互换。

**v2.0 进程分工**：

| 进程 | 端口 | 职责 | 关键依赖 |
|------|------|------|----------|
| `qiheng` | 8080 / 8081 | 现有 ERP（门户 + 开放平台），数据源与回写目标 | — |
| `postgres` | 5432 | PostgreSQL 16，业务数据 8 张表 + PgBoss 队列表 | PgBoss |
| `web` | 3000 | Next.js 14 App Router，SSR 页面 + API Routes + SSE，单密码鉴权 | Next.js / shadcn/ui |
| `worker` | 3001 | 独立 Node 进程，PgBoss 消费 → `runPipeline()`/`runEval()` → 写 PG 结果表 | `src/` 判定模块 |

`web` 不直接执行长任务，避免 Next.js serverless 函数超时；长任务通过 PgBoss 入队由 `worker` 异步消费，`web` 通过 500ms 轮询 PG 的 `progress` 字段并经 SSE 推回浏览器。`worker` 暴露 `/health` 供 `web` 健康检查。

---

## 2. 技术选型

| 层次 | 技术 | 选型理由 |
|------|------|----------|
| 语言 | TypeScript + Node.js | 与官方 TypeScript SDK 一致，类型安全（`tsc --noEmit` 零错误），更完善的 async/await 支持 |
| ERP 对接 | QihengClient SDK（libs/typescript/） | 官方提供，内置 429 退避、游标分页、错误码解析 |
| LLM 调用 | Anthropic Claude API / OpenAI 兼容 API | 通过 `LlmProvider` 接口抽象，支持 Anthropic tool_use 和 OpenAI function calling 两种协议 |
| LLM 默认模型 | Claude Sonnet 5 (`claude-sonnet-5-20251001`) | 多模态能力支持票据影像直接输入，无需独立 OCR 服务 |
| 规则配置 | YAML（policy.yaml） | 制度文档变动时只改配置不改代码；已验证覆盖 8 份制度文档 |
| 测试 | Vitest | TypeScript 原生测试栈，34 个测试用例全部通过 |
| Web 前端框架 | Next.js 14（App Router） | React SSR + API Routes 同进程，省去独立 BFF；判定逻辑零改动的前提下提供可视化交互 |
| Web UI 组件 | shadcn/ui | 基于 Radix + Tailwind，复制粘贴式组件库，定制自由度高，避免重型 UI 依赖 |
| 数据库 | PostgreSQL 16 | 业务数据 + PgBoss 队列同库共置，事务一致性强；JSONB 字段存 `result_summary` / `params` 灵活适配 |
| 任务队列 | PgBoss | 纯 PostgreSQL 实现，无需引入 Redis；jobs 表与业务进度字段合一是 PG 单表，省一次 JOIN |
| 鉴权 | bcrypt + httpOnly cookie（手写约 30 行） | 仅 2 个固定账号，无角色权限矩阵，不引入 Auth.js 减少依赖 |
| 进度推送 | SSE（Server-Sent Events） | 单向推送，比 WebSocket 轻量；web 端 500ms 轮询 PG `progress` 字段后转发 |
| 部署编排 | Docker Compose（4 服务：qiheng/postgres/web/worker） | 一键 `docker compose up` 起全套环境；web 与 worker 镜像分别由 Dockerfile.web / Dockerfile.worker 构建 |
| 交付形态 | Web 应用（浏览器访问 `http://localhost:3000`） | 周晓/沈一鸣无需打开终端，7 项侧边栏覆盖报销单/全量审核/任务/发票稽核/银行对账/评测/配置；判定结果在 web 内可视化，并回写 ERP |

---

## 3. 模块划分

### 3.1 `src/` 判定逻辑核心（原位保留，零改动）

| 模块 | 职责 | 输入 | 输出 |
|------|------|------|------|
| `config.ts` | 配置加载与校验 | `.env` + 环境变量 | `Config` 对象 |
| `constants.ts` | 默认常量 | — | `DEFAULT_MODEL`, `DEFAULT_PROVIDER`, `AI_PURPOSE` |
| `client.ts` | QihengClient 单例封装 | `Config` | `QihengClient` 实例 + 辅助查询函数 |
| `types/models.ts` | 全部 TypeScript 类型定义 | — | `ReviewResult`, `DuplicateInvoice`, `InvoiceIssue`, `BankMatch`, `Submission`, `RuleContext`, `OCExtraction`, `OcConfidenceResult` 等 |
| `rules.ts` | 10 类违规判定规则（纯函数） | `RuleContext`（单据+审批+标准+OCR 结果+policy+重复集合） | 违规代码或 null |
| `ocr.ts` | 票据影像 LLM 抽取 + 置信度计算 | 影像二进制 + mimeType + LlmProvider | `OCExtraction`（buyerName/buyerTaxNo/totalFen/invoiceCode/invoiceNo/issuedOn/llmConfidence）。三级置信度：HIGH(≥0.85) 直接判定、MEDIUM(≥0.40) 触发 FLAG 人工复核、LOW(<0.40) 放弃票面校验 |
| `llm/provider.ts` | `LlmProvider` 接口定义 | — | 抽象接口：`extractInvoice(imageBytes, mimeType) → OCExtraction` |
| `llm/anthropic.ts` | Anthropic Claude 实现 | API Key | `LlmProvider`（tool_use 协议，含 max_tokens/temperature/system prompt 固化） |
| `llm/openai.ts` | OpenAI/DeepSeek 实现 | API Key + Base URL | `LlmProvider`（function calling 协议，兼容 DeepSeek） |
| `llm/index.ts` | LLM 模块统一导出 | — | `createAnthropicProvider`, `createOpenAiProvider`, 类型导出 |
| `m2_engine.ts` | M2 审核引擎（并发处理） | 报销单 ID 列表 + duplicateSet + LlmProvider + 并发数 | `ReviewResult[]`（result + violations + reasons + confidence + ocrExtractions） |
| `m3_scanner.ts` | M3 发票异常检测 | `/v1/invoices` 全量发票台账 + policy | `DuplicateInvoice[]` + `InvoiceIssue[]` + `duplicateSet` |
| `m4_matcher.ts` | M4 银行对账 | 银行流水 CSV（GBK） + `/v1/receivables` | `BankMatch[]` + `unidentified[]` |
| `pipeline.ts` | 主流程编排（M3 → M2 → M4 → Submission） | `Config` + `options?: PipelineOptions` | `Submission` 对象 |
| `reporter.ts` | submission.json 生成与校验 | `Submission` | JSON 文件 + 校验结果（seed=`qiheng-2026-v1`、300 条无重复 claimId、violation 规范代码、m3 仅 3 种 issue、confidence∈[0,1]） |
| `eval.ts` | 自建评测 | 公开样例标签文件（30 单） | `SubmissionEval`（extractionAccuracy + testSetSize + notes，含 verdict 准确率 + violations 一致率 + 字段抽取成功率） |
| `processed-claims.ts` | 已处理清单管理 | `data/processed-claims.json` | 增量跳过判定（全量跑时仍用） |

> **`pipeline.ts` 签名改造**：从 `runPipeline(config, skipM4, bankPath?, force)` 改为 `runPipeline(config, options?: PipelineOptions)`，`PipelineOptions = { skipM4?, bankPath?, force?, claimIds?, onProgress? }`。`onProgress` 回调签名：`(p: { phase: "INIT"|"M3"|"M2"|"M4"|"DONE", current, total, detail? }) => void`。判定循环结构不动，只在现有循环里加 `onProgress` 回调。
>
> **`cli.ts` 已下线**：CLI 入口被 `web` + `worker` 取代，文件不再维护；如需命令行触发仍可临时 `npx tsx src/cli.ts run`，但生产路径走 web 入队 → worker 消费。

### 3.2 `web/` Next.js 应用（端口 3000）

| 模块 | 职责 | 输入 | 输出 |
|------|------|------|------|
| `web/app/` | App Router 页面 + API Routes | 浏览器请求 | SSR HTML + JSON |
| `web/app/(auth)/login` + `change-password` | 登录 + 首次强制改密 | 表单 | cookie + 重定向 |
| `web/app/(dashboard)/` 路由组 | 7 项侧边栏页面：`/`（报销单）/ `/bulk-review` / `/jobs` / `/jobs/[id]` / `/invoices` / `/bank` / `/eval` / `/settings` | 用户操作 | 列表 + 详情 + 进度条 |
| `web/app/api/` | 14 个 API Routes（见 §6.3） | HTTP 请求 | JSON / SSE 流 |
| `web/components/` | shadcn/ui 组件 + 业务组件 | — | 复用 UI 块 |
| `web/lib/auth.ts` | bcrypt 校验 + cookie 签发/校验（约 30 行） | username/password | httpOnly cookie（7 天） |
| `web/lib/db.ts` | PG 连接池 + 查询封装 | env `DATABASE_URL` | `pg.Pool` |
| `web/lib/erp.ts` | 直连 ERP 拉 PENDING 摘要 | API Key | 报销单列表（仅展示用） |
| `web/lib/pgboss.ts` | PgBoss 入队封装 | job type + params | jobId |
| `web/lib/env.ts` | 环境变量校验 | `process.env` | 类型化配置 |
| `web/middleware.ts` | 三层拦截：未登录→`/login`，需改密→`/change-password`，Key 为空→`/settings` | 请求 | 重定向或放行 |

### 3.3 `worker/` 独立 worker 进程（端口 3001）

| 模块 | 职责 | 输入 | 输出 |
|------|------|------|------|
| `worker/src/index.ts` | PgBoss 消费者主入口 | PgBoss 队列订阅 | 派发到 handlers |
| `worker/src/handlers/run.ts` | `run` 类型任务 → `pipeline.runPipeline(config, options)` | job params（skipM4/force/claimIds/bankPath） | 写 PG 结果表 + 回写 ERP |
| `worker/src/handlers/eval.ts` | `eval` 类型任务 → `eval.ts` | job params | 写评测结果到 PG |
| `worker/src/progress.ts` | onProgress 回调 → 写 PG `jobs.progress` / `progress_detail` | `{ phase, current, total, detail? }` | UPDATE jobs |
| `worker/src/results.ts` | 任务完成 → 写 `reviews` / `duplicate_invoices` / `invoice_issues` / `bank_matches` | `Submission` | 批量 INSERT |
| `worker/src/errors.ts` | 任务失败捕获 → 写 `jobs.error_*` | Error | UPDATE jobs |
| `worker/src/health.ts` | `/health` 端点（供 web 健康检查） | HTTP GET | `{ status, uptime, pgboss }` |

### 3.4 `db/` 数据库 schema + seed

| 文件 | 职责 |
|------|------|
| `db/schema.sql` | 8 张业务表 DDL（users / jobs / reviews / duplicate_invoices / invoice_issues / bank_matches / bank_uploads / claims_snapshot） |
| `db/seed.sql` | 2 个固定账号初始数据（周晓 / 沈一鸣，bcrypt 哈希，`must_change_password=TRUE`） |

---

## 4. 数据流设计

### 4.1 Web 触发前置（浏览器 → web → PgBoss → worker）

v2.0 起，所有 M2/M3/M4 判定不再由 CLI 直接发起，而是经 web 入队、worker 异步消费。该前置链路独立于具体判定模块，对判定逻辑透明。

```
浏览器（周晓/沈一鸣）
  │
  ├─ 在 /bulk-review 或 /jobs 触发"全量审核"或"单据审核"
  │   （选项：skipM4 / force / claimIds / bankPath）
  ▼
web 容器（Next.js API Route）
  │
  ├─ POST /api/jobs（鉴权 cookie 校验通过）
  │     ├─ 参数校验 → INSERT jobs (type='run', status='queued', params={...}, progress=0)
  │     ├─ pgboss.publish('run', { jobId, ...params })
  │     └─ 返回 { jobId } 给浏览器
  ▼
浏览器跳转 /jobs/[id]
  │
  └─ EventSource 订阅 /api/jobs/[id]/events（SSE）
        │
        ▼
web 容器（SSE 端点）
  │
  └─ 每 500ms 轮询 SELECT progress, progress_detail, status FROM jobs WHERE id=$1
        │
        └─ 有变更 → push 到 SSE 流 → 浏览器更新进度条
                              ▲
                              │
       ┌──────────────────────┘
       │
       │（同时）
       ▼
worker 容器（PgBoss 消费者）
  │
  ├─ pgboss.work('run', handler)
  ├─ UPDATE jobs SET status='running', started_at=now()
  ├─ 调 pipeline.runPipeline(config, {
  │     skipM4, bankPath, force, claimIds,
  │     onProgress: (p) => worker/src/progress.ts
  │       → UPDATE jobs SET progress=$pct, progress_detail=$p
  │   })
  ├─ 拿到 Submission → worker/src/results.ts
  │     → INSERT reviews / duplicate_invoices / invoice_issues / bank_matches
  │     → UPDATE jobs SET status='completed', result_summary=$json, completed_at=now()
  └─ 失败 → worker/src/errors.ts
        → UPDATE jobs SET status='failed', error_message, error_stack
```

**关键不变量**：
- `web` 不调 `runPipeline()`，避免长任务阻塞 SSR/API 进程
- `onProgress` 回调由 worker 写 PG，web 通过轮询读取，二者解耦
- SSE 是单向推送，浏览器只读不写
- 整个判定循环（M3→M2→M4）在 worker 进程内一次性完成，与 v1.x CLI 的同步执行行为等价

### 4.2 M2 审核 — 单条报销单的完整判定链路（worker 进程内执行）

> 以下流程在 worker 进程内由 `pipeline.ts` 调用 `m2_engine.ts` 执行，与 v1.x CLI 行为一致；外部触发方式由 CLI 命令改为 web 入队（见 §4.1）。

```
claim_id (如 BX-005767)
  │
  ├─▶ GET /v1/expense-claims/{id}        → claim detail (lines[], trip, jobLevel, **submittedAt** 用于特批时序判定)
  ├─▶ GET /v1/approvals?refId={id}       → approvals[] (查 SPECIAL_APPROVE)
  │     └─ 判定逻辑：
  │          ├─ 有 SPECIAL_APPROVE 且 actedAt < submittedAt → 事前特批 → 第十条豁免
  │          └─ 有 SPECIAL_APPROVE 但 actedAt ≥ submittedAt → 事后补办 → 第十一条原则上不受理 → FLAG
  ├─▶ GET /v1/travel-standards           → 差旅标准（4 职级 × 3 档城市）
  │
  ├─▶ 对每条 lines[k]:
  │     ├─ attachment.migrated == true?
  │     │   ├─ YES → GET /v1/attachments/{id}/content → 影像二进制
  │     │   │        → LlmProvider.extractInvoice(image, mimeType) → OCExtraction
  │     │   │        → computeOcrConfidence() → HIGH / MEDIUM / LOW
  │     │   │        → MEDIUM 时降级为 FLAG 人工复核
  │     │   │        → LOW 时放弃票面校验，reasons 注明
  │     │   └─ NO  → 跳过票面相关判定 (TITLE/TAXNO/AMOUNT)，
  │     │            reasons 注明「票面影像不可获取」
  │     └─ invoice.invoiceCode + invoiceNo → duplicateSet 查重
  │
  ├─▶ RuleContext(claim, approvals, travel_standards, city_tiers, ocr_results, policy, duplicateSet)
  │     │
  │     ├─ checkHotelOverStandard()        → OVER_STANDARD_HOTEL / null
  │     ├─ checkMealOverStandard()         → OVER_STANDARD_MEAL / null
  │     ├─ checkCityTransportOverStandard()→ OVER_STANDARD_CITY_TRANSPORT / null
  │     ├─ checkTransportClassOverStandard()→ OVER_STANDARD_TRANSPORT_CLASS / null
  │     ├─ checkInvoiceTitleMismatch()     → INVOICE_TITLE_MISMATCH / null
  │     │     （实名制交通票据比对人名，公司抬头发票比对全称）
  │     ├─ checkInvoiceTaxnoMismatch()     → INVOICE_TAXNO_MISMATCH / null
  │     │     （实名制交通票据跳过税号比对）
  │     ├─ checkDuplicateInvoice()         → DUPLICATE_INVOICE / null
  │     ├─ checkOvertimeTaxiApproval()     → MISSING_APPROVAL_OVERTIME_TAXI / null
  │     ├─ checkMissingAttachment()        → MISSING_ATTACHMENT / null
  │     └─ checkAmountMismatch()           → AMOUNT_MISMATCH / null
  │           （OCR totalFen vs 系统 amountFen，差异 > policy.amount.threshold_fen）
  │
  ├─▶ 陷阱单防护（双层）：
  │     ├─ violations 非空 + 有 SPECIAL_APPROVE 且 actedAt < submittedAt
  │     │   → 确认为事前特批 → 清空 violations, result=APPROVE, reasons 注明特批依据（第十条）
  │     └─ violations 非空 + 有 SPECIAL_APPROVE 但 actedAt ≥ submittedAt
  │         → 事后补办 → 保留违规标记, result=FLAG, reasons 注明"特批为事后补办，第十一条原则上不受理，提请人工确认"
  │
  └─▶ ReviewResult(claim_id, result, violations, reasons, confidence, ocrExtractions)
        │
        └─▶ POST /v1/expense-claims/{id}/review  → 回写 ERP（不改变 claimStatus）
```

### 4.3 M3 发票稽核（worker 进程内执行）

> 由 `pipeline.ts` 调 `m3_scanner.ts` 完成，先于 M2 执行，产出 `duplicateSet` 供 M2 使用。

```
GET /v1/invoices (分页迭代全量发票台账，需 invoice:read scope)
  │
  ├─▶ 按 (invoiceCode, invoiceNo) 分组
  │     └─ 同一组合出现 ≥ 2 次 → DuplicateInvoice → 构建 duplicateSet 供 M2 使用
  │
  └─▶ 逐张检查（以系统记录为准——无影像可查）
        ├─ buyer.name ≠ 公司全称  → InvoiceIssue(issue=TITLE_WRONG)
        ├─ buyer.taxNo ≠ 公司税号 → InvoiceIssue(issue=TAXNO_WRONG)
        └─ taxRate 与供应商类别/费用类型不匹配 → InvoiceIssue(issue=TAX_RATE_WRONG)
```

### 4.4 M4 银行对账（worker 进程内执行）

> 由 `pipeline.ts` 调 `m4_matcher.ts` 完成，依赖 `bankPath` 参数（默认读 `data/uploads/` 下当前选中流水文件，见 `bank_uploads.is_current`）。

```
bank/*.csv (GBK 编码)
  │
  ├─▶ 解析每笔流水：跳过元信息行 1-4，解析表头行 5，数据行 6+
  │     └─ 引号感知 CSV 解析（处理含逗号的金额字段）
  │
  └─▶ 逐笔尝试匹配 GET /v1/receivables
        │
        ├─ 金额精确匹配?
        │   ├─ 无候选 → unidentified
        │   ├─ 多候选 → unidentified (歧义，宁可漏匹不可错配)
        │   └─ 唯一候选 →
        │       ├─ 客户名模糊匹配（剥离公司后缀）✓ → matches
        │       └─ 无其他维度确认 → unidentified
```

---

## 5. 数据来源

| 数据来源 | 类型 | 用途 | 访问方式 | scope |
|----------|------|------|----------|-------|
| `/v1/expense-claims` | ERP API | 300 单 PENDING 报销明细（lines/trip/jobLevel/submittedAt） | QihengClient，游标分页 | `expense:read` |
| `/v1/expense-claims/{id}/review` | ERP API | 审核意见回写（result/violations/reasons） | POST，不改 claimStatus | `expense:review` |
| `/v1/approvals` | ERP API | 特批记录（SPECIAL_APPROVE + actedAt 时序判定） | QihengClient | `approval:read` |
| `/v1/attachments/{id}/content` | ERP API | 票据影像二进制（base64 传 LLM） | QihengClient | `attachment:read` |
| `/v1/invoices` | ERP API | 23,509 张发票全量台账（M3 查重 + 票面扫描） | QihengClient，游标分页 | `invoice:read` |
| `/v1/travel-standards` | ERP API | 差旅标准（4 职级 × 3 档城市） | QihengClient | `master-data:read` |
| `/v1/receivables` | ERP API | 应收账款（M4 银行对账匹配） | QihengClient | `receivable:read` |
| `policy.yaml` | 本地配置 | 公司全称/税号/税率/行为规则（v3.2 第十三条等） | `loadPolicy()` | — |
| `bank/*.csv` | 本地文件（GBK） | 银行流水（M4 对账输入） | 引号感知 CSV 解析 | — |
| LLM API | 外部服务 | 票面影像 OCR 抽取（6 字段） | `LlmProvider` 接口 | — |
| `tests/fixtures/public-sample-labels.json` | 本地文件 | 30 单公开样例标注（自建评测） | `loadPublicLabels()` | — |

---

## 6. 系统接入

### 6.1 ERP 开放平台接入

| 项 | 说明 |
|----|------|
| 部署形态 | Docker 容器 `qiheng`，门户 `localhost:8080` + 开放平台 `localhost:8081` |
| 认证 | `X-Api-Key` 请求头，在 ERP 门户「开发者中心」创建 |
| 权限 | 7 个 scope：`expense:read` `expense:review` `approval:read` `attachment:read` `invoice:read` `master-data:read` `receivable:read` |
| SDK | 官方 `QihengClient`（libs/typescript/），内置 429 指数退避、游标分页、错误码解析 |
| 限制 | 数据库端口不对外开放（硬约束第 1 条），全部走 API |

### 6.2 LLM 接入

| 项 | 说明 |
|----|------|
| 抽象层 | `LlmProvider` 接口（`llm/provider.ts`），OCR 模块只依赖接口不感知厂商 |
| 实现 A | `AnthropicClaudeProvider` — tool_use 协议，默认模型 `claude-sonnet-5-20251001` |
| 实现 B | `OpenAiProvider` — function calling 协议，兼容 DeepSeek（baseURL 可配） |
| 切换 | `LLM_PROVIDER` 环境变量，工厂函数 `createProvider(config)` 选择实现 |
| 出域声明 | 票据影像（base64）+ 结构化字段发至 LLM，不含员工姓名/银行账户（硬约束第 3 条） |

### 6.3 Web 应用接入（用户操作入口）

```
git clone → cp .env.example .env → 填 ERP/LLM Key → docker compose up -d
→ 浏览器打开 http://localhost:3000 → 登录（首次强制改密）→ /settings 配置 Key → 使用
```

**首次启动流程**：

1. `docker compose up -d` 启动 4 个服务（qiheng / postgres / web / worker）
2. postgres 容器初始化时自动执行 `db/schema.sql` + `db/seed.sql`，建表 + 写入 2 个固定账号（密码占位，`must_change_password=TRUE`）
3. 浏览器访问 `http://localhost:3000` → 自动重定向到 `/login`
4. 用初始账号登录 → 因 `must_change_password=TRUE` 重定向到 `/change-password`
5. 改密后跳 `/settings` → 配置 LLM Provider / API Key / ERP API Key（写入 `users` 表或 `web/lib/env.ts` 管理的加密字段）
6. 进入 `/`（报销单列表），开始使用

**侧边栏 7 项**：

| 路由 | 名称 | 主要功能 |
|------|------|----------|
| `/` | 报销单 | 报销单列表（框内滚动、无勾选、仅显示）+ 筛选/搜索 + 最近任务 |
| `/bulk-review` | 全量审核 | 触发全量审核（skipM4 / force 选项）+ 审核历史 |
| `/jobs` | 任务 | 任务列表 |
| `/jobs/[id]` | 任务详情 | SSE 进度条 + M2/M3/M4 结果 + 错误展示 |
| `/invoices` | 发票稽核 | M3 结果（重复组 + 票面问题） |
| `/bank` | 银行对账 | M4 结果 + 流水文件管理（上传/切换/删除） |
| `/eval` | 评测 | 自建评测运行 + 历史 |
| `/settings` | 配置 | LLM/ERP Key 管理 + 改密入口 |

另：`/login` + `/change-password`（鉴权页面，不计入侧边栏）

**API Routes（14 个）**：

| 方法 | 路径 | 用途 |
|------|------|------|
| POST | `/api/login` | 登录（bcrypt 校验 + 签发 cookie） |
| POST | `/api/logout` | 登出（清 cookie） |
| POST | `/api/change-password` | 改密（首次强制 + 主动改密） |
| GET | `/api/health` | 健康检查（db + worker + erp 三态，见 §6.6） |
| GET + POST | `/api/claims` | 报销单列表 + 刷新（直连 ERP 拉 PENDING 摘要） |
| GET + POST | `/api/jobs` | 任务列表 + 创建任务（入队 PgBoss） |
| GET | `/api/jobs/[id]` | 任务详情 |
| GET | `/api/jobs/[id]/events` | SSE 进度推送（见 §6.5） |
| GET | `/api/invoices` | M3 发票稽核结果 |
| GET | `/api/bank` | M4 银行对账结果 |
| GET + POST | `/api/bank/uploads` | 流水文件列表 + 上传 |
| POST | `/api/bank/uploads/[id]/select` | 切换当前流水文件（`is_current` 全局唯一 true） |
| DELETE | `/api/bank/uploads/[id]` | 删除流水文件 |
| POST | `/api/eval` | 触发自建评测（入队 PgBoss，type='eval'） |
| GET + POST | `/api/settings` | 读取 + 更新配置（LLM/ERP Key） |

**数据模型（8 张表）**：

| # | 表 | 用途 |
|---|----|------|
| 1 | `users` | 2 个固定账号（username / password_hash / display_name / must_change_password） |
| 2 | `jobs` | PgBoss 队列 + 业务进度合一（type / status / params / progress / progress_detail / result_summary / error_*） |
| 3 | `reviews` | M2 每单审核结果（job_id / claim_id / result / violations / reasons / confidence / ocr_extractions） |
| 4 | `duplicate_invoices` | M3 重复发票 |
| 5 | `invoice_issues` | M3 票面问题 |
| 6 | `bank_matches` | M4 匹配 |
| 7 | `bank_uploads` | 银行流水文件管理（`is_current` 全局唯一 true） |
| 8 | `claims_snapshot` | 报销单快照（is_active / last_job_id / last_reviewed_at） |

### 6.4 鉴权设计

| 项 | 说明 |
|----|------|
| 账号 | 2 个固定账号：周晓（`zhouxiao`）/ 沈一鸣（`shenYiming`），无角色无权限矩阵 |
| 密码存储 | bcrypt 哈希（`users.password_hash`），初始密码占位 + `must_change_password=TRUE` |
| 会话 | httpOnly cookie（7 天过期），手写约 30 行（不引入 Auth.js） |
| 首次登录 | 强制改密：`must_change_password=TRUE` 时拦截到 `/change-password`，改密成功后置 FALSE |
| middleware 三层拦截 | ① 未登录 → `/login`；② `must_change_password=TRUE` → `/change-password`；③ LLM/ERP Key 为空 → `/settings` |
| 登出 | `POST /api/logout` 清 cookie |
| 改密 | `POST /api/change-password` 校验旧密码 + 写新哈希 + 清 `must_change_password` |

设计上极简化：仅 2 个固定账号无需注册/角色/权限矩阵，避免引入 Auth.js 等重型鉴权库；硬约束第 2 条（AI 不放行）由"claimStatus 始终 PENDING"保障，与 web 鉴权无关。

### 6.5 SSE 进度推送

| 项 | 说明 |
|----|------|
| 协议 | Server-Sent Events（单向推送，浏览器 `EventSource` 订阅） |
| 端点 | `GET /api/jobs/[id]/events` |
| 推送频率 | web 端每 500ms 轮询 `SELECT progress, progress_detail, status FROM jobs WHERE id=$1`，有变更才 push |
| payload | `{ phase, current, total, detail?, progress, status }` |
| 进度来源 | worker 调 `pipeline.runPipeline(config, { onProgress })`，`onProgress` 回调 → `worker/src/progress.ts` → `UPDATE jobs SET progress, progress_detail` |
| 关闭条件 | `status` 变为 `completed` / `failed` 后推送终帧并关闭流 |

**为何选 SSE 而非 WebSocket**：进度推送是单向的（server → browser），无需双向通信；SSE 浏览器原生支持、自动重连，比 WebSocket 轻量。worker 与 web 通过 PG 解耦，web 只读不写 progress 字段。

### 6.6 健康检查

`GET /api/health` 返回三态聚合：

| 子项 | 检查方式 | 状态 |
|------|----------|------|
| db | `SELECT 1` 探活 PG 连接池 | `ok` / `down` |
| worker | HTTP GET `http://worker:3001/health`（Docker 内网） | `ok` / `down` |
| erp | HTTP GET `http://qiheng:8081/v1/health`（或低开销 endpoint） | `ok` / `down` |

返回示例：

```json
{
  "status": "ok",
  "checks": { "db": "ok", "worker": "ok", "erp": "ok" },
  "timestamp": "2026-08-01T08:00:00Z"
}
```

任一子项 `down` 则整体 `status: "degraded"`，前端在 `/` 页面顶部展示告警条。worker 容器自身暴露 `/health` 端点（`worker/src/health.ts`），返回 `{ status, uptime, pgboss }` 供 web 拉取。

---

## 7. 规则判定优先级

基于 D1 制度梳理和全量数据扫描，判定逻辑的优先级如下：

```
票面 OCR 结果（硬约束第 6 条）
  > API 差旅标准（/v1/travel-standards，实时获取）
  > YAML 行为规则（v3.2 第十三条等，API 不返回）
  > 系统 invoice 字段（员工手敲，不可信）
  > v2.1（已废止，仅作历史对比参考）
```

| 层级 | 数据来源 | 适用规则 |
|------|----------|----------|
| L0 票面 | OCR 提取（LlmProvider） | 抬头、税号、金额比对（M2 核心）。三级置信度：HIGH 直接判定、MEDIUM 触发 FLAG、LOW 放弃票面校验 |
| L1 API | `/v1/travel-standards` + `/v1/approvals` | 差旅超标判定 + 特批检查 |
| L2 YAML | `policy.yaml`（公司信息、税率、行为规则） | 加班打车审批、招待费信息完整性、税率校验 |
| L3 系统字段 | `invoice.buyer` / `invoice.totalFen` | M3 发票稽核（无影像场景） |

---

## 8. 关键设计决策

### 8.1 为什么用规则引擎 + LLM 组合而非纯 LLM

| 方案 | 优点 | 缺点 |
|------|------|------|
| 纯 LLM 判定 | 灵活、能理解模糊规则 | 300 单 × N 张影像 → token 成本高、结果不可复现、违背"自建评测"约束 |
| 纯规则引擎 | 确定性强、零 token 成本、可复现 | 票面 OCR 提取仍需 AI |
| **规则引擎 + LLM 组合（采用）** | 规则做确定性校核，LLM 只做 OCR 抽取 | — |

**结论**：LLM 只做票面字段提取（图片→JSON），不做判定（JSON→违规代码）。判定的责任在规则引擎，确保自建评测可复现。

### 8.2 为什么 TypeScript CLI 而非 Python / Web UI

| 方案 | 优点 | 缺点 |
|------|------|------|
| Python CLI（初版设计） | 与官方 Python SDK demo 一致 | Node.js 生态更完善的 async/await、类型系统，且官方已提供 TypeScript SDK |
| Web UI (Streamlit/Gradio) | 可视化操作 | 需要周晓打开浏览器、依赖服务不挂、部署复杂度高 |
| **TypeScript CLI（采用）** | 零 UI 依赖、`tsc --noEmit` 零类型错误、与官方 TS SDK 同语言、`npx tsx src/cli.ts run` 一键执行 | 周晓需要打开终端 |

**结论**：TypeScript 提供编译期类型安全保障，34 个测试用例全部通过。审核结果在 ERP 复核界面查看（周晓已有的工作界面），CLI 只负责"跑结果 + 写回 ERP"。不需要周晓学习新界面。

### 8.3 LlmProvider 抽象层

不绑定单一模型厂商是最初就定下的原则。实现为 `LlmProvider` 接口 + 两个实现：

```
LlmProvider (interface)
  ├─ AnthropicClaudeProvider  — tool_use 协议，含 max_tokens/temperature/system prompt 固化
  └─ OpenAiProvider           — function calling 协议，兼容 DeepSeek（baseURL 可配）
```

工厂函数 `createProvider(config)` 根据 `LLM_PROVIDER` 环境变量选择实现。OCR 模块（`ocr.ts`）只依赖 `LlmProvider` 接口，不感知具体厂商。`pipeline.ts` 在启动时通过 Config 决定用哪个 provider，并写入 `submission.json` 的 `aiModels` 字段和数据出域声明。

### 8.4 票面优先的实现方式

硬约束第 6 条要求"判定一律以票面为准"。实现为规则引擎内的 resolve 机制：

1. **规则引擎内置 resolve**：`resolveBuyerName()` / `resolveBuyerTaxNo()` 优先取 OCR 结果，无 OCR 才 fallback 到系统 `invoice` 字段
2. **OCR 置信度分级**：HIGH(≥0.85) 直接采用、MEDIUM(≥0.40) 触发 FLAG 人工复核、LOW(<0.40) 放弃票面校验（全 null 强制 LOW）

规则引擎保持纯函数（输入→输出），票面优先逻辑通过 resolve 函数集中管理，测试时可以独立验证。

### 8.5 陷阱单处理的位置

`SPECIAL_APPROVE` 检查在两个层级生效：
- **规则层级**：各超标规则内部检查 → 触发前先看有没有事前特批
- **引擎层级**：`_build_result()` 中最终检查 → 有违规但全被特批覆盖 → 整体降为 APPROVE

两层防护确保"单据本身看不出全部信息"的场景不被漏掉。事后补办的特批保留违规标记但降为 FLAG 而非 REJECT——AI 按规则判断，裁量权留给沈一鸣在人工复核时行使。

### 8.6 M2/M3 证据口径分离

| 模块 | 证据来源 | 原因 |
|------|----------|------|
| M2 审核 | 票面影像（OCR） | 硬约束第 6 条：判定以票面为准 |
| M3 发票扫描 | 系统 `invoice` 字段 | 发票台账无影像可查，只能基于系统记录 |

两模块独立实现，不共享判定逻辑。M3 先于 M2 执行，产出 `duplicateSet` 供 M2 重复报销检测使用。

### 8.7 CLI → Web 应用升级

v1.x 的 CLI 形态（`npx tsx src/cli.ts run`）在功能上完整，但操作体验受限：周晓需要打开终端、记命令、看终端日志判断进度。v2.0 升级为 Web 应用，但**判定逻辑零改动**——`src/` 下的 rules.ts / ocr.ts / m2_engine.ts / m3_scanner.ts / m4_matcher.ts 原位保留。

| 维度 | v1.x CLI | v2.0 Web 应用 |
|------|----------|---------------|
| 操作入口 | 终端命令 | 浏览器 `http://localhost:3000` |
| 进度可见性 | 终端日志（顺序输出） | SSE 实时进度条 + 阶段标注 |
| 结果展示 | ERP 复核界面 + 本地 JSON | web 内可视化（M2/M3/M4 分页） + ERP 回写 |
| 多用户 | 单人单终端 | 2 个固定账号并发访问 |
| 任务历史 | 无（每次重新跑） | PG `jobs` 表持久化，可回溯 |
| 判定逻辑 | `src/` 判定模块 | **同一份 `src/` 判定模块（零改动）** |
| 触发方式 | 同步执行 | 异步入队（PgBoss） + worker 消费 |

**升级策略**：判定逻辑作为库被 worker 进程 import，CLI 入口 `cli.ts` 下线（文件保留但不维护）。唯一对 `src/` 的改动是 `pipeline.ts` 签名扩展为 options 对象 + `onProgress` 回调，判定循环结构不动，只在现有循环里加回调。这一改动也向后兼容——CLI 调用 `runPipeline(config)` 不传 options 仍可工作。

### 8.8 三进程分离（web / worker / postgres）

v2.0 拆分为 web / worker / postgres 三个独立进程（外加已有的 qiheng ERP 容器），由 Docker Compose 编排。

| 方案 | 优点 | 缺点 |
|------|------|------|
| 单 Next.js 进程跑全部 | 部署简单 | 长任务（300 单 × N 张影像）会阻塞 SSR/API；Next.js serverless 函数有超时；进度推送难做 |
| Next.js + 外部队列（Redis + BullMQ） | 解耦清晰 | 引入 Redis 多一个组件，运维负担 |
| **Next.js + PgBoss + 独立 worker（采用）** | 队列与业务数据同库（PG），无新依赖；web 与 worker 独立扩展；进度通过 PG 解耦 | worker 进程需独立 Dockerfile 与健康检查 |

**关键设计点**：

1. **web 不跑长任务**：所有 `runPipeline()` 调用都在 worker 进程内，web 只入队 + 查询 + SSE 转发，避免 Next.js 函数超时
2. **PgBoss 选型**：纯 PostgreSQL 实现，复用现有 PG 实例，无需引入 Redis；`jobs` 表同时承担队列元数据与业务进度字段（progress / progress_detail / result_summary / error_*），省一次 JOIN
3. **进度解耦**：worker 写 PG `progress` 字段，web 500ms 轮询读取并 SSE 推送，两个进程通过 PG 解耦，无直接 RPC
4. **worker 健康检查**：worker 暴露 `/health` 端点供 web 探活（见 §6.6），web 自身 `/api/health` 聚合三态（db / worker / erp）

---

## 9. 人工介入点

> 硬约束第 2 条：AI 只出审核意见，最终放行必须由人操作。以下场景需人工确认。

| # | 介入场景 | 触发条件 | AI 行为 | 人工动作 |
|---|----------|----------|---------|----------|
| 1 | OCR 置信度存疑 | 综合置信度 0.40-0.84（MEDIUM） | 降级为 FLAG，reasons 注明 | 周晓/沈一鸣人工核对票面 |
| 2 | 事后补办特批 | SPECIAL_APPROVE 但 actedAt ≥ submittedAt | 保留违规标记，降级为 FLAG（非 REJECT） | 沈一鸣裁量是否受理（第十一条） |
| 3 | 票面影像不可获取 | attachment.migrated=false | 降级仅规则判定，confidence=LOW | 人工补查影像或线下核实 |
| 4 | REJECT 单据最终复核 | AI 判定 REJECT 并回写 review | POST /review 200，**不改 claimStatus** | 沈一鸣在 ERP 复核队列做最终放行/退回 |
| 5 | 全部单据最终决策 | 所有 APPROVE/REJECT/FLAG | 审核意见回写 ERP，claimStatus 保持 PENDING | 沈一鸣逐单确认后人工改状态 |

**设计原则**：AI 不持有单据状态的修改权。无论判定结果如何，`claimStatus` 始终保持 PENDING，由沈一鸣在 ERP 复核界面人工操作最终状态变更。

---

## 10. 主要风险

| # | 风险 | 影响 | 应对措施 | 状态 |
|---|------|------|----------|------|
| 1 | OCR 字符级误识别（税号少 X、公司名"衡"→"衢"） | 6 单 violations 不一致中 4 单源于此，多判 | 三级置信度分级（HIGH/MEDIUM/LOW），MEDIUM 降级 FLAG；下一步换更强视觉模型 | 🟡 已知不修 |
| 2 | 30 单公开样例 ≠ 隐藏 270 单分布 | 过拟合导致正式评分表现差 | 公开样例仅做方向验证不调参；扩充自有测试集覆盖边界 | 🟢 已应对 |
| 3 | 票面影像质量参差不齐（扫描件/手机翻拍） | OCR 抽取准确率下降 | 多模态 LLM 抽取 + 置信度门控，畸变影像降级 FLAG | 🟢 已应对 |
| 4 | 陷阱单在单据层面不可见 | 判错直接扣分 | 判定违规前必查 `/v1/approvals`，规则层 + 引擎层双重检查 | 🟢 已应对 |
| 5 | M4 错配比漏匹更糟 | 把 A 客户的钱记到 B 头上 | 匹配置信度低于阈值时放入 `unidentified[]`，宁可漏匹 | 🟢 已应对 |
| 6 | 部分历史票据 migrated=false | 无影像可查的单据无法完成票面比对 | 降级仅规则判定，confidence=LOW，reasons 注明 | 🟢 已处理 |

---

## 11. Skill 使用说明

本项目将规则引擎中独立性最高的「发票抬头/税号合规校验」逻辑封装为可独立运行的 Skill。

### Skill 文件

`src/skills/invoice-title-taxno-verifier.mjs`

### 能力

对齐 `src/rules.ts` 的 Rule 5（checkInvoiceTitleMismatch）与 Rule 6（checkInvoiceTaxnoMismatch）：

- **实名制交通票据**（高铁/火车/飞机/动车）：票面为个人姓名，比对待核对出差人姓名，跳过税号比对
- **公司抬头发票**（住宿/办公/通讯/培训/招待/伙食/长途交通/其他）：抬头比对公司全称，税号比对公司税号

### 调用方式

```bash
# CLI 调用
node src/skills/invoice-title-taxno-verifier.mjs \
  <buyerName> <buyerTaxNo> <expenseType> <description> <companyName> <companyTaxNo> [travelerName]

# 示例（抬头不符）
node src/skills/invoice-title-taxno-verifier.mjs \
  "启衡精密制造公司" "91320594MA1TXXXX7Q" "HOTEL" "住宿费" "启衡精密制造有限公司" "91320594MA1TXXXX7Q"
# → { valid: false, issues: ["INVOICE_TITLE_MISMATCH: ..."] }
```

也支持作为模块导入：`import { verifyInvoiceTitleAndTaxNo } from "./invoice-title-taxno-verifier.mjs"`，返回 `{ valid, issues, details }`。

### 与主系统的关系

Skill 逻辑与 `rules.ts` 内联规则保持一致（`COMPANY_TITLE_TYPES` 集合同源），可独立验证单张发票合规性，便于财务部对存疑发票单独复核。

---

## 12. 关键决策记录

| 决策 | 背景 | 结论 | 日期 |
|------|------|------|------|
| 语言切换：Python → TypeScript | 官方同时提供 TS SDK，Node.js async/await + 类型系统更适合并发审核场景 | TypeScript + Node.js，`tsc --noEmit` 零类型错误 | 2026-07-28 |
| LLM 仅做票面 OCR 不做判定 | 纯 LLM 判定不可复现，token 成本高 | LLM 图片→JSON，规则引擎 JSON→违规代码 | 2026-07-28 |
| CLI 而非 Web UI | 周晓的操作界面是 ERP，不需要另一个 UI | Commander.js CLI，审核结果在 ERP 中查看 | 2026-07-28 |
| LlmProvider 抽象层 | 不应绑定单一模型厂商，需支持 Anthropic 和 OpenAI/DeepSeek 互换 | `LlmProvider` 接口 + `AnthropicClaudeProvider` + `OpenAiProvider`，通过 `LLM_PROVIDER` 环境变量切换 | 2026-07-29 |
| OCR 置信度三级体系 | 单一阈值（<0.7 降级 FLAG）太粗糙，无法区分"可信"和"存疑" | HIGH(≥0.85) 直接判定、MEDIUM(≥0.40) FLAG 人工复核、LOW(<0.40) 放弃票面校验；综合分 = 字段完整度×0.4 + LLM自评×0.6 | 2026-07-29 |
| 规则阈值 YAML 化 | 制度文档变动时不应改代码 | `policy.yaml` 存放公司信息、税号、税率等 | 2026-07-28 |
| 陷阱单双层防护 | SPECIAL_APPROVE 可能覆盖单个违规而非全部 | 规则层 + 引擎层双重检查；事前特批 → APPROVE，事后补办 → FLAG | 2026-07-28 |
| M2/M3 证据口径分离 | M2 有影像以票面为准，M3 无影像以系统为准 | 两模块独立实现，不共享判定逻辑 | 2026-07-28 |
| 用官方 SDK 不直连 API | 官方 SDK 内置 429 退避、游标分页、错误解析 | 全部数据访问通过 `QihengClient` | 2026-07-28 |
| 实名制交通票据特殊处理 | R5/R6：高铁/火车/飞机/动车票面是个人姓名+身份证号 | 公司抬头校验只针对住宿/办公/通讯等类型；实名制票据比对人名而非公司名，税号比对跳过 | 2026-07-29 |
| invoice:read scope 追加 | M3 为必做模块（20 分），需全量发票台账 | 最终使用 7 个 scope，每个都有明确的业务理由 | 2026-07-28 |
| receivable:read scope 追加 | M4 银行对账需要访问 `/v1/receivables` | 需求文档 scope 从 6 个扩展到 7 个 | 2026-07-28 |
| **CLI → Web 应用升级** | v1.x CLI 操作体验受限（终端命令、无进度可视化、无任务历史）；判定逻辑已稳定，需改善交互层而不动判定层 | 升级为 Next.js 14 Web 应用，`src/` 判定逻辑零改动，仅 `pipeline.ts` 签名扩展为 options + onProgress；CLI 入口 `cli.ts` 下线 | 2026-08-01 |
| **三进程分离（web/worker/postgres）** | 长任务（300 单 × N 张影像）会阻塞 Next.js 进程；需要任务历史与进度持久化 | web（入队+查询+SSE）+ worker（PgBoss 消费→runPipeline）+ postgres（业务数据+队列同库），Docker Compose 编排 | 2026-08-01 |
| **PgBoss 而非 Redis 队列** | 已有 PG 实例，引入 Redis 增加运维负担 | PgBoss 纯 PG 实现，jobs 表同时承担队列元数据与业务进度字段，省一次 JOIN | 2026-08-01 |
| **SSE 而非 WebSocket 推进度** | 进度推送是单向（server→browser），无需双向通信 | SSE 浏览器原生支持、自动重连；web 500ms 轮询 PG `progress` 字段后转发，worker 与 web 通过 PG 解耦 | 2026-08-01 |
| **鉴权极简化（2 账号 + 手写 cookie）** | 仅 2 个固定账号（周晓/沈一鸣），无角色权限矩阵 | bcrypt + httpOnly cookie 手写约 30 行，不引入 Auth.js；首次登录强制改密 + middleware 三层拦截 | 2026-08-01 |
