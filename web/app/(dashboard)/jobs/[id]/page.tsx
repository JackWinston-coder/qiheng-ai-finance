// web/app/(dashboard)/jobs/[id]/page.tsx
"use client";

import { useState, useEffect, useCallback, Fragment } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ProgressBar } from "@/components/progress-bar";
import Link from "next/link";

export default function JobDetailPage() {
  const params = useParams();
  const router = useRouter();
  const jobId = params.id as string;

  const [job, setJob] = useState<any>(null);
  const [reviews, setReviews] = useState<any[]>([]);
  const [erpPortalUrl, setErpPortalUrl] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // 财务确认相关状态
  const [edits, setEdits] = useState<Record<string, { finalResult: string; notes: string }>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  // 展开行：查看 OCR 明细
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const loadDetail = useCallback(async () => {
    const res = await fetch(`/api/jobs/${jobId}`);
    const data = await res.json();
    setJob(data.job);
    setReviews(data.reviews || []);
    setErpPortalUrl(data.erp_portal_url || "");
    setLoading(false);
    // 初始化每行的可编辑状态（最终结果默认取 final_result，回退到 AI 判定 result）
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of data.reviews || []) {
        if (!next[r.id]) {
          next[r.id] = {
            finalResult: r.final_result ?? r.result,
            notes: r.notes ?? "",
          };
        }
      }
      return next;
    });
  }, [jobId]);

  useEffect(() => {
    loadDetail();

    // SSE 订阅进度
    const eventSource = new EventSource(`/api/jobs/${jobId}/events`);
    eventSource.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.type === "progress") {
        setJob((prev: any) => prev ? { ...prev, status: data.status, progress: data.progress, progress_detail: data.detail } : prev);
      } else if (data.type === "done") {
        setJob((prev: any) => prev ? { ...prev, status: data.status, result_summary: data.resultSummary, error_code: data.errorCode, error_message: data.errorMessage } : prev);
        loadDetail();
        eventSource.close();
      }
    };

    return () => eventSource.close();
  }, [jobId, loadDetail]);

  // ── 财务确认逻辑 ──────────────────────────────────────────

  const canConfirm = job?.type === "RUN" && job?.status === "COMPLETED";

  const pendingCount = reviews.filter((r) => r.writeback_status === "PENDING").length;
  const writtenCount = reviews.filter((r) => r.writeback_status === "WRITTEN_BACK").length;
  const failedCount = reviews.filter((r) => r.writeback_status === "FAILED").length;

  // 可确认的 review id（PENDING 或 FAILED）
  const confirmableIds = reviews
    .filter((r) => r.writeback_status === "PENDING" || r.writeback_status === "FAILED")
    .map((r) => r.id);
  const allConfirmableSelected =
    confirmableIds.length > 0 && confirmableIds.every((id) => selectedIds.has(id));

  function toggleSelect(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? new Set(confirmableIds) : new Set());
  }

  function updateEdit(id: string, patch: Partial<{ finalResult: string; notes: string }>) {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function doConfirm(ids: string[]) {
    if (ids.length === 0) return;
    setConfirming(true);
    try {
      const payload = ids.map((id) => ({
        id,
        finalResult: edits[id]?.finalResult ?? reviews.find((r) => r.id === id)?.result ?? "APPROVE",
        notes: edits[id]?.notes || undefined,
      }));
      const res = await fetch(`/api/jobs/${jobId}/reviews/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviews: payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "确认失败");
        return;
      }
      setSelectedIds(new Set());
      await loadDetail();
      if (data.failed > 0) {
        alert(`回写完成：成功 ${data.success} 单，失败 ${data.failed} 单（可重试失败项）`);
      }
    } finally {
      setConfirming(false);
    }
  }

  function confirmSingle(id: string) {
    doConfirm([id]);
  }

  function confirmBatch() {
    doConfirm(Array.from(selectedIds));
  }

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 金额分 → 元
  const fenToYuan = (fen: number | null | undefined) =>
    fen != null ? `¥${(fen / 100).toFixed(2)}` : "-";

  // ── 渲染 ──────────────────────────────────────────────────

  if (loading) return <div className="text-center text-muted-foreground">加载中...</div>;
  if (!job) return <div className="text-center text-muted-foreground">任务不存在</div>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>任务 #{jobId.slice(0, 8)}</CardTitle>
          <div className="flex gap-2">
            {job.status === "COMPLETED" && job.type === "RUN" && (
              <a href={`/api/jobs/${jobId}/export`} download>
                <Button variant="outline" size="sm">导出结果</Button>
              </a>
            )}
            <Button variant="ghost" size="sm" onClick={() => router.push("/jobs")}>返回</Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-sm space-y-1">
            <div>类型: {job.type === "RUN" ? "审核" : "评测"} {job.params?.claimIds && `(选单 ${job.params.claimIds.length} 单)`}</div>
            <div>状态: <span className={job.status === "COMPLETED" ? "text-green-600" : job.status === "FAILED" ? "text-red-600" : ""}>{job.status}</span></div>
            <div>发起: {job.user_display_name} · {new Date(job.created_at).toLocaleString("zh-CN")}</div>
          </div>
        </CardContent>
      </Card>

      {/* 进度 */}
      {(job.status === "RUNNING" || job.status === "QUEUED") && (
        <Card>
          <CardContent className="pt-6">
            <ProgressBar value={job.progress ?? 0} detail={job.progress_detail} />
          </CardContent>
        </Card>
      )}

      {/* 错误 */}
      {job.status === "FAILED" && (
        <Card>
          <CardContent className="pt-6">
            <div className="text-red-600 font-medium">❌ {job.error_message}</div>
            {job.error_code && <div className="text-xs text-muted-foreground mt-1">错误码: {job.error_code}</div>}
          </CardContent>
        </Card>
      )}

      {/* M2 结果 + 财务确认 */}
      {reviews.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>M2 审核结果（{reviews.length} 单）</CardTitle>
            {canConfirm && (
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground">
                  待确认 <b className="text-orange-600">{pendingCount}</b> · 已回写 <b className="text-green-600">{writtenCount}</b> · 失败 <b className="text-red-600">{failedCount}</b>
                </span>
                <Button size="sm" onClick={confirmBatch} disabled={confirming || selectedIds.size === 0}>
                  {confirming ? "回写中..." : `批量确认回写 (${selectedIds.size})`}
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    {canConfirm && (
                      <th className="p-2 w-8">
                        <Checkbox checked={allConfirmableSelected} onCheckedChange={(v) => toggleSelectAll(!!v)} />
                      </th>
                    )}
                    <th className="p-2">单号</th>
                    <th className="p-2">AI建议</th>
                    <th className="p-2">AI 判定原因</th>
                    <th className="p-2">置信度</th>
                    <th className="p-2">回写状态</th>
                    <th className="p-2">最终结果</th>
                    <th className="p-2">备注</th>
                    <th className="p-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {reviews.map((r) => {
                    const editable = canConfirm && (r.writeback_status === "PENDING" || r.writeback_status === "FAILED");
                    const edit = edits[r.id] ?? { finalResult: r.final_result ?? r.result, notes: r.notes ?? "" };
                    const resultColor = (val: string) =>
                      val === "APPROVE" ? "text-green-600" : val === "REJECT" ? "text-red-600" : "text-orange-600";
                    const ocrEntries: [string, any][] = r.ocr_extractions
                      ? Object.entries(r.ocr_extractions as Record<string, any>)
                      : [];
                    const expanded = expandedIds.has(r.id);
                    return (
                      <Fragment key={r.id}>
                      <tr className="border-b hover:bg-accent/40">
                        {canConfirm && (
                          <td className="p-2 align-top">
                            {editable && (
                              <Checkbox checked={selectedIds.has(r.id)} onCheckedChange={(v) => toggleSelect(r.id, !!v)} />
                            )}
                          </td>
                        )}
                        <td className="p-2 align-top">
                          <div className="flex items-center gap-1">
                            {ocrEntries.length > 0 && (
                              <button
                                onClick={() => toggleExpand(r.id)}
                                className="text-xs text-muted-foreground hover:text-foreground w-5"
                                title={expanded ? "收起明细" : "展开 OCR 明细"}
                              >
                                {expanded ? "▼" : "▶"}
                              </button>
                            )}
                            <a
                              href={erpPortalUrl ? `${erpPortalUrl.replace(/\/$/, "")}/expense-claims/${r.claim_id}` : `#${r.claim_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-blue-600"
                            >
                              {r.claim_id}
                            </a>
                          </div>
                        </td>
                        <td className="p-2 align-top">
                          <span className={resultColor(r.result)}>{r.result}</span>
                        </td>
                        <td className="p-2 align-top text-xs max-w-[280px]">
                          {(r.reasons || []).length > 0 ? (
                            <ul className="list-disc pl-4 space-y-0.5">
                              {(r.reasons as string[]).map((reason, i) => (
                                <li key={i}>{reason}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          {r.confidence != null ? (
                            <span className={r.confidence < 0.7 ? "text-orange-600 font-medium" : ""}>
                              {(r.confidence * 100).toFixed(0)}%
                            </span>
                          ) : "-"}
                        </td>
                        <td className="p-2 align-top">
                          {r.writeback_status === "PENDING" && <span className="text-orange-600">待确认</span>}
                          {r.writeback_status === "WRITTEN_BACK" && <span className="text-green-600">已回写</span>}
                          {r.writeback_status === "FAILED" && <span className="text-red-600">失败</span>}
                        </td>
                        <td className="p-2 align-top">
                          {editable ? (
                            <select
                              value={edit.finalResult}
                              onChange={(e) => updateEdit(r.id, { finalResult: e.target.value })}
                              className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                            >
                              <option value="APPROVE">APPROVE</option>
                              <option value="REJECT">REJECT</option>
                              <option value="FLAG">FLAG</option>
                            </select>
                          ) : (
                            <span className={resultColor(r.final_result ?? r.result)}>{r.final_result ?? r.result}</span>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          {editable ? (
                            <input
                              value={edit.notes}
                              onChange={(e) => updateEdit(r.id, { notes: e.target.value })}
                              placeholder="可选"
                              className="h-8 w-32 rounded-md border border-input bg-background px-2 text-sm"
                            />
                          ) : (
                            <span className="text-xs text-muted-foreground">{r.notes || "-"}</span>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          {editable ? (
                            <Button size="sm" variant="outline" onClick={() => confirmSingle(r.id)} disabled={confirming}>
                              确认
                            </Button>
                          ) : r.writeback_status === "WRITTEN_BACK" ? (
                            <span className="text-xs text-green-600">已确认</span>
                          ) : null}
                        </td>
                      </tr>
                      {expanded && ocrEntries.length > 0 && (
                        <tr className="bg-muted/30">
                          <td colSpan={canConfirm ? 9 : 8} className="p-3">
                            <div className="text-xs font-medium text-muted-foreground mb-2">OCR 票面提取明细（{ocrEntries.length} 行）</div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                              {ocrEntries.map(([lineNo, ocr]) => (
                                <div key={lineNo} className="border rounded p-2 bg-background text-xs space-y-0.5">
                                  <div className="font-medium border-b pb-1 mb-1">费用行 {lineNo}</div>
                                  <div>发票代码: <span className="font-mono">{ocr.invoiceCode || "-"}</span></div>
                                  <div>发票号码: <span className="font-mono">{ocr.invoiceNo || "-"}</span></div>
                                  <div>开票日期: {ocr.issuedOn || "-"}</div>
                                  <div>购方名称: {ocr.buyerName || "-"}</div>
                                  <div>购方税号: <span className="font-mono">{ocr.buyerTaxNo || "-"}</span></div>
                                  <div>票面金额: <span className="font-medium">{fenToYuan(ocr.totalFen)}</span></div>
                                  <div>OCR 置信度: <span className={ocr.confidence < 0.7 ? "text-orange-600" : ""}>{(ocr.confidence * 100).toFixed(0)}%</span></div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* M3/M4 摘要 */}
      {job.status === "COMPLETED" && job.result_summary && job.type === "RUN" && (
        <Card>
          <CardHeader><CardTitle>M3 / M4 摘要</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              M3 发票稽核: {job.result_summary.dupGroups ?? 0} 组重复 / {job.result_summary.invoiceIssues ?? 0} 个问题
              <Link href="/invoices" className="ml-2 text-blue-600">查看详情→</Link>
            </div>
            <div>
              M4 银行对账: {job.result_summary.matches ?? 0} 笔匹配 / {job.result_summary.unidentified ?? 0} 未识别
              <Link href="/bank" className="ml-2 text-blue-600">查看详情→</Link>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
