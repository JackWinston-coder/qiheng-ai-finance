/**
 * 启衡精密开放平台 · 官方 TypeScript SDK
 *
 * 帮你省掉三件重复劳动，这三件都是真实集成里必然踩的：
 *   1. 429 限流的退避重试（平台限每个 Key 每秒 10 次）
 *   2. 游标分页的翻页循环（用 for await 直接遍历全量）
 *   3. 统一错误结构的解析（拿到 code 而不是自己 parse JSON）
 *
 * 用法：
 *   const qh = new QihengClient({ apiKey: 'qh_live_...' })
 *   for await (const claim of qh.expenseClaims.iterate({ status: 'PENDING' })) { ... }
 */

export interface ClientOptions {
  apiKey: string
  /** 默认 http://localhost:8081 */
  baseUrl?: string
  /** 429 最大重试次数，默认 5 */
  maxRetries?: number
  /** 单请求超时毫秒，默认 30000 */
  timeoutMs?: number
}

export type ErrorCode =
  | 'unauthorized' | 'invalid_api_key' | 'insufficient_scope'
  | 'not_found' | 'validation_error' | 'rate_limited' | 'internal_error'

/** 平台返回的结构化错误。按 code 分支处理，别去 match 错误文案。 */
export class QihengError extends Error {
  constructor(
    readonly code: ErrorCode | string,
    message: string,
    readonly status: number,
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'QihengError'
  }

  /** 缺权限时，details.required 会告诉你差哪个 scope */
  get missingScope(): string | undefined {
    return (this.details as { required?: string } | undefined)?.required
  }
}

export interface Page<T> {
  data: T[]
  hasMore: boolean
  nextCursor: string | null
}

export interface Money {
  /** 元，字符串形式，如 "1234.56" */
  amount: string
  /** 分，整数。**做计算请用这个**，避免浮点误差 */
  amountFen: number
}

export interface ExpenseClaimSummary {
  id: string
  claimNo: string
  employeeId: string
  employeeName: string | null
  jobLevel: string | null
  departmentId: string
  departmentName: string | null
  claimType: 'TRAVEL' | 'DAILY' | 'ENTERTAIN' | 'OTHER'
  title: string
  status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID'
  submittedAt: string
  periodMonth: string
  total: string
  totalFen: number
  currency: string
  lineCount?: number
}

export interface Invoice {
  id: string
  type: 'SALES_OUTPUT' | 'PURCHASE_INPUT' | 'EXPENSE'
  invoiceKind: string
  invoiceCode: string
  invoiceNo: string
  issuedOn: string
  buyer: { name: string; taxNo: string | null }
  seller: { name: string; taxNo: string | null }
  amountExclTax: string
  amountExclTaxFen: number
  taxRate: number
  tax: string
  taxFen: number
  total: string
  totalFen: number
}

export interface Attachment {
  id: string
  fileName: string
  mimeType: string
  byteSize: number | null
  /** false 表示票据仍在旧档案系统，无法下载原图 */
  migrated: boolean
  contentUrl: string | null
}

export interface ExpenseClaimLine {
  id: string
  lineNo: number
  expenseType: string
  occurredOn: string
  amount: string
  amountFen: number
  description: string
  glAccount: { id: string; code: string; name: string } | null
  invoice: Invoice | null
  attachment: Attachment | null
}

export interface ExpenseClaimDetail extends ExpenseClaimSummary {
  purpose: string
  trip: { city: string | null; startOn: string | null; endOn: string | null; nights: number | null } | null
  lines: ExpenseClaimLine[]
}

export interface Approval {
  id: string
  refType: string
  refId: string
  step: number
  approverId: string
  approverName: string | null
  /** SUBMIT 提交 / APPROVE 同意 / REJECT 驳回 / SPECIAL_APPROVE 特批 */
  action: 'SUBMIT' | 'APPROVE' | 'REJECT' | 'SPECIAL_APPROVE'
  comment: string | null
  actedAt: string
}

export interface TravelStandard {
  id: string
  jobLevel: string
  cityTier: string
  hotelCapPerNight: string
  hotelCapPerNightFen: number
  mealAllowancePerDay: string
  mealAllowancePerDayFen: number
  cityTransportPerDay: string
  cityTransportPerDayFen: number
  longDistanceClass: string
}

export interface Receivable {
  id: string
  customerId: string
  customerName: string | null
  invoiceNo: string | null
  issuedOn: string
  dueOn: string
  amount: string
  amountFen: number
  outstanding: string
  outstandingFen: number
  status: string
}

