/** OpenAI-compatible Provider — DeepSeek / OpenAI / 智谱 等兼容协议走 function calling
 *
 * 用法：LLM_PROVIDER=openai, 配置 LLM_API_KEY/LLM_BASE_URL/LLM_MODEL 即可。
 * 支持任何 OpenAI 兼容的视觉模型（如 glm-4.6v, glm-4v-flash, Qwen-VL 等）。
 * 内置退避重试（仅对 429/5xx 瞬时错误重试，最多 3 次，指数退避）。
 */

import OpenAI from "openai";
import type { LlmProvider } from "./provider.ts";
import type { OCExtraction } from "../types/models.ts";
import { computeOcrConfidence } from "../ocr.ts";

// ── 退避重试 — 仅用于瞬时错误 ────────────────────────────────────

const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 仅 429 (限流) 和 5xx (服务端瞬时故障) 值得重试 */
function isRetryable(status: number | undefined): boolean {
  return status === 429 || (status != null && status >= 500 && status < 600);
}

/** 判断是否为超时错误（OpenAI SDK 超时抛 APIUserAbortError，无 status；fetch 超时也可能抛普通 Error） */
function isTimeoutError(err: any): boolean {
  if (!err) return false;
  const msg = (err.message ?? "").toLowerCase();
  if (err.name === "APIUserAbortError") return true;
  return msg.includes("timeout") || msg.includes("timed out") || msg.includes("aborted");
}

// ── 提取字段 ────────────────────────────────────────────────

const SYSTEM_PROMPT = [
  "你是发票 OCR 助手。提取发票图片中的关键信息。",
  "",
  "要求：",
  "- 金额转为「分」：元×100 取整（如 1234.56→123456）",
  "- 日期 YYYY-MM-DD",
  "- 找不到的字段填 \"\"，不编造",
  "- 购买方名称和纳税人识别号必须逐字精确抄录图片原文",
].join("\n");

const FUNCTION_DEF = {
  name: "extract_invoice",
  description: "提取中国发票/收据中的关键票面字段",
  parameters: {
    type: "object" as const,
    properties: {
      buyer_name: { type: "string", description: "购买方名称" },
      buyer_tax_no: { type: "string", description: "购买方纳税人识别号" },
      total_fen: { type: "integer", description: "价税合计金额（分），元 × 100" },
      invoice_code: { type: "string", description: "发票代码" },
      invoice_no: { type: "string", description: "发票号码" },
      issued_on: { type: "string", description: "开票日期 YYYY-MM-DD" },
      confidence: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description: "你对本次提取结果的总体置信度：100=完全确定，0=纯猜测。基于图片清晰度、字迹可辨程度、水印/遮挡/破损等因素综合评估。",
      },
    },
    required: [
      "buyer_name", "buyer_tax_no", "total_fen",
      "invoice_code", "invoice_no", "issued_on", "confidence",
    ],
  },
};

// ── 图片格式映射 ────────────────────────────────────────────

function toDataUri(imageBytes: Buffer, mimeType: string): string {
  const mt = mimeType.startsWith("image/") ? mimeType : "image/jpeg";
  return `data:${mt};base64,${imageBytes.toString("base64")}`;
}

// ── 工具函数 ────────────────────────────────────────────────

interface RawInput {
  buyer_name?: string; buyer_tax_no?: string;
  total_fen?: number | string; invoice_code?: string;
  invoice_no?: string; issued_on?: string;
  confidence?: number;
}

function mapToExtraction(raw: RawInput, rawResponse: string): OCExtraction {
  // 过滤 LLM 返回的字面 "null" / "N/A" 字符串，规范化为真正 null
  const sanitizeName = (v: string | undefined): string | null => {
    if (!v || v === "" || v.toLowerCase() === "null" || v.toLowerCase() === "n/a" || v === "无") return null;
    return v;
  };
  const e: OCExtraction = {
    buyerName: sanitizeName(raw.buyer_name),
    buyerTaxNo: sanitizeName(raw.buyer_tax_no),
    totalFen: typeof raw.total_fen === "number" ? Math.round(raw.total_fen)
      : (typeof raw.total_fen === "string" && raw.total_fen.trim() !== "" ? Math.round(Number(raw.total_fen) || 0) : null),
    invoiceCode: raw.invoice_code && raw.invoice_code !== "" ? raw.invoice_code : null,
    invoiceNo: raw.invoice_no && raw.invoice_no !== "" ? raw.invoice_no : null,
    issuedOn: raw.issued_on && raw.issued_on !== "" ? raw.issued_on : null,
    confidence: 0,
    llmConfidence: typeof raw.confidence === "number" ? raw.confidence : undefined,
    rawResponse,
  };
  e.confidence = computeOcrConfidence(e).score;
  return e;
}

// ── JSON 模式 system prompt（useJsonMode=true 时使用）────────────────

