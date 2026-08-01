# 第二阶段：大作业 POC — 启衡精密 · AI 财务提效

> **赛道**：挑战赛道
> **周期**：6 天（YYYY-MM-DD → YYYY-MM-DD）
> **状态**：🚀 环境已就绪

---

## 项目概述

为启衡精密（480 人精密制造企业）完成 AI 财务提效概念验证。核心任务：让 AI 接手财务部积压的 **300 单报销审核**，提高审核效率和问题识别能力。

## 目录结构

```
qiheng-ai-finance/
├── README.md                             # ← 当前文件
├── docs/                                 # 交付文档
│   ├── 01-requirements.md                #   交付物：需求与范围
│   ├── 02-solution-design.md             #   交付物：技术方案
│   ├── 03-dev-log.md                     #   交付物：开发日志
│   ├── 04-deployment.md                  #   交付物：部署说明
│   ├── 05-test-report.md                 #   交付物：测试报告
│   └── 06-retrospective.md               #   交付物：项目复盘
├── libs/                                 # 官方 SDK（TypeScript + Python）
│   └── typescript/src/index.ts           #   启衡 API 客户端
├── src/                                  # 项目源代码
├── tests/                                # 测试代码
│   ├── validate-submission.mjs           #   提交校验器
│   └── fixtures/                         #   评测标注（30 单标准答案）
├── data/                                 # 数据（不入 Git）
│   ├── raw/                              #   原始数据（银行流水等）
│   ├── processed/                        #   清洗后数据
│   └── outputs/                          #   AI 审核输出
├── deploy/                               # 部署配置 & 环境自检
│   ├── qiheng-package/                   #   原版课程包工具
│   └── 检查环境.mjs                       #   环境自检脚本
├── .env.example                          # 环境变量模板
└── package.json                          # Node.js 依赖
```

## 环境入口

| 入口 | 地址 | 账号 |
|------|------|------|
| ERP 门户 | http://localhost:8080 | `consultant` / `qiheng@2026` |
| 开放平台 | http://localhost:8081/v1 | 需 `X-Api-Key` |
| 接口文档 | http://localhost:8081/docs | Swagger UI |

> Docker 容器名 `qiheng`，启停：`docker start qiheng` / `docker stop qiheng`

## 6 天路线图

```
Day 1          Day 2          Day 3          Day 4          Day 5          Day 6
环境搭建  →   需求发现  →   方案设计  →   核心开发  →   集成测试  →   验收交付
部署 ERP      干系人访谈     中期检查      功能实现      系统联调      复盘总结
了解系统      分析痛点       定范围        写代码        测试验证      整理文档
```

## 快速开始

### 前置条件

| 依赖 | 版本 | 说明 |
|------|------|------|
| Node.js | ≥ 18 | 运行 TypeScript 源码 |
| Docker | ≥ 24 | 运行启衡 ERP 容器 |
| ERP 容器 | `qiheng` | 门户 `localhost:8080` + 开放平台 `localhost:8081` |
| LLM API Key | — | Anthropic Claude 或 OpenAI 兼容接口（用于票据 OCR） |

### 1. 拉取代码

```bash
git clone https://github.com/JackWinston-coder/qiheng-ai-finance.git
cd qiheng-ai-finance
```

### 2. 启动 ERP

```bash
docker start qiheng
# 验证：浏览器访问 http://localhost:8080（账号 consultant / qiheng@2026）
# 接口文档：http://localhost:8081/docs
```

### 3. 安装依赖

```bash
npm install
```

### 4. 首次配置（4 步向导）

无需手动编辑 `.env`，直接运行任一命令会自动弹出向导：

```bash
npx tsx src/cli.ts run
```

向导 4 步：

| 步骤 | 内容 | 示例 |
|------|------|------|
| ① 选模型 | Anthropic Claude（推荐）或 OpenAI 兼容 | `1` |
| ② LLM Key | 填入 API Key + Base URL + 模型名 | `sk-ant-api03-xxx` |
| ③ ERP Key | 在 ERP 门户「开发者中心」创建，勾选 7 个权限 | `qh_live_xxx` |
| ④ 团队信息 | 队名 + 成员（可选） | `ocean` |

> ERP API Key 需勾选的 7 个权限：`expense:read` `expense:review` `approval:read` `attachment:read` `invoice:read` `master-data:read` `receivable:read`

配置完成后自动写入 `.env`，后续运行不再提示。

### 5. 运行命令

三个命令覆盖日常操作：