export interface ReviewInput {
  result: 'APPROVE' | 'REJECT' | 'FLAG'
  reasons: string[]
  evidence?: unknown[]
  confidence?: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class QihengClient {
  private readonly baseUrl: string
  private readonly maxRetries: number
  private readonly timeoutMs: number

  constructor(private readonly opts: ClientOptions) {
    if (!opts.apiKey) throw new Error('缺少 apiKey。请在 ERP「开发者中心」创建。')
    this.baseUrl = (opts.baseUrl ?? 'http://localhost:8081').replace(/\/$/, '')
    this.maxRetries = opts.maxRetries ?? 5
    this.timeoutMs = opts.timeoutMs ?? 30000
  }

  /**
   * 底层请求。429 自动退避重试——平台限每秒 10 次，
   * 批量跑 300 单时不做退避必然被限流打断。
   */
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let lastErr: QihengError | undefined

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
      let res: Response
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          ...init,
          signal: ctrl.signal,
          headers: {
            'X-Api-Key': this.opts.apiKey,
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...init.headers,
          },
        })
      } finally {
        clearTimeout(timer)
      }

      if (res.ok) {
        const ct = res.headers.get('content-type') ?? ''
        return (ct.includes('application/json') ? await res.json() : await res.arrayBuffer()) as T
      }

      const body = (await res.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string; details?: unknown }
        requestId?: string
      }
      lastErr = new QihengError(
        body.error?.code ?? 'unknown',
        body.error?.message ?? `HTTP ${res.status}`,
        res.status,
        body.requestId,
        body.error?.details,
      )

      // 只有限流值得重试；权限、参数错误重试多少次都是一样的结果
      if (res.status !== 429 || attempt === this.maxRetries) throw lastErr
      const retryAfter = Number(res.headers.get('retry-after') ?? 1)
      await sleep(Math.max(retryAfter * 1000, 200 * 2 ** attempt))
    }
    throw lastErr ?? new QihengError('internal_error', '请求失败', 500)
  }

  private qs(params: Record<string, string | number | undefined>): string {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') p.set(k, String(v))
    }
    const s = p.toString()
    return s ? `?${s}` : ''
  }

  /** 把游标分页包成异步迭代器，调用方不必自己写翻页循环 */
  private async *paginate<T>(path: string, params: Record<string, string | number | undefined>): AsyncGenerator<T> {
    let cursor: string | undefined
    for (;;) {
      const page = await this.request<Page<T>>(`${path}${this.qs({ ...params, cursor })}`)
      for (const item of page.data) yield item
      if (!page.hasMore || !page.nextCursor) return
      cursor = page.nextCursor
    }
  }

  /** 当前 Key 的权限，排障时先看这个 */
  me() {
    return this.request<{ apiKeyId: string; name: string; scopes: string[]; allScopes: string[] }>('/v1/me')
  }

  readonly expenseClaims = {
    list: (params: { status?: string; period?: string; employeeId?: string; limit?: number; cursor?: string } = {}) =>
      this.request<Page<ExpenseClaimSummary>>(`/v1/expense-claims${this.qs(params)}`),

    /** 自动翻页遍历全部符合条件的报销单 */
    iterate: (params: { status?: string; period?: string; employeeId?: string; limit?: number } = {}) =>
      this.paginate<ExpenseClaimSummary>('/v1/expense-claims', { limit: 100, ...params }),

    get: (id: string) => this.request<ExpenseClaimDetail>(`/v1/expense-claims/${id}`),

    /**
     * 回写 AI 审核意见。
     * 注意：本接口**不会改变单据状态**，最终放行必须由人操作——这是甲方的硬约束。
     */
    review: (id: string, input: ReviewInput) =>
      this.request<{ id: string; note: string; claimStatus: string }>(
        `/v1/expense-claims/${id}/review`,
        { method: 'POST', body: JSON.stringify(input) },
      ),

    reviews: (id: string) => this.request<{ data: unknown[] }>(`/v1/expense-claims/${id}/reviews`),
  }

  readonly approvals = {
    /** 按单据查审批记录。超标是否合规，取决于这里有没有 SPECIAL_APPROVE。 */
    forClaim: (claimId: string) =>
      this.request<Page<Approval>>(`/v1/approvals${this.qs({ refId: claimId, limit: 100 })}`),
    iterate: (params: { refType?: string; refId?: string; action?: string } = {}) =>
      this.paginate<Approval>('/v1/approvals', { limit: 100, ...params }),
  }

  readonly attachments = {
    get: (id: string) => this.request<Attachment>(`/v1/attachments/${id}`),
    /** 下载票据原图，返回二进制。未迁移的历史附件会抛 not_found。 */
    content: (id: string) => this.request<ArrayBuffer>(`/v1/attachments/${id}/content`),
  }

  readonly invoices = {
    iterate: (params: { type?: string; invoiceNo?: string; sellerName?: string; from?: string; to?: string } = {}) =>
      this.paginate<Invoice>('/v1/invoices', { limit: 200, ...params }),
    list: (params: Record<string, string | number | undefined> = {}) =>
      this.request<Page<Invoice>>(`/v1/invoices${this.qs(params)}`),
  }

  readonly receivables = {
    iterate: (params: { status?: string; customerId?: string } = {}) =>
      this.paginate<Receivable>('/v1/receivables', { limit: 200, ...params }),
  }

  readonly masterData = {
    travelStandards: () => this.request<{ data: TravelStandard[] }>('/v1/travel-standards'),
    cities: () => this.request<{ data: { name: string; tier: string }[] }>('/v1/cities'),
    employees: (params: { departmentId?: string } = {}) =>
      this.paginate<{ id: string; name: string; jobLevel: string; departmentName: string | null }>(
        '/v1/employees', { limit: 200, ...params },
      ),
    departments: () => this.request<{ data: { id: string; code: string; name: string }[] }>('/v1/departments'),
    customers: (params: { name?: string } = {}) =>
      this.paginate<{ id: string; name: string; taxNo: string }>('/v1/customers', { limit: 200, ...params }),
    vendors: (params: { name?: string; category?: string } = {}) =>
      this.paginate<{ id: string; name: string; taxNo: string; category: string }>('/v1/vendors', { limit: 200, ...params }),
  }
}

/** 分 → 元字符串，避免自己写浮点换算 */
export const toYuan = (fen: number): string => {
  const sign = fen < 0 ? '-' : ''
  const abs = Math.abs(fen)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}
