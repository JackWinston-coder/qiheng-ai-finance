# 04 — 系统接入说明

> **版本**：v2.0
> **最后更新**：2026-08-02
> **负责人**：ocean
> **变更说明（v2.0）**：交付形态从 CLI 工具升级为 Docker Compose 编排的 4 进程 Web 应用，本文档重写部署、配置、运维流程。v1.x CLI 形态见 Git 历史。

---

## 1. 环境要求

### 1.1 硬件最低配置

| 资源 | 最低 | 推荐 |
|------|------|------|
| CPU | 2 核 | 4 核 |
| 内存 | 4 GB | 8 GB |
| 磁盘 | 10 GB（含 ERP 镜像） | 20 GB |

### 1.2 软件依赖

| 依赖 | 版本 | 说明 |
|------|------|------|
| Docker | ≥ 24.x | 运行 4 个服务容器 |
| Docker Compose | ≥ v2 | 服务编排（`docker compose` 命令） |
| ERP 镜像 | `qiheng-env:1.0-amd64` | 启衡 ERP Docker 镜像，需提前 `docker load` 加载到本地 |
| LLM API Key | — | Anthropic Claude 或 OpenAI 兼容协议（DeepSeek、通义千问、GLM 等） |
| 浏览器 | 现代浏览器 | Chrome / Edge / Firefox（ES2020+ 支持） |

> 无需本机安装 Node.js / Python — 所有运行时已在容器内。

### 1.3 网络端口

| 端口 | 服务 | 用途 |
|------|------|------|
| 3000 | web | 浏览器访问入口（周晓/沈一鸣登录使用） |
| 3001 | worker | PgBoss 消费者进程（无需用户直接访问） |
| 5432 | postgres | PostgreSQL 16（无需用户直接访问） |
| 8080 | qiheng ERP 门户 | 浏览器访问 ERP 复核界面 |
| 8081 | qiheng 开放平台 | API 调用入口（web/worker 内部调用） |

> 部署前请确认 3000 / 8080 / 8081 三个端口未被占用。3001 / 5432 仅供容器间通信，可不对外暴露。

---

## 2. 快速启动

### 2.1 前置：加载 ERP 镜像

首次部署需加载启衡 ERP 镜像（学员包提供）：

```bash
docker load -i qiheng-env-1.0-amd64.tar.gz
# 验证
docker images | grep qiheng-env
```

> 镜像只需加载一次，后续 `docker compose up` 会自动复用。

### 2.2 三步部署

```bash
# 1. 克隆仓库
git clone https://github.com/JackWinston-coder/qiheng-ai-finance.git
cd qiheng-ai-finance

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 填入：
#   LLM_API_KEY       — LLM 服务密钥
#   QIHENG_API_KEY    — ERP 开放平台密钥（见 §3.2 创建步骤）
#   其余项使用默认值即可

# 3. 一键启动
docker compose up -d
```

### 2.3 首次启动验证

```bash
# 查看服务状态
docker compose ps

# 健康检查（web 容器内置）
curl http://localhost:3000/api/health
# 期望返回：{ "status":"ok", "checks":{ "db":"ok", "worker":"ok", "erp":"ok" }, ... }
```

四个容器状态应为 `Up`，其中 `postgres` 显示 `(healthy)`，`web` 显示 `(healthy)`。

### 2.4 浏览器访问

```
http://localhost:3000
```

**首次登录流程**：

1. 用初始账号登录 → 自动重定向到 `/login`
2. 因 `must_change_password=TRUE` 强制改密 → 重定向到 `/change-password`
3. 改密后跳 `/settings` 配置 LLM/ERP API Key（若 .env 已配好可跳过）
4. 进入 `/`（报销单列表），开始使用

| 账号 | 初始密码（首次登录强制改） | 角色 |
|------|---------------------------|------|
| `zhouxiao` | `qiheng@2026` | 周晓（费用会计，唯一真实使用者） |
| `shenYiming` | `shen@2026` | 沈一鸣（财务总监，决策者） |

> 初始账号由 [db/seed.sql](../db/seed.sql) 在 postgres 容器首次启动时自动创建，bcrypt hash 内置，无需手动初始化。

---

## 3. 配置说明

### 3.1 环境变量（.env）

配置文件位于项目根目录 `.env`，由 web 和 worker 共享读取。

#### 用户可配置项（前端 `/settings` 页可改，热生效）

| 变量 | 说明 | 示例 |
|------|------|------|
| `LLM_API_KEY` | LLM 服务密钥 | `sk-ant-xxx` / `sk-xxx` |
| `QIHENG_API_KEY` | ERP 开放平台密钥（7 个 scope） | `qh_live_xxx` |
| `LLM_MODEL` | 使用的模型名 | `claude-sonnet-5-20251001` / `qwen3.6-35b-a3b` |

