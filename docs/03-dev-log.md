# 03 — 开发日志

> **项目**：启衡精密 · AI 财务提效 POC
> **周期**：6 天（2026-07-28 → 2026-08-02）
> **版本**：v2.0（Web 应用交付）

---

## 进度总览

| Day | 日期 | 目标 | 完成情况 | 关键产出 |
|-----|------|------|----------|----------|
| 1 | 2026-07-28 | 环境搭建、系统部署、需求发现 | ✅ | ERP 容器跑通、干系人访谈、7 scope API Key |
| 2 | 2026-07-29 | 需求分析、方案设计、M3 开发 | ✅ | 需求文档 v1.0、方案设计 v1.0、M3 查重完成 |
| 3 | 2026-07-30 | M2 核心开发（规则引擎 + OCR） | ✅ | 10 类规则、LlmProvider 抽象、OCR 三级置信度 |
| 4 | 2026-07-31 | M4 银行对账、自建评测、小规模联调 | ✅ | M4 匹配器、eval 脚本、12 条测试全通过 |
| 5 | 2026-08-01 | 全量跑通、Web 应用开发、PPT | ✅ | 300 单结果落表、Next.js Web 应用、PPT 14 页 |
| 6 | 2026-08-02 | 验收交付、文档收尾、复盘 | ✅ | 20 条测试、10 项验收指标全达标、6 份文档定稿 |

---

## Day 1 — 2026-07-28 — 环境搭建与需求发现

### 今日目标
- [x] 部署 ERP Docker 环境
- [x] 了解系统功能模块、获取原始数据
- [x] 干系人访谈、需求边界初稿

### 完成情况

**环境**：
- `docker start qiheng` 启动 ERP 容器，门户 `localhost:8080` + 开放平台 `localhost:8081` 可访问
- 在 ERP 门户「开发者中心」创建 API Key，勾选 7 个 scope（expense:read/review、approval:read、attachment:read、invoice:read、master-data:read、receivable:read）
- 验证官方 TypeScript SDK `QihengClient`，429 退避 + 游标分页正常

**需求发现**：
- 按 [interview-plan.md](interview-plan.md) 完成 7 位干系人访谈
- 周晓（费用会计）：审一单 4.85 分钟，月均 2,223 单，300 单积压需 15 工作日清完
- 沈一鸣（财务总监）：关心省钱、风险、下一步投入；签订 10 张 SPECIAL_APPROVE
- 罗强（销售总监）要求"全自动秒批"——与硬约束第 2 条冲突，不采纳
- 全量扫描 300 单 PENDING：56 单缺事前审批、12 单金额不符、39 单抬头不符

**数据扫描**：
- 23,509 张发票台账导出
- 4,222 张票据影像可下载（部分 `migrated=false`）
- 银行流水 CSV（GBK 编码）

### 遇到的问题
- ERP 数据库端口不对外开放（硬约束第 1 条），全部数据访问必须走开放平台 API
- 部分历史票据 `migrated=false`，影像不可获取 → 后续设计降级方案

### 明日计划
- 需求文档定稿、方案设计、M3 发票查重开发

---

## Day 2 — 2026-07-29 — 需求定稿与 M3 开发

### 今日目标
- [x] 需求文档 v1.0 定稿
- [x] 方案设计：技术选型、模块划分
- [x] M3 发票查重开发

### 完成情况

**文档**：
- [01-requirements.md](01-requirements.md) v1.0：业务背景、7 位干系人、6 类核心痛点、F1-F9 需求清单、G1-G6 项目目标、8 项验收标准
- [02-solution-design.md](02-solution-design.md) v1.0：架构概览、技术选型（TypeScript + Anthropic Claude + YAML 配置）、模块划分、数据流设计

**技术决策**：
- 语言：Python → TypeScript（与官方 SDK 同语言，async/await + 类型系统）
- LLM 仅做 OCR 抽取，不做判定（可复现、可评测、token 成本低）
- `LlmProvider` 接口抽象：Anthropic tool_use + OpenAI function calling 可互换
- `policy.yaml` 存制度规则（公司信息/税号/税率），制度变动不改代码

