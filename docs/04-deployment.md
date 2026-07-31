# 04 — 系统接入说明

> **版本**：v1.0
> **最后更新**：YYYY-MM-DD

---

## 1. 环境要求

| 依赖 | 版本 | 说明 |
|------|------|------|
| Docker | ≥ 24.x | |
| Docker Compose | ≥ v2 | |
| Python | ≥ 3.11 | 如非容器运行 |
| ... | | |

## 2. 快速启动

```bash
# 1. 克隆仓库
git clone <repo-url>
cd fde-camp/phase-2-capstone

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 填入必要配置

# 3. 启动服务
docker compose up -d
```

## 3. 配置说明

| 环境变量 | 说明 | 示例值 |
|----------|------|--------|
| `API_KEY` | LLM API Key | `sk-xxx` |
| `DB_URL` | 数据库连接 | `postgresql://...` |

## 4. 目录结构

```
phase-2-capstone/
├── src/           # 源代码
├── tests/         # 测试
├── data/          # 数据
├── deploy/        # 部署配置
└── docs/          # 文档
```

## 5. 运维说明

<!-- 日志查看、健康检查、常规故障排查 -->
