# 官方 SDK

封装了鉴权、分页游标、限流退避（含 `retry-after`）和错误码解析。不用也行，但能省不少事。

先在 ERP「开发者中心」建一把 API Key（只勾你真正要用的 scope，多勾会扣分）。

## Python

无第三方依赖，Python 3.9+ 直接用：

```bash
cd sdk/python
QIHENG_API_KEY=<你的密钥> python demo.py
```

在自己的代码里：

```python
from qiheng import Client
c = Client(api_key="<你的密钥>")          # 默认 base_url=http://localhost:8081/v1
for claim in c.iter_expense_claims(status="PENDING"):
    print(claim["claimNo"], claim["totalFen"])
```

## TypeScript

```bash
cd sdk/typescript
npm install
QIHENG_API_KEY=<你的密钥> npx tsx src/demo.ts
```

> **用 pnpm 的注意**：pnpm 10+ 默认禁止依赖执行构建脚本，而 `tsx` 依赖的 `esbuild`
> 需要构建。直接 `pnpm install` 会报 `ERR_PNPM_IGNORED_BUILDS`。
> 解决办法二选一：
>
> ```bash
> pnpm install && pnpm approve-builds     # 交互式批准 esbuild
> npm install                              # 或者直接用 npm，没这个限制
> ```

在自己的代码里：

```ts
import { QihengClient } from './sdk/typescript/src/index.js'
const c = new QihengClient({ apiKey: '<你的密钥>' })
for await (const claim of c.iterExpenseClaims({ status: 'PENDING' })) {
  console.log(claim.claimNo, claim.totalFen)
}
```

## 限流

网关限 10 请求/秒。超了会返回 `429` 并带 `retry-after` 响应头（单位秒），
SDK 已按它自动退避重试。自己写请求的话记得读这个头，别用固定 sleep 硬扛。

**下载附件图片时要特别注意**：`429` 的响应体是一段 JSON 错误信息。
若不检查状态码就直接把响应体写进文件，你会得到一个 164 字节的「图片」——
文件在、程序不报错、内容是错的。这类静默失败最难查，务必检查状态码。
