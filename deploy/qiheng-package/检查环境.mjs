#!/usr/bin/env node
/**
 * 部署自检。
 *
 * 8000 人规模下无法做一对一支持，学员卡住时必须能自己拿到明确的诊断结论。
 * 每一项失败都直接给出「怎么办」，而不是只报一个错误码。
 *
 * 用法：node 检查环境.mjs
 */

import { execSync } from 'node:child_process'
import { platform, arch, totalmem } from 'node:os'

const C = { ok: '\x1b[32m', bad: '\x1b[31m', warn: '\x1b[33m', dim: '\x1b[90m', off: '\x1b[0m' }
let failed = 0
let warned = 0

const ok = (t, d = '') => console.log(`  ${C.ok}✓${C.off} ${t}${d ? `　${C.dim}${d}${C.off}` : ''}`)
const bad = (t, how) => { failed++; console.log(`  ${C.bad}✗${C.off} ${t}\n    ${C.warn}怎么办：${how}${C.off}`) }
const warn = (t, how) => { warned++; console.log(`  ${C.warn}!${C.off} ${t}\n    ${C.dim}${how}${C.off}`) }

const sh = (cmd) => {
  try { return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
  catch { return null }
}

console.log('\n启衡精密 · 环境自检\n')

// ---------------------------------------------------------------------------
console.log('系统')
const isWin = platform() === 'win32'
const memGB = totalmem() / 1024 ** 3
ok('操作系统', `${platform()} / ${arch()}`)

if (memGB < 7.5) {
  bad(`内存 ${memGB.toFixed(1)} GB，低于 8 GB 要求`,
    '关闭其他占内存的程序再试。Windows 上还可在 %UserProfile%\\.wslconfig 里限制 WSL2 内存后重启 WSL。')
} else {
  ok('内存', `${memGB.toFixed(1)} GB`)
}

// ---------------------------------------------------------------------------
console.log('\nDocker')
const dockerVer = sh('docker --version')
if (!dockerVer) {
  bad('未检测到 Docker',
    '请安装 Docker Desktop：https://www.docker.com/products/docker-desktop/' +
    (isWin ? '\n    Windows 安装时务必勾选 "Use WSL 2 based engine"。' : ''))
} else {
  ok('Docker 已安装', dockerVer.replace('Docker version ', ''))

  const info = sh('docker info --format "{{.ServerVersion}}|{{.Architecture}}|{{.MemTotal}}"')
  if (!info) {
    bad('Docker 已安装但引擎未运行',
      isWin
        ? '打开 Docker Desktop 等待左下角变绿；若提示 WSL2 未启用，按提示安装 WSL2 后重启电脑。'
        : '打开 Docker Desktop，等待左下角状态变绿后重试。')
  } else {
    const [ver, dArch, dMem] = info.split('|')
    ok('Docker 引擎运行中', `v${ver} / ${dArch}`)

    const dMemGB = Number(dMem) / 1024 ** 3
    if (dMemGB > 0 && dMemGB < 3.5) {
      warn(`Docker 可用内存仅 ${dMemGB.toFixed(1)} GB`,
        'Docker Desktop → Settings → Resources 把 Memory 调到 4 GB 以上，否则容器可能被强制结束。')
    } else if (dMemGB > 0) {
      ok('Docker 可用内存', `${dMemGB.toFixed(1)} GB`)
    }

    // 架构匹配：Windows/Intel 机器拉到 arm64 镜像会跑得极慢甚至起不来
    const hostArm = arch() === 'arm64'
    const dockerArm = String(dArch).includes('arm') || String(dArch).includes('aarch')
    if (hostArm !== dockerArm) {
      warn('Docker 架构与本机不一致', '拉取镜像时请确认取到与本机架构一致的版本。')
    }
  }
}

// ---------------------------------------------------------------------------
// 先判断端口上跑的是不是我们自己的服务。
// 容器正常启动后端口本来就被占用，若一律报错，学员部署成功反而会看到「有 2 项必须解决」——
// 8000 人规模下这种误报会直接变成答疑区的噪音。
console.log('\n服务与端口')
const erpAlive = sh('curl -s -m 3 -o /dev/null -w "%{http_code}" http://localhost:8080/login') === '200'
const gwHealth = sh('curl -s -m 3 http://localhost:8081/health') ?? ''
const gwAlive = gwHealth.includes('"status":"ok"')

if (erpAlive && gwAlive) {
  ok('环境已在运行', 'ERP 与开放平台均正常响应')
} else {
  for (const [port, name, alive] of [[8080, 'ERP 门户', erpAlive], [8081, '开放平台', gwAlive]]) {
    if (alive) { ok(`${name}（${port}）正常`); continue }
    // 必须只看**监听**状态。
    // 原来写的是 `lsof -ti:8080`，它会把 TIME_WAIT / ESTABLISHED 的客户端连接
    // 也算进来——学员刚用浏览器点过 localhost:8080，容器一停，残留连接就让脚本
    // 报「端口被其他程序占用」，还建议他「先结束占用该端口的程序」。
    // 那个进程根本不存在，学员会在 lsof / 任务管理器里白找一圈然后来提工单。
    // 而这个脚本正是文档反复推荐的「起不来先跑它」的第一救助手段。
    const used = isWin
      ? sh(`netstat -ano | findstr :${port} | findstr LISTENING`)
      : sh(`lsof -ti:${port} -sTCP:LISTEN`)
    if (used) {
      bad(`端口 ${port} 被其他程序占用（${name}未响应）`,
        `先结束占用该端口的程序，或换端口启动：\n` +
        `    docker run -p 9080:8080 -p 9081:8081 ...  然后访问 localhost:9080`)
    } else {
      warn(`端口 ${port} 空闲，${name}尚未启动`, '容器还没跑起来，或启动中（约需 20 秒）。')
    }
  }
}

// ---------------------------------------------------------------------------
console.log('\n环境镜像')
const img = sh('docker images qiheng-env --format "{{.Tag}} {{.Size}}"')
if (!img) {
  // 8000 人自助部署，提示里必须是能直接复制粘贴的完整命令。
  // 留 <发放的镜像地址> 这种占位符，等于把学员推回答疑区问地址。
  // 优先推离线包：在线仓库是免费个人版，高峰期不保障带宽。
  // 把「拉不动很正常，用离线包」写在提示里，比事后在答疑区解释一万遍便宜。
  warn('尚未导入环境镜像',
    `推荐用学员包里自带的离线镜像（注意架构后缀不能省）：\n` +
    `      docker load -i qiheng-env-1.0-${arch() === 'arm64' ? 'arm64' : 'amd64'}.tar.gz\n` +
    `    也可在线拉取（自动匹配架构；个人版仓库无带宽保障，慢或失败属正常，回落用离线包）：\n` +
    `      docker pull crpi-bo93mq3uwzru05pu.cn-shanghai.personal.cr.aliyuncs.com/wangnov/qiheng-env:1.0\n` +
    `      docker pull ghcr.io/wangnov/qiheng-env:1.0`)
} else {
  ok('镜像已就绪', img.split('\n')[0])
}

const running = sh('docker ps --format "{{.Names}}\t{{.Image}}" | grep qiheng-env')
if (running && !(erpAlive && gwAlive)) {
  warn('容器在运行但接口尚未就绪', '启动约需 20 秒，请稍候重试；仍失败请看 docker logs <容器名>。')
}

// ---------------------------------------------------------------------------
console.log('\nNode.js（用于运行提交校验器）')
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor < 18) {
  bad(`Node.js 版本过低（${process.versions.node}）`, '请升级到 Node.js 18 以上：https://nodejs.org/')
} else {
  ok('Node.js', `v${process.versions.node}`)
}

// ---------------------------------------------------------------------------
console.log('')
if (failed === 0 && warned === 0) {
  console.log(`${C.ok}环境检查全部通过，可以开始了。${C.off}\n`)
  console.log(`  ERP 门户    http://localhost:8080　（consultant / qiheng@2026）`)
  console.log(`  开放平台    http://localhost:8081/v1`)
  console.log(`  接口文档    http://localhost:8081/docs\n`)
} else if (failed === 0) {
  console.log(`${C.warn}有 ${warned} 项提示，但不影响使用。${C.off}\n`)
} else {
  console.log(`${C.bad}有 ${failed} 项必须解决${warned ? `，另有 ${warned} 项提示` : ''}。按上面的「怎么办」逐条处理后重新运行本脚本。${C.off}\n`)
  console.log(`${C.dim}仍未解决？把本脚本的完整输出贴到答疑区，助教能据此定位问题。${C.off}\n`)
  process.exit(1)
}