```bash
# ① 全量执行：M2 审核 + M3 发票扫描 + M4 银行对账 → submission.json
npx tsx src/cli.ts run

# ② 自建评测：对 30 单公开样例评测准确率
npx tsx src/cli.ts eval

# ③ 查看输出统计：读 submission.json 并展示摘要
npx tsx src/cli.ts status
```

#### `run` — 全量执行

拉取 ERP 中 300 单 PENDING 报销单，执行 M2+M3+M4，审核意见回写 ERP，输出 `data/outputs/submission.json`。

```bash
npx tsx src/cli.ts run [options]

选项：
  -o, --output <path>    输出文件路径（默认 data/outputs/submission.json）
  --skip-m4              跳过 M4 银行对账
  --force                强制重跑所有报销单（忽略已处理清单，重新消耗 LLM 调用）
  --env-file <path>      .env 文件路径（默认 .env）
```

运行时会询问银行流水 CSV 路径：
- **回车**：使用默认目录 `data/raw/`（若目录下有 CSV 自动扫描，无 CSV 则跳过 M4）
- **输入路径**：可指定任意目录或单个 CSV 文件（如 `D:/bank/流水.csv`）

##### 已处理清单与重跑

为避免重复处理消耗 LLM 费用（ERP 的 `review` 接口不改变单据状态，重跑会重复拉到同样 300 单），`run` 默认启用已处理清单机制：

- **首次运行**：处理全部 300 单，将已成功回写 ERP 的 claimId 记录到 `data/processed-claims.json`
- **后续运行**：自动跳过已处理的单据（日志会打印 `Skipped (已处理): N`），只处理新增的 PENDING 单
- **强制重跑**：加 `--force` 忽略清单，重新处理全部 300 单（清单会被覆盖更新）

```bash
# 场景 1：首次跑，处理全部
npx tsx src/cli.ts run

# 场景 2：改了规则后想重新生成 submission.json
npx tsx src/cli.ts run --force

# 场景 3：只跑增量（新进来的单子）
npx tsx src/cli.ts run
```

注意：
- `data/processed-claims.json` 是每台机器独立的运行时状态文件，已加入 `.gitignore`，不入库
- 每 10 单落盘一次 checkpoint，崩溃也不会丢全部进度
- `eval` 命令不受已处理清单影响，可反复评测

#### `eval` — 自建评测

对 30 单公开样例（`tests/fixtures/public-sample-labels.json`）评测判定准确率和违规一致率。

```bash
npx tsx src/cli.ts eval [options]

选项：
  -l, --labels <path>    标签文件路径（默认 tests/fixtures/public-sample-labels.json）
  --env-file <path>      .env 文件路径（默认 .env）
```

输出示例：
```
评测完成：30 单
  判定准确率 (result): 93.3%
  违规完全一致率 (violations): 80.0%
```

#### `status` — 查看统计

读取 `submission.json` 展示 M2/M3/M4 摘要 + 格式校验。

```bash
npx tsx src/cli.ts status [options]

选项：
  -s, --submission <path>    submission.json 路径（默认 data/outputs/submission.json）
```

### 6. 输出说明

`data/outputs/submission.json` 结构：

```json
{
  "meta": { "team", "members", "seed", "submittedAt", "apiScopes", "dataEgress" },
  "m2":   { "reviews": [{ "claimId", "result", "violations", "reasons", "confidence" }] },
  "m3":   { "duplicateInvoices": [...], "invoiceIssues": [...] },
  "m4":   { "matches": [...], "unidentified": [...] },
  "eval": { "extractionAccuracy", "testSetSize", "notes" }
}
```

### 7. 校验提交

```bash
node deploy/qiheng-package/validate-submission.mjs data/outputs/submission.json
```

### 8. 运行测试

```bash
npx vitest run          # 单元测试（规则引擎 + M3 + OCR 置信度 + 并发）
```

---

## 常见问题

| 问题 | 解决 |
|------|------|
| `insufficient_scope` 错误 | ERP 开发者中心重新创建 Key，勾选全部 7 个权限 |
| `ECONNREFUSED localhost:8081` | `docker start qiheng` 启动 ERP 容器 |
| OCR 准确率低 | 检查 LLM API Key 是否有效；Anthropic Claude 多模态效果最佳 |
| M4 跳过 | 运行 `run` 时输入银行流水 CSV 路径（目录或单个文件均可），或放入 `data/raw/` 后回车使用默认目录 |
| 429 限流 | SDK 自动指数退避重试，无需处理；如持续失败检查 API Key 配额 |
