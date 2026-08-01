# 第二阶段：大作业 POC — 启衡精密 · AI 财务提效

> **赛道**：挑战赛道
> **版本**：v2.0（Web 应用）
> **状态**：✅ 已完成验收

为启衡精密（480 人精密制造企业）完成 AI 财务提效概念验证：让 AI 接手财务部积压的 **300 单报销审核**，验证 AI 能否真正接手重复性审核工作。

> 🎬 **Demo 演示视频**：[系统操作演示录像](https://ncndvpxd9k1o.feishu.cn/wiki/Mj2Gwh8wii8cYnkUhtJcHVh5n9f?from=from_copylink)（飞书云文档）

---

## 📚 完整文档链接

| # | 文档 | 说明 |
|---|------|------|
| 1 | [需求与范围说明](docs/01-requirements.md) | 业务背景、目标用户、现有流程、核心痛点、需求清单、项目范围和目标、验收标准 |
| 2 | [技术方案设计](docs/02-solution-design.md) | 架构概览、技术选型、模块划分、数据流、系统接入、鉴权设计、SSE 推送、关键决策、Skill 使用、人工介入点、主要风险 |
| 3 | [开发日志](docs/03-dev-log.md) | 6 天进度记录、每日目标与完成情况、遇到的问题、明日计划 |
| 4 | [系统接入说明](docs/04-deployment.md) | 环境要求、快速启动、配置说明、运维说明 |
| 5 | [测试集与验收报告](docs/05-test-report.md) | 20 条测试用例、10 项验收指标、测试结果、缺陷记录、最终结论 |
| 6 | [项目复盘](docs/06-retrospective.md) | 项目回顾、做得好的、可以改进的、学到的、行动计划 |
| — | [干系人访谈计划](docs/interview-plan.md) | D1 7 位干系人访谈问题清单、交叉验证矩阵 |
| — | [项目述标 PPT](deploy/ppt/index.html) | 14 页幻灯片：业务痛点 → 用户流程 → 系统架构 → 审核引擎 → 违规规则 → 数据流 → 关键决策 → 风险与人工介入 → 实测结果 → Demo → 限制与下一步 |

---

## 🏗️ 交付形态

v2.0 从 CLI 工具升级为 **Web 应用**（Next.js 14 + PostgreSQL + PgBoss + Docker Compose），4 进程分离：

```
┌─────────────┐   浏览器 + SSE    ┌─────────────┐
│  qiheng ERP │ ←─────────────────│  web        │  Next.js 14 · 端口 3000
│  :8080/8081 │   7 scope API     │  (SSR+API)  │  单密码登录 + 7 项侧边栏
└─────────────┘                   └──────┬──────┘
       ▲                                 │ PgBoss 入队
       │                                 ▼
       │                          ┌─────────────┐
       └── POST /review ─────────│  worker     │  独立 Node 进程 · 端口 3001
                                  │  (runPipeline)│  判定逻辑 src/ 零改动复用
                                  └──────┬──────┘
                                         │ 消费
                                         ▼
                                  ┌─────────────┐
                                  │  postgres   │  PG 16 · 8 张业务表
                                  │  + PgBoss   │  + 任务队列
                                  └─────────────┘
```

**判定逻辑零改动**：`src/` 下的 `rules.ts` / `ocr.ts` / `m2_engine.ts` / `m3_scanner.ts` / `m4_matcher.ts` 原位保留，v1.x 已稳定的判定逻辑直接被 worker 进程 import 使用。

---

## 📁 目录结构

```
qiheng-ai-finance/
├── README.md                          # ← 当前文件
├── docs/                              # 交付文档（7 份）
│   ├── 01-requirements.md             #   需求与范围
│   ├── 02-solution-design.md          #   技术方案设计
│   ├── 03-dev-log.md                  #   开发日志
│   ├── 04-deployment.md               #   部署说明
│   ├── 05-test-report.md              #   测试报告
│   ├── 06-retrospective.md            #   项目复盘
│   └── interview-plan.md              #   干系人访谈计划
├── src/                               # 判定逻辑核心（零改动复用）
│   ├── rules.ts                       #   10 类违规规则（纯函数）
│   ├── ocr.ts                         #   票面 OCR + 三级置信度
│   ├── m2_engine.ts                   #   M2 审核引擎
│   ├── m3_scanner.ts                  #   M3 发票稽核
│   ├── m4_matcher.ts                  #   M4 银行对账
│   ├── pipeline.ts                    #   M3→M2→M4 编排（+onProgress）
│   ├── llm/                           #   LlmProvider 接口 + Anthropic/OpenAI 实现
│   ├── skills/                        #   独立 Skill（发票抬头/税号校验）
│   └── __tests__/                     #   单元测试（34 用例）
├── web/                               # Next.js 14 Web 应用
│   ├── app/                           #   App Router（7 页面 + 14 API Routes）
│   ├── components/                    #   shadcn/ui + 业务组件
│   ├── lib/                           #   auth / db / erp / pgboss / env
│   └── middleware.ts                  #   三层拦截（未登录/需改密/无 Key）
├── worker/                            # 独立 worker 进程
│   └── src/                           #   PgBoss 消费者 + runPipeline + 写结果表
├── db/                                # PostgreSQL schema + seed
│   ├── schema.sql                     #   8 张业务表 DDL
│   └── seed.sql                       #   2 个固定账号（周晓/沈一鸣，强制改密）
├── deploy/                           # 部署配置 & 工具
│   ├── ppt/index.html                 #   14 页述标 PPT
│   └── qiheng-package/               #   原版课程包工具
├── libs/                             # 官方 SDK（TypeScript + Python）
├── tests/                            # 测试数据
│   └── fixtures/public-sample-labels.json  # 30 单公开样例标注
├── data/                             # 运行时数据（不入 Git）
│   ├── raw/                          #   原始数据
│   ├── processed/                    #   清洗后数据
│   ├── outputs/                      #   submission.json
│   └── uploads/                      #   Web 应用上传的银行流水 CSV
├── docker-compose.yml                # 4 服务编排（qiheng/postgres/web/worker）
├── Dockerfile.web                    # web 镜像
├── Dockerfile.worker                 # worker 镜像
├── .env.example                      # 环境变量模板
└── policy.yaml                       # 制度规则配置（公司信息/税号/税率）
```

---

## 🚀 快速开始

### 前置条件

| 依赖 | 版本 | 说明 |
|------|------|------|
| Docker | ≥ 24 | 运行 4 个服务容器 |
| Docker Compose | ≥ v2 | 服务编排 |
| ERP 镜像 | `qiheng-env:1.0-amd64` | 启衡 ERP Docker 镜像（本地已加载） |
| LLM API Key | — | Anthropic Claude 或 OpenAI 兼容（用于票面 OCR） |

### 1. 拉取代码

```bash
git clone https://github.com/JackWinston-coder/qiheng-ai-finance.git
cd qiheng-ai-finance
```

### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env 填入：
#   LLM_PROVIDER / LLM_API_KEY / LLM_BASE_URL / LLM_MODEL
#   QIHENG_API_KEY（在 ERP 门户「开发者中心」创建，勾选 7 个权限）
```

ERP API Key 需勾选的 7 个权限：`expense:read` `expense:review` `approval:read` `attachment:read` `invoice:read` `master-data:read` `receivable:read`

### 3. 一键启动

```bash
docker compose up -d
```

启动 4 个服务：

| 服务 | 端口 | 说明 |
|------|------|------|
| `qiheng` | 8080 / 8081 | ERP 门户 + 开放平台 |
| `postgres` | 5432 | PostgreSQL 16（首次启动自动执行 schema.sql + seed.sql） |
| `worker` | 3001 | PgBoss 消费者 + runPipeline |
| `web` | 3000 | Next.js 应用（浏览器访问入口） |

### 4. 浏览器访问

```
http://localhost:3000
```

**首次登录流程**：

1. 用初始账号登录（自动重定向到 `/login`）
2. 因 `must_change_password=TRUE` 强制改密（重定向到 `/change-password`）
3. 改密后跳 `/settings` 配置 LLM/ERP API Key
4. 进入 `/`（报销单列表），开始使用

| 账号 | 初始密码（首次登录强制改） | 角色 |
|------|---------------------------|------|
| `zhouxiao` | `qiheng@2026` | 周晓（费用会计，唯一真实使用者） |
| `shenYiming` | `shen@2026` | 沈一鸣（财务总监，决策者） |

---

## 🧭 侧边栏功能

| 路由 | 名称 | 主要功能 |
|------|------|----------|
| `/` | 报销单 | 报销单列表（框内滚动）+ 筛选/搜索 + 最近任务 |
| `/bulk-review` | 全量审核 | 触发全量审核（skipM4 / force 选项）+ 审核历史 |
| `/jobs` | 任务 | 任务列表 |
| `/jobs/[id]` | 任务详情 | SSE 实时进度 + M2/M3/M4 结果 + 错误展示 |
| `/invoices` | 发票稽核 | M3 结果（重复组 + 票面问题） |
| `/bank` | 银行对账 | M4 结果 + 流水文件管理（上传/切换/删除） |
| `/eval` | 评测 | 自建评测运行 + 历史 |
| `/settings` | 配置 | LLM/ERP Key 管理 + 改密入口 |

---

## 🎯 核心业务流程

```
周晓浏览器登录 → /bulk-review 点「全量审核」
   ↓
web 入队 PgBoss → 跳转 /jobs/[id]
   ↓
worker 消费任务 → runPipeline（M3 → M2 → M4）
   ↓ onProgress 回调写 PG
web 500ms 轮询 → SSE 推送进度到浏览器
   ↓
完成后查看 M2/M3/M4 结果钻取
   ↓
周晓/沈一鸣在 ERP 复核队列做最终放行（AI 不改 claimStatus）
```

---

## ✅ 验收指标（10 项全部达标）

| # | 验收项 | 通过标准 | 实测值 |
|---|--------|----------|--------|
| 1 | M2 判定准确率 | ≥ 0.85 | **0.933**（28/30） |
| 2 | M2 违规代码完全一致率 | ≥ 0.80 | **0.800**（24/30） |
| 3 | M2 陷阱单识别率 | = 1.00 | **1.000** |
| 4 | M3 重复发票组检出 | ≥ 0.90 | **40 组** |
| 5 | M4 银行对账匹配 | ≥ 0.15 | **17.6%**（158/899） |
| 6 | 工程合规 | 全部达标 | 7 scope + 数据出域 + 自建评测 |
| 7 | 业务有效解决率 | ≥ 0.80 | **100%**（300 单意见回写） |
| 8 | 周晓可独立操作 | 通过 | docker compose up 全流程跑通 |
| 9 | Web 应用可用性 | 全流程可跑通 | ✅ 浏览器登录 → 触发 → SSE → 结果 |
| 10 | SSE 进度推送 | ≤ 500ms | ✅ ~500ms 推送进度帧 |

详见 [测试报告](docs/05-test-report.md)。

---

## 🧪 开发调试

### 运行单元测试

```bash
npx vitest run          # 34 个测试用例（规则引擎 + M3 + OCR 置信度 + 并发 + Web 鉴权）
```

### 健康检查

```bash
curl http://localhost:3000/api/health
# 返回 { status, checks: { db, worker, erp }, timestamp }
```

### 查看任务结果

- 浏览器访问 `/jobs/[id]` 查看任务详情
- 或直查 PG：`SELECT status, progress, result_summary FROM jobs WHERE id = $1;`

---

## 🔧 常见问题

| 问题 | 解决 |
|------|------|
| `insufficient_scope` 错误 | ERP 开发者中心重新创建 Key，勾选全部 7 个权限 |
| `ECONNREFUSED localhost:8081` | ERP 容器未启动，检查 `docker compose ps` |
| OCR 准确率低 | 检查 LLM API Key 是否有效；Anthropic Claude 多模态效果最佳 |
| M4 跳过 | 在 `/bank` 页面上传银行流水 CSV，会自动设为当前流水 |
| 429 限流 | SDK 自动指数退避重试，无需处理 |
| /settings 改 Key 后 worker 不生效 | `docker compose restart worker`（已知限制，见测试报告缺陷 #5） |
| worker 离线任务永久 PENDING | /api/health 会显示橙色告警条，重启 worker 后重新入队 |
