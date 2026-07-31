/**
 * SDK 冒烟示例：走一遍 M2 主线的最小闭环。
 *
 * 这段代码本身就是脚手架——把它跑通，剩下的就是把「判断逻辑」补进去。
 *
 * 跑法：QIHENG_API_KEY=qh_live_xxx pnpm --filter @qiheng/sdk demo
 */

import { QihengClient, QihengError, toYuan } from './index.js'

const apiKey = process.env.QIHENG_API_KEY
if (!apiKey) {
  console.error('请先设置 QIHENG_API_KEY（在 ERP 开发者中心创建）')
  process.exit(1)
}

const qh = new QihengClient({ apiKey, baseUrl: process.env.QIHENG_BASE_URL })

try {
  // 0. 先确认拿到了哪些权限，比事后猜 403 快得多
  const me = await qh.me()
  console.log(`\n密钥「${me.name}」已授权：${me.scopes.join(', ')}\n`)

  // 1. 拉全部待审单（SDK 自动翻页 + 429 退避）
  const claims = []
  for await (const c of qh.expenseClaims.iterate({ status: 'PENDING' })) claims.push(c)
  console.log(`待审池 ${claims.length} 单，合计 ¥${toYuan(claims.reduce((s, c) => s + c.totalFen, 0))}`)

  // 2. 取一单的完整信息
  const target = claims[0]!
  const detail = await qh.expenseClaims.get(target.id)
  console.log(`\n${detail.claimNo}　${detail.employeeName}（${detail.jobLevel}）　${detail.title}`)
  if (detail.trip) console.log(`  出差：${detail.trip.city}　${detail.trip.nights} 晚`)
  for (const l of detail.lines) {
    console.log(`  行${l.lineNo} ${l.expenseType.padEnd(16)} ¥${l.amount.padStart(10)}　${l.description}`)
    if (l.invoice) console.log(`        票据 ${l.invoice.invoiceCode}/${l.invoice.invoiceNo}　抬头「${l.invoice.buyer.name}」`)
    if (l.attachment?.contentUrl) console.log(`        图片 ${l.attachment.fileName}（${l.attachment.mimeType}）`)
  }

  // 3. 查审批记录——超标是否合规全看这里有没有特批
  const approvals = await qh.approvals.forClaim(target.id)
  console.log(`\n审批记录 ${approvals.data.length} 条：`)
  for (const a of approvals.data) {
    console.log(`  [${a.action}] ${a.approverName}${a.comment ? `：${a.comment}` : ''}`)
  }
  const special = approvals.data.find((a) => a.action === 'SPECIAL_APPROVE')
  if (special) console.log('  ⚠ 本单持有事前特批，超标不应判为违规')

  // 4. 取判定依据：差旅标准
  const std = await qh.masterData.travelStandards()
  const match = std.data.find((s) => s.jobLevel === detail.jobLevel)
  if (match) console.log(`\n该职级住宿标准（一类地区）：¥${match.hotelCapPerNight}/晚`)

  // 5. 回写审核意见（不会改变单据状态，仍需人工复核）
  const r = await qh.expenseClaims.review(target.id, {
    result: 'FLAG',
    reasons: ['SDK 示例：此处应填入你的判定理由'],
    evidence: [{ type: 'policy', ref: '费用报销管理办法 v3.2 第 5 条' }],
    confidence: 0.5,
  })
  console.log(`\n回写成功：${r.note}`)
  console.log(`单据状态仍为 ${r.claimStatus}\n`)
} catch (e) {
  if (e instanceof QihengError) {
    console.error(`\n✗ [${e.code}] ${e.message}`)
    if (e.missingScope) console.error(`  缺少权限：${e.missingScope}　请到开发者中心补充授权`)
    if (e.requestId) console.error(`  requestId：${e.requestId}（可在开发者中心的调用日志里查到）`)
    process.exit(1)
  }
  throw e
}