**M3 开发**：
- [src/m3_scanner.ts](../src/m3_scanner.ts)：23,509 张发票台账全量查重，按 `(invoiceCode, invoiceNo)` 分组
- 票面问题扫描：`TITLE_WRONG` / `TAXNO_WRONG` / `TAX_RATE_WRONG`
- 产出 `duplicateSet` 供 M2 使用

### 遇到的问题
- M3 票面问题扫描初版误报 29,578 个（空值未跳过）→ 后续 Day 5 修复

### 明日计划
- M2 规则引擎开发（10 类违规检测）

---

## Day 3 — 2026-07-30 — M2 规则引擎与 OCR

### 今日目标
- [x] 10 类违规规则开发
- [x] LlmProvider 抽象层 + Anthropic 实现
- [x] OCR 三级置信度设计

### 完成情况

**规则引擎** [src/rules.ts](../src/rules.ts)：
- 10 个纯函数规则：`OVER_STANDARD_HOTEL/MEAL/CITY_TRANSPORT/TRANSPORT_CLASS`、`INVOICE_TITLE/TAXNO_MISMATCH`、`DUPLICATE_INVOICE`、`MISSING_APPROVAL_OVERTIME_TAXI`、`MISSING_ATTACHMENT`、`AMOUNT_MISMATCH`
- `RuleContext` 输入：单据 + 审批 + 标准 + OCR 结果 + policy + 重复集合
- 陷阱单双层防护：规则层 + 引擎层双重检查 `SPECIAL_APPROVE`

**OCR 模块** [src/ocr.ts](../src/ocr.ts)：
- Claude Sonnet 5 多模态抽取 6 字段：buyerName / buyerTaxNo / totalFen / invoiceCode / invoiceNo / issuedOn
- 三级置信度：
  - HIGH (≥0.85)：直接判定
  - MEDIUM (≥0.40)：降级 FLAG 人工复核
  - LOW (<0.40)：放弃票面校验
- 综合分 = 字段完整度 × 0.4 + LLM 自评 × 0.6

**LlmProvider 抽象** [src/llm/](../src/llm/)：
- `provider.ts` 接口定义
- `anthropic.ts`：tool_use 协议
- `openai.ts`：function calling 协议（兼容 DeepSeek）

**Skill 实验**：
- [src/skills/invoice-title-taxno-verifier.mjs](../src/skills/invoice-title-taxno-verifier.mjs)：独立运行的发票抬头/税号校验 Skill
- 对齐 rules.ts 的 R5/R6 规则，可独立验证单张发票合规性

### 遇到的问题
- 实名制交通票据（高铁/飞机）票面是个人姓名，不能比对公司抬头 → 特殊处理：比对人名，跳过税号

### 明日计划
- M4 银行对账、自建评测、小规模联调

---

## Day 4 — 2026-07-31 — M4 银行对账与评测

### 今日目标
- [x] M4 银行对账匹配器
- [x] 自建评测脚本
- [x] 小规模联调（30 单公开样例）

### 完成情况

**M4 银行对账** [src/m4_matcher.ts](../src/m4_matcher.ts)：
- GBK CSV 解析（跳过元信息行 1-4，表头行 5，数据行 6+）
- 引号感知 CSV 解析（处理含逗号的金额字段）
- 金额精确匹配 + 客户名模糊匹配（剥离公司后缀）
- 保守策略：多候选 → `unidentified`（宁可漏匹不可错配）

**自建评测** [src/eval.ts](../src/eval.ts)：
- 基于 30 单公开样例 `public-sample-labels.json`
- 输出：判定准确率 + 违规代码一致率 + 字段抽取成功率
- 评测并发改造（runConcurrently=5），耗时降 60%

**小规模联调**：
- 30 单公开样例评测：判定准确率 86.67%（26/30）、违规一致率 80.0%（24/30）
- 12 条单元测试全通过（rules + m3 + ocr + 并发）
- `submission.json` 校验通过（seed=`qiheng-2026-v1`、300 条无重复 claimId）

### 遇到的问题
- 评测 12 单 violations 不一致，根因待分析
- M3 票面问题误报 29,578 个（空值未跳过）→ 标记为 Day 5 修复项

