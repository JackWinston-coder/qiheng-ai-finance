// web/app/(dashboard)/jobs/[id]/page.tsx
"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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

  useEffect(() => {
    // 先拉一次详情
    async function loadDetail() {
      const res = await fetch(`/api/jobs/${jobId}`);
      const data = await res.json();
      setJob(data.job);
      setReviews(data.reviews || []);
      setErpPortalUrl(data.erp_portal_url || "");
      setLoading(false);
    }
    loadDetail();

    // SSE 订阅进度
    const eventSource = new EventSource(`/api/jobs/${jobId}/events`);
    eventSource.addEventListener("message", (e) => {
      const data = JSON.parse(e.data);
      if (data.type === "progress" && job) {
        setJob({ ...job, status: data.status, progress: data.progress, progress_detail: data.detail });
      } else if (data.type === "done") {
        setJob((prev: any) => prev ? { ...prev, status: data.status, result_summary: data.resultSummary, error_code: data.errorCode, error_message: data.errorMessage } : prev);
        // 重新拉详情拿 reviews
        loadDetail();
        eventSource.close();
      }
    });

    // 修正：SSE 回调里 job 可能 stale，用函数式更新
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
  }, [jobId]);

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

      {/* M2 结果 */}
      {reviews.length > 0 && (
        <Card>
          <CardHeader><CardTitle>M2 审核结果（{reviews.length} 单）</CardTitle></CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">单号</th>
                  <th className="p-2">结果</th>
                  <th className="p-2">违规</th>
                  <th className="p-2">置信度</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => (
                  <tr key={r.claim_id} className="border-b">
                    <td className="p-2">
                      <a href={erpPortalUrl ? `${erpPortalUrl.replace(/\/$/, "")}/expense-claims/${r.claim_id}` : `#${r.claim_id}`} target="_blank" rel="noopener noreferrer" className="font-mono text-blue-600">{r.claim_id}</a>
                    </td>
                    <td className="p-2">
                      <span className={
                        r.result === "APPROVE" ? "text-green-600" :
                        r.result === "REJECT" ? "text-red-600" : "text-orange-600"
                      }>{r.result}</span>
                    </td>
                    <td className="p-2 text-xs">{(r.violations || []).join(", ") || "-"}</td>
                    <td className="p-2">{r.confidence != null ? (r.confidence * 100).toFixed(0) + "%" : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