const JSON_MODE_PROMPT = [
  "你是发票 OCR 助手。提取发票图片中的关键信息。",
  "",
  "要求：",
  "- 金额转为「分」：元×100 取整（如 1234.56→123456）",
  "- 日期 YYYY-MM-DD",
  "- 找不到的字段填 \"\"，不编造",
  "- 购买方名称和纳税人识别号必须逐字精确抄录图片原文",
  "",
  "你必须**只输出**以下 JSON 对象，不要输出任何其他文字、解释或 markdown 标记：",
  "{",
  '  "buyer_name": "购买方名称",',
  '  "buyer_tax_no": "购买方纳税人识别号",',
  '  "total_fen": 金额分整数,',
  '  "invoice_code": "发票代码",',
  '  "invoice_no": "发票号码",',
  '  "issued_on": "YYYY-MM-DD",',
  '  "confidence": 0-100',
  "}",
].join("\n");

// ── 清理 LLM 返回的 JSON ────────────────────────────────────

function cleanJson(text: string): string {
  // 去除 markdown fence
  let t = text.replace(/```(?:json)?\s*([\s\S]*?)```/, "$1").trim();
  // 去除 <｜end▁of▁thinking｜> 包裹
  const thinkEnd = t.indexOf("<｜end▁of▁thinking｜>");
  if (thinkEnd > 0) {
    t = t.slice(thinkEnd).replace(/^[^{]*/, "");
  }
  // 去除 "我将..." 等中文前缀，直接取 { 开始
  const braceIdx = t.indexOf("{");
  if (braceIdx > 0) t = t.slice(braceIdx);
  return t;
}

// ── 思考模型识别（auto 模式下判定走 JSON 还是 tools）──────────────────

function isThinkingModel(model: string): boolean {
  const m = model.toLowerCase();
  if (/qwen[-_]?3/.test(m)) return true;
  if (/deepseek[-_]?r/.test(m) || m.includes("deepseek-reasoner")) return true;
  if (/glm[-_]?4\.6v$/.test(m) || (/glm[-_]?4\.6/.test(m) && !m.includes("flash"))) return true;
  if (m.includes("glm-z1") || m.includes("reasoner") || m.includes("thinking")) return true;
  return false;
}

// ── Provider ────────────────────────────────────────────────

export interface OpenAiProviderOptions {
  apiKey: string;
  baseURL: string;
  model: string;
  providerLabel: string;
  /** 调用模式：json（默认，prompt 输出 JSON）/ tools（function calling）/ auto */
  mode?: "json" | "tools" | "auto";
}

export function createOpenAiProvider(opts: OpenAiProviderOptions): LlmProvider {
  // 超时 90s + 关闭 SDK 内置重试（由下方 MAX_RETRIES 逻辑自行重试，仅对瞬时错误重试）
  // 硅基流动 API 偶发 hang；Qwen3 reasoning 偶发较长，60s 边界超时，放宽到 90s
  const client = new OpenAI({
    apiKey: opts.apiKey,
    baseURL: opts.baseURL,
    timeout: 90_000,
    maxRetries: 0,
  });
  // json（默认）→ useJsonMode=true；tools → false；auto → 按模型名判定
  const useJsonMode = opts.mode === "tools" ? false
    : opts.mode === "auto" ? isThinkingModel(opts.model)
    : true;

  console.log(`[OCR] ${opts.model} → ${useJsonMode ? "JSON 模式" : "tools 模式"}`);

  return {
    provider: opts.providerLabel,
    model: opts.model,

    async extractInvoice(imageBytes, mimeType) {
      let lastErr = "";
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (attempt > 0) {
          const delay = Math.min(8000 * Math.pow(2, attempt - 1), 30000);
          console.warn(`[OCR] 第 ${attempt}/${MAX_RETRIES} 次重试, 等待 ${delay}ms...`);
          await sleep(delay);
        }
        try {
          const messages: any[] = [
            { role: "system", content: useJsonMode ? JSON_MODE_PROMPT : SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                {
                  type: "image_url",
                  image_url: { url: toDataUri(imageBytes, mimeType) },
                },
                { type: "text", text: useJsonMode ? "请输出JSON。" : "请提取这张发票/收据上的关键信息。" },
              ],
            },
          ];

          const params: any = {
            model: opts.model,
            // 固定 1024：思考模型在 token 配额充足时会进入 thinking 模式，
            // reasoning 占满 tokens 导致 content 为空。1024 配额下模型直接输出 JSON 到 content。
            max_tokens: 1024,
            // temperature=0：消除随机性，避免同一张发票识别出不同税号
            // （曾出现 91320594MA1TXXXX7Q 偶发识别为 XXXXXQ 导致误判 INVOICE_TAXNO_MISMATCH）
            temperature: 0,
            messages,
          };

          if (!useJsonMode) {
            params.tools = [{ type: "function", function: FUNCTION_DEF }];
            params.tool_choice = { type: "function", function: { name: "extract_invoice" } };
          }

          const res = await client.chat.completions.create(params);

          const rawJson = JSON.stringify(res);
          const choice = res.choices?.[0];
          const msg = choice?.message;
          const content = msg?.content ?? "";

          // JSON 模式：content 优先，为空时回退 reasoning_content（Qwen3.6-A3B 等 MoE 模型把结果放这里）
          if (useJsonMode) {
            const reasoning = (msg as any)?.reasoning_content as string | undefined;
            const candidates = [content, reasoning].filter((s): s is string => !!s && s.trim() !== "");
            for (const cand of candidates) {
              const cleaned = cleanJson(cand);
              if (!cleaned) continue;
              try {
                return mapToExtraction(JSON.parse(cleaned) as RawInput, rawJson);
              } catch { /* 尝试下一个候选 */ }
            }
            // content 和 reasoning 都没直接可解析的 JSON，尝试从 reasoning 末尾提取 {...} 片段
            // （思考模型常在 reasoning 里写出完整 JSON 但没复制到 content）
            if (reasoning) {
              const jsonMatch = reasoning.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                try {
                  return mapToExtraction(JSON.parse(jsonMatch[0]) as RawInput, rawJson);
                } catch { /* 片段也不完整 */ }
              }
            }
            lastErr = "JSON 解析失败: content 与 reasoning_content 均无有效 JSON";
            continue;
          }

          // tools 模式：优先 tool_calls
          const toolCalls = msg?.tool_calls;
          if (toolCalls?.length) {
            const tc = toolCalls[0] as any;
            if (tc.function?.name === "extract_invoice" && tc.function?.arguments) {
              try {
                const args = JSON.parse(tc.function.arguments);
                return mapToExtraction(args as RawInput, rawJson);
              } catch {
                // 千问偶有未转义换行导致 JSON 断裂，尝试修复：去掉裸换行
                const fixed = tc.function.arguments.replace(/\n/g, " ").replace(/\r/g, "");
                try {
                  const args = JSON.parse(fixed);
                  return mapToExtraction(args as RawInput, rawJson);
                } catch {
                  lastErr = "tool_calls JSON 解析失败: " + (tc.function.arguments as string).slice(0, 80);
                  continue;
                }
              }
            }
          }

          // 回退：从 content 解析 JSON (不管你是什么模型，有内容就尝试解析)
          if (content && content.trim()) {
            const cleaned = cleanJson(content);
            try {
              const parsed = JSON.parse(cleaned);
              return mapToExtraction(parsed as RawInput, rawJson);
            } catch { /* 不是 JSON，继续尝试下一个回退 */ }
          }

          // 推理模型回退：glm-4.6v 等 think/reasoning 模型 content 为空
          // 但 reasoning_content 里有内容 — 尝试从中提取 JSON
          const reasoning = (msg as any)?.reasoning_content as string | undefined;
          if (reasoning && reasoning.trim()) {
            const cleaned = cleanJson(reasoning);
            try {
              const parsed = JSON.parse(cleaned);
              return mapToExtraction(parsed as RawInput, rawJson);
            } catch { /* reasoning 里也没有 JSON */ }
          }

          // 工具调用 + content 都为空 + reasoning 也无 JSON
          // 这说明模型不支持 function calling（如 glm-4.6v 推理模型）
          // 这不是瞬时错误，不重试，直接返回失败
          if (!toolCalls?.length && !content.trim() && !reasoning?.trim()) {
            console.error(
              `[OCR] ${opts.model} 不支持 function calling（空响应，reasoning 占 ${(res.usage as any)?.completion_tokens_details?.reasoning_tokens ?? "?"} tokens）`,
            );
            console.error(`[OCR] 建议: 切换到 glm-4.6v-flash（已验证支持 tools），或设置 LLM_PROVIDER_MODE=json 使用 JSON 模式`);
            return {
              buyerName: null, buyerTaxNo: null, totalFen: null,
              invoiceCode: null, invoiceNo: null, issuedOn: null,
              confidence: 0,
              rawResponse: `模型 ${opts.model} 不支持 function calling，请设置 LLM_PROVIDER_MODE=json 使用 JSON 模式`,
            };
          }

          // 有内容但不是 JSON（比如纯文本描述）→ 不重试
          lastErr = "空响应或非JSON文本回复: " + (content || reasoning || "").slice(0, 80);
          console.error(`[OCR] ${opts.model} 返回了非结构化文本，非瞬时错误，不重试: ${lastErr}`);
          break;
        } catch (err: any) {
          lastErr = err.message ?? String(err);
          // 429/5xx 瞬时错误 或 超时 → 重试；其他直接失败
          if (isRetryable(err.status) || isTimeoutError(err)) continue;
          break;
        }
      }

      console.error("[OCR] 失败: " + lastErr);
      return {
        buyerName: null, buyerTaxNo: null, totalFen: null,
        invoiceCode: null, invoiceNo: null, issuedOn: null,
        confidence: 0, rawResponse: lastErr,
      };
    },
  };
}