> 这三项在 `/settings` 页修改后写入 `.env`，worker 通过 fs.readFile 直接读取实现热加载，无需重启。

#### IT 部署配置项（仅 .env 修改，需重启 worker 生效）

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `LLM_PROVIDER` | LLM 服务商：`anthropic` / `openai` | `anthropic` |
| `LLM_BASE_URL` | LLM API 基址 | `https://api.anthropic.com` |
| `LLM_PROVIDER_MODE` | 调用模式：`json`（默认稳妥）/ `tools`（function calling）/ `auto`（按模型名判定） | `json` |
| `QIHENG_BASE_URL` | ERP 开放平台 API 地址（后端调用） | `http://qiheng:8081` |
| `ERP_PORTAL_URL` | ERP 门户 Web 地址（浏览器跳转用） | `http://localhost:8080` |
| `M2_CONCURRENCY` | M2 审核并发数（受 LLM 限流影响） | `5` |
| `POSTGRES_PASSWORD` | PostgreSQL 密码 | `qiheng@2026` |
| `DATABASE_URL` | PG 连接串 | `postgresql://qiheng:qiheng@2026@postgres:5432/qiheng_web` |

#### 远程 ERP 部署（ERP 不在本机 Docker）

注释掉 `docker-compose.yml` 中的 `qiheng` 段，并在 `.env` 中改为远程地址：

```env
QIHENG_BASE_URL=http://<远程服务器IP>:8081
ERP_PORTAL_URL=http://<远程服务器IP>:8080
```

### 3.2 创建 ERP API Key

1. 浏览器访问 `http://localhost:8080`，用 `consultant` / `qiheng@2026` 登录 ERP 门户
2. 进入「开发者中心」→「创建 API Key」
3. 勾选以下 **7 个权限**（最小权限原则，多申请会扣分）：

| Scope | 用途 |
|-------|------|
| `expense:read` | 读取报销单列表与详情 |
| `expense:review` | 回写审核意见（M2 核心） |
| `approval:read` | 查询特批记录（陷阱单识别） |
| `attachment:read` | 下载票据影像附件 |
| `invoice:read` | 读取发票台账（M3 全量稽核） |
| `master-data:read` | 读取差旅标准等主数据 |
| `receivable:read` | 读取应收账款（M4 银行对账） |

4. 复制生成的 Key（格式 `qh_live_xxx`），填入 `.env` 的 `QIHENG_API_KEY`

---

## 4. 服务架构

### 4.1 进程拓扑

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

### 4.2 镜像构建

两个自定义镜像均采用多阶段构建，国内镜像源加速：

| 镜像 | Dockerfile | 构建产物 | 大小 |
|------|-----------|----------|------|
| `qiheng-ai-finance-web` | [Dockerfile.web](../Dockerfile.web) | Next.js standalone + .next 静态产物 | ~280 MB |
| `qiheng-ai-finance-worker` | [Dockerfile.worker](../Dockerfile.worker) | Node + tsx 运行时 + src/ 判定逻辑 | ~220 MB |

镜像源加速配置：
- Alpine apk：`mirrors.aliyun.com`
- npm：`registry.npmmirror.com`

> 基础镜像 `node:20-alpine` / `postgres:16-alpine` 首次拉取可能较慢，建议在 Docker Desktop 设置中配置 registry mirror（如 `https://docker.m.daocloud.io`）。

### 4.3 数据持久化

| 卷 | 挂载点 | 用途 |
|----|--------|------|
| `pg_data`（Docker volume） | `/var/lib/postgresql/data` | PostgreSQL 数据文件 |
| `./data`（bind mount） | `/app/data` | 运行时数据（uploads / outputs / processed） |
| `./.env`（bind mount） | `/app/.env` | 配置文件（web 可写，worker 只读） |
| `./policy.yaml`（bind mount） | `/app/policy.yaml` | 制度规则配置（公司信息/税号/税率） |

---

## 5. 运维说明

### 5.1 常用命令

```bash
# 启动所有服务
docker compose up -d

# 查看服务状态
docker compose ps

# 查看 web 日志（最近 100 行）
docker compose logs -n 100 web

# 跟踪 worker 日志（实时）
docker compose logs -f worker

# 重启单个服务（改 .env 后生效 worker 改动需重启）
docker compose restart worker

# 停止所有服务（数据保留）
docker compose stop

# 停止并删除容器（数据卷 pg_data 保留）
docker compose down

# 彻底清空数据库（⚠️ 谨慎，会丢失账号和审核结果）
docker compose down -v
```

### 5.2 健康检查

web 容器内置健康检查端点：

```bash
curl http://localhost:3000/api/health
```

返回示例：