### 明日计划
- 全量跑通 300 单、修复 M3 误报、优化 OCR 准确率

---

## Day 5 — 2026-08-01 — 全量跑通与 Web 应用开发

### 今日目标
- [x] 全量 300 单跑通
- [x] 修复 M3 误报、优化评测准确率
- [x] Web 应用开发（Next.js + PostgreSQL + PgBoss）
- [x] PPT 14 页

### 完成情况

**全量跑通**：
- 300 单 PENDING 全量审核：150 APPROVE + 150 REJECT
- M3 重复发票组 40 组 + 票面问题 113 个（修复空值跳过后精准）
- M4 银行对账 158 笔匹配（17.6%，保守策略）
- 300 单审核意见全部 POST `/review` 回写 ERP，`claimStatus` 保持 PENDING

**评测优化**：
- 判定准确率 86.67% → 93.3%（28/30），修复 OCR 字段映射层类型不匹配
- 违规一致率 80.0%（24/30）持平，6 单偏差根因分析：
  - 4 单 OCR 字符级识别错误（税号少 X、公司名"衡"→"衢"）
  - 1 单标注口径差异
  - 1 单差旅标准边界场景

**Web 应用开发**（v1.x CLI → v2.0 Web 应用）：
- 架构：Next.js 14 + PostgreSQL 16 + PgBoss + Docker Compose，4 进程分离
- `src/` 判定逻辑零改动，仅 `pipeline.ts` 签名扩展为 options + onProgress
- `web/`：7 页面 + 14 API Routes + SSE 进度推送 + 单密码登录（bcrypt + cookie）
- `worker/`：PgBoss 消费者 → runPipeline → 写 PG 结果表
- `db/`：8 张业务表 + 2 个固定账号（周晓/沈一鸣，强制改密）
- `docker-compose.yml`：4 服务编排（qiheng/postgres/web/worker）

**PPT** [deploy/ppt/index.html](../deploy/ppt/index.html)：
- 14 页：封面 → 痛点 → 范围 → 用户流程 → 架构 → M2 引擎 → 违规规则 → 数据流 → 决策 → 风险 → 结果 → Demo → 限制 → 收束

### 遇到的问题
- Web 应用 /settings 改 Key 后需手动 `docker compose restart worker`（已知限制，不阻断验收）
- worker 离线时任务永久 PENDING（PgBoss 需 worker 在线，/api/health 显示橙色告警）

### 明日计划
- 验收测试、文档定稿、复盘

---

## Day 6 — 2026-08-02 — 验收交付与复盘

### 今日目标
- [x] 验收测试全通过
- [x] 6 份文档定稿
- [x] 项目复盘
- [x] 仓库清理（移除调试文件、完善 .gitignore）

### 完成情况

**验收测试**：
- 20 条测试用例全通过（T01-T12 核心判定 + T13-T20 Web 应用层）
- 10 项验收指标全达标：
  - M2 准确率 93.3% / 违规一致率 80.0% / 陷阱单 100%
  - M3 重复组 40 组 / M4 匹配 158 笔
  - 工程合规 7 scope + 数据出域 + 自建评测
  - Web 应用全流程跑通 / SSE 500ms 推送

**文档定稿**（v2.0）：
- [01-requirements.md](01-requirements.md)：F10/F11/F12 Web 应用需求、验收标准第 8/9/10 项
- [02-solution-design.md](02-solution-design.md)：4 进程架构图、§6.3 Web 应用接入、§6.5 SSE、§8.7/8.8 升级决策
- [05-test-report.md](05-test-report.md)：20 条测试、10 项验收、2 条 Web 已知缺陷
- [README.md](../README.md)：v2.0 完整文档链接、架构图、快速开始
- [03-dev-log.md](03-dev-log.md)：6 天进度记录（本文档）
- [06-retrospective.md](06-retrospective.md)：项目复盘

**仓库清理**：
- `.gitignore` 新增 `.next/` `data/uploads/*` `*.tsbuildinfo`
- 删除 9 个临时调试文件（check_job.sql / enqueue.mjs / check-job.sh 等）

### 遇到的问题
- 无

### 交付状态
✅ **全部完成，验收通过**
