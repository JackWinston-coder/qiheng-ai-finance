# 启衡精密 · 学员包

环境 seed：`qiheng-2026-v1`（填写 submission.json 时需要）

## 部署

三条通道任选其一，装好 Docker Desktop 之后都是两条命令的事。

**① 本包自带的离线镜像（最稳，不依赖网络）**

```bash
docker load -i qiheng-env-1.0-amd64.tar.gz
docker run -d --name qiheng -p 8080:8080 -p 8081:8081 qiheng-env:1.0
```

> **`--name qiheng` 不要省。** 之后一律用下面两条来停和起：
>
> ```bash
> docker stop qiheng     # 停
> docker start qiheng    # 再起，数据都还在
> ```
>
> 如果你再敲一次 `docker run`，Docker 会建一个**全新的容器**，
> 里面是一份干净的数据库——你建的 API Key 会报「已吊销」，
> 内部沟通的访谈记录也全没了。而访谈记录是要作为方案书附件交的。

导入前建议先比对校验和——下载不完整是最常见的故障：

```bash
shasum -a 256 -c 镜像校验和.txt
```

Windows PowerShell 用：`Get-FileHash .\qiheng-env-1.0-amd64.tar.gz -Algorithm SHA256`，与`镜像校验和.txt`里的值比对。

**② 直接拉镜像（不用下 460 MB 的包，会自动匹配架构）**

```bash
docker run -p 8080:8080 -p 8081:8081 ghcr.io/wangnov/qiheng-env:1.0
```

国内也可以试阿里云的：

```bash
docker run -p 8080:8080 -p 8081:8081 crpi-bo93mq3uwzru05pu.cn-shanghai.personal.cr.aliyuncs.com/wangnov/qiheng-env:1.0
```

> 阿里云那个是免费的个人版仓库，**没有带宽保障，开营高峰期可能很慢甚至拉不动**。
> 遇到这种情况**不是你的环境有问题**，换回 ① 的离线镜像即可，内容完全一样。

## 重新下载

学员包丢了或下坏了，两处任取其一，内容完全相同，都支持断点续传。

**首选 · GitHub Releases**（浏览器直接点即可）

https://github.com/Wangnov/qiheng-env-release/releases

**备用 · 直连下载**

```
https://dl.deltaecho.ai/qiheng-env-v1.0-windows-intel-mac.zip
https://dl.deltaecho.ai/qiheng-env-v1.0-apple-silicon-mac.zip
```

> ⚠️ **这个地址请务必用多线程下载工具**，别用浏览器直接点。
> 实测单线程约 80 KB/s（要一个多小时），32 线程能到 5.5 MB/s（一分多钟）——
> 差的不是带宽，是单连接被限速。用迅雷 / IDM / Motrix 都行，或者命令行：
>
> ```bash
> aria2c -x16 -s16 https://dl.deltaecho.ai/qiheng-env-v1.0-windows-intel-mac.zip
> ```

校验和：https://dl.deltaecho.ai/SHA256SUMS.txt

起不来先跑 `node 检查环境.mjs`，它会逐项诊断并直接给出处理办法。

| 入口 | 地址 |
|---|---|
| ERP 门户 | http://localhost:8080　账号 `consultant` / 密码 `qiheng@2026` |
| 开放平台 | http://localhost:8081/v1 |
| 接口文档 | http://localhost:8081/docs |

## 目录说明

| 目录 / 文件 | 说明 |
|---|---|
| `assignment/` | 项目背景书与提交格式说明，**先读这个** |
| `docs/` | 公司制度文档库 |
| `bank/` | 网银导出的银行流水（GBK 编码 CSV） |
| `public-sample-labels.json` | 30 单公开样例的标准答案，供你自建评测 |
| `sdk/` | 官方 SDK（TypeScript 与 Python），处理限流退避、分页、错误码 |
| `validate-submission.mjs` | 提交前的格式校验器 |
| `检查环境.mjs` | 部署自检：装不上或跑不起来时先运行它 |

## 部署遇到问题

```bash
node 检查环境.mjs
```

脚本会逐项检查 Docker、内存、端口、镜像，并对每个问题直接给出处理办法。

## 提交前

```bash
node validate-submission.mjs submission.json
```

必须无错误才能提交。正式评分使用另外 270 单隐藏评分集，其标准答案不会发放。