```json
{
  "status": "ok",
  "checks": {
    "db": "ok",
    "worker": "ok",
    "erp": "ok"
  },
  "timestamp": "2026-08-02T10:00:00.000Z"
}
```

任一检查项异常时，前端顶部会显示橙色告警条，提示具体故障服务。

### 5.3 常见问题排查

| 问题 | 可能原因 | 解决方案 |
|------|----------|----------|
| `docker compose up` 拉取镜像超时 | 基础镜像源慢 | Docker Desktop → Settings → Docker Engine 配置 `registry-mirrors: ["https://docker.m.daocloud.io"]` |
| web 健康检查返回 `db: fail` | postgres 未就绪 | `docker compose logs postgres` 排查；通常 30 秒内自动恢复 |
| web 健康检查返回 `erp: fail` | ERP 容器未启动 | `docker compose ps qiheng`；确认镜像已 `docker load` |
| web 健康检查返回 `worker: fail` | worker 崩溃或未启动 | `docker compose restart worker`；查看 `docker compose logs worker` |
| `/settings` 改 Key 后 worker 不生效 | worker 进程缓存 | `docker compose restart worker`（已知限制，见测试报告缺陷 #5） |
| `insufficient_scope` 错误 | ERP API Key 权限不全 | ERP 开发者中心重新创建 Key，勾选全部 7 个 scope |
| `ECONNREFUSED localhost:8081` | ERP 容器未启动 | `docker compose up -d qiheng`；检查 8081 端口占用 |
| OCR 报错或准确率低 | LLM API Key 失效或模型不支持多模态 | 检查 `LLM_API_KEY` 有效性；确认 `LLM_MODEL` 支持图片输入 |
| 429 限流 | LLM 服务限速 | SDK 自动指数退避重试；必要时调低 `M2_CONCURRENCY` |
| worker 任务永久 PENDING | worker 离线时任务堆积 | 重启 worker 后 `/api/health` 恢复，任务自动重新入队 |

### 5.4 数据备份

```bash
# 备份数据库（包含审核结果、账号、任务历史）
docker compose exec postgres pg_dump -U qiheng qiheng_web > backup_$(date +%Y%m%d).sql

# 恢复
docker compose exec -T postgres psql -U qiheng qiheng_web < backup_YYYYMMDD.sql
```

银行流水 CSV 和 submission 产物位于 `./data/` 目录，随项目目录一起备份即可。

### 5.5 升级与重建

修改 `web/` 或 `src/` 代码后需重建镜像：

```bash
docker compose up -d --build web worker
```

仅改 `policy.yaml` 或 `.env` 无需重建，重启 worker 即可：

```bash
docker compose restart worker
```

---

## 6. 目录结构

```
qiheng-ai-finance/
├── .env.example              # 环境变量模板
├── .env                      # 实际配置（不入 Git）
├── docker-compose.yml        # 4 服务编排
├── Dockerfile.web            # web 镜像构建
├── Dockerfile.worker         # worker 镜像构建
├── policy.yaml               # 制度规则配置（公司信息/税号/税率）
├── README.md                 # 项目说明
├── docs/                     # 交付文档（7 份）
├── db/                       # PostgreSQL schema + seed
│   ├── schema.sql            #   8 张业务表 DDL
│   └── seed.sql              #   2 个固定账号（首次启动自动执行）
├── src/                      # 判定逻辑核心（web/worker 共享）
├── web/                      # Next.js 14 Web 应用
├── worker/                   # 独立 worker 进程
├── libs/                     # 官方 SDK（TypeScript + Python）
├── tests/                    # 测试数据
├── deploy/                   # 部署工具 & PPT
└── data/                     # 运行时数据（不入 Git）
    ├── uploads/              #   Web 上传的银行流水 CSV
    ├── outputs/              #   submission_{jobId}.json 产物
    ├── raw/                  #   原始数据
    └── processed/            #   清洗后数据
```

---

## 7. 验收清单

部署完成后，按以下步骤验证系统可用性：

- [ ] `docker compose ps` 显示 4 个容器 Up，postgres 和 web 为 `(healthy)`
- [ ] `curl http://localhost:3000/api/health` 返回 `status: ok`
- [ ] 浏览器访问 `http://localhost:3000` 跳转到登录页
- [ ] 用 `zhouxiao` / `qiheng@2026` 登录，强制改密后进入主页
- [ ] `/settings` 页填入 LLM 和 ERP API Key，保存后无报错
- [ ] `/bulk-review` 页点击「全量审核」，跳转到任务详情页
- [ ] 任务详情页 SSE 实时显示进度（500ms 推送一次）
- [ ] 任务完成后，`/invoices` 和 `/bank` 页可查看 M3/M4 结果
- [ ] ERP 门户 `http://localhost:8080` 复核队列可见 300 单回写意见

全部通过即部署成功。
