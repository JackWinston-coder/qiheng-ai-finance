# 02 — 技术方案设计

> **版本**：v1.2
> **最后更新**：2026-07-29
> **负责人**：ocean

---

## 1. 架构概览

```
┌──────────────────────────────────────────────────────────────────┐
│                        周晓的操作终端                              │
│                    $ npx tsx src/cli.ts run                       │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                     CLI 入口 (commander)                           │
│                  src/cli.ts — run / status / eval                  │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                     主流程编排 (Pipeline)                           │
│                    src/pipeline.ts                                 │
│                                                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐            │
│  │  M2 审核引擎  │  │  M3 发票扫描  │  │  M4 银行对账  │            │
│  │  m2_engine.ts │  │ m3_scanner.ts│  │ m4_matcher.ts│            │
│  │              │  │              │  │              │            │
│  │ ┌──────────┐ │  │  /v1/invoices │  │  银行流水CSV  │            │
│  │ │ 规则引擎  │ │  │  全量查重+   │  │  +应收匹配   │            │
│  │ │ rules.ts │ │  │  TITLE/TAXNO/ │  │              │            │
│  │ └──────────┘ │  │  TAX_RATE 扫描│  └──────────────┘            │
│  │ ┌──────────┐ │  └──────────────┘                               │
│  │ │ OCR 抽取  │ │                                                │
│  │ │  ocr.ts  │ │                                                │
│  │ └──────────┘ │                                                │
│  │ ┌──────────┐ │                                                │
│  │ │LlmProvider│ │  ← 抽象层，解耦厂商                             │
│  │ │llm/*.ts  │ │                                                │
│  │ └──────────┘ │                                                │
│  └──────────────┘                                                │
│                                                                   │
│                          ▲                                        │
│                    ┌─────┴─────┐                                  │
│                    │ policy.yaml│  ← 制度规则配置（唯一配置源）      │
│                    └───────────┘                                  │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                    ┌──────────┴──────────┐
                    │                     │
                    ▼                     ▼
        ┌─────────────────┐   ┌─────────────────────┐
        │  启衡 ERP 开放平台 │   │  Claude / OpenAI API  │
        │  localhost:8081  │   │  (票面要素 OCR 抽取)    │
        │                  │   │                      │
        │  • expense-claims│   │  LlmProvider 接口      │
        │  • approvals     │   │  ├─ AnthropicClaude   │
        │  • attachments   │   │  │   (tool_use)       │
        │  • travel-std    │   │  └─ OpenAI/DeepSeek   │
        │  • invoices      │   │     (function call)   │
        │  • receivables   │   │                      │
        │  • employees     │   │  输入：票据影像(base64) │
        │  • cities        │   │  输出：buyerName/     │
        └─────────────────┘   │        taxNo/totalFen/ │
                               │        llmConfidence  │
                               └─────────────────────┘
```

**核心思路**：规则引擎处理确定性校验（超标、查重、缺附件），LLM 处理非确定性任务（票面影像 OCR 提取字段）。判定以票面为准——OCR 结果覆盖系统 `invoice` 字段。`policy.yaml` 作为制度规则的唯一配置源，与 API 标准（差旅标准等）共同构成判定依据。`LlmProvider` 接口抽象掉厂商差异，支持 Anthropic（tool_use）和 OpenAI/DeepSeek（function calling）互换。

---

## 2. 技术选型

| 层次 | 技术 | 选型理由 |
|------|------|----------|
| 语言 | TypeScript + Node.js | 与官方 TypeScript SDK 一致，类型安全（`tsc --noEmit` 零错误），更完善的 async/await 支持 |
| ERP 对接 | QihengClient SDK（libs/typescript/） | 官方提供，内置 429 退避、游标分页、错误码解析 |
| LLM 调用 | Anthropic Claude API / OpenAI 兼容 API | 通过 `LlmProvider` 接口抽象，支持 Anthropic tool_use 和 OpenAI function calling 两种协议 |
| LLM 默认模型 | Claude Sonnet 5 (`claude-sonnet-5-20251001`) | 多模态能力支持票据影像直接输入，无需独立 OCR 服务 |
| CLI 框架 | Commander.js | 轻量，周晓只需记 3 个命令 |
| 规则配置 | YAML（policy.yaml） | 制度文档变动时只改配置不改代码；已验证覆盖 8 份制度文档 |
| 测试 | Vitest | TypeScript 原生测试栈，34 个测试用例全部通过 |
| 交付形态 | CLI 工具 | 无 UI 依赖，周晓打开终端即可（`npx tsx src/cli.ts run`）；审核结果在 ERP 复核界面查看 |

---

## 3. 模块划分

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
| `pipeline.ts` | 主流程编排（M3 → M2 → M4 → Submission） | `Config` | `Submission` 对象 |
| `reporter.ts` | submission.json 生成与校验 | `Submission` | JSON 文件 + 校验结果（seed=`qiheng-2026-v1`、300 条无重复 claimId、violation 规范代码、m3 仅 3 种 issue、confidence∈[0,1]） |
| `eval.ts` | 自建评测 | 公开样例标签文件（30 单） | `SubmissionEval`（extractionAccuracy + testSetSize + notes，含 verdict 准确率 + violations 一致率 + 字段抽取成功率） |
| `cli.ts` | CLI 入口 | 命令行参数 | 终端输出 + ERP 回写（`run`/`status`/`eval` 三个子命令） |

---

## 4. 数据流设计

### 4.1 M2 审核 — 单条报销单的完整判定链路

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

### 4.2 M3 发票稽核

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

### 4.3 M4 银行对账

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

### 6.3 用户接入（周晓操作入口）

```
git clone → npm install → npx tsx src/cli.ts run（4 步向导自动配置 .env）
```

三个命令：`run`（全量审核）/ `eval`（自建评测）/ `status`（查看统计）。审核结果在 ERP 复核界面查看，CLI 只负责"跑结果 + 写回 ERP"。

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
