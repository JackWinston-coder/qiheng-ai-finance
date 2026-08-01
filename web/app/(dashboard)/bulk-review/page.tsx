// web/app/(dashboard)/bulk-review/page.tsx
"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

interface JobSummary {
  id: string;
  type: string;
  status: string;
  progress: number;
  user_display_name: string;
  created_at: string;
  result_summary: any;
}

export default function BulkReviewPage() {
  const router = useRouter();
  const [skipM4, setSkipM4] = useState(false);
  const [force, setForce] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bulkJobs, setBulkJobs] = useState<JobSummary[]>([]);

  const loadBulkJobs = useCallback(async () => {
    const res = await fetch("/api/jobs");
    const data = await res.json();
    // 只看全量审核任务（无 claimIds 参数的 RUN 任务）
    const allJobs = (data.jobs || []).filter((j: any) => j.type === "RUN");
    setBulkJobs(allJobs.slice(0, 10));
  }, []);

  useEffect(() => {
    loadBulkJobs();
    // 轮询更新进度
    const timer = setInterval(loadBulkJobs, 3000);
    return () => clearInterval(timer);
  }, [loadBulkJobs]);

  async function startBulkReview() {
    if (!confirm("全量审核将处理所有 PENDING 报销单，确认启动？")) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "RUN", skipM4, force }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "创建任务失败");
        return;
      }
      router.push(`/jobs/${data.jobId}`);
    } finally {
      setSubmitting(false);
    }
  }

  const runningJob = bulkJobs.find((j) => j.status === "RUNNING" || j.status === "QUEUED");

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>全量审核</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="text-sm text-muted-foreground space-y-1">
            <p>全量审核将拉取 ERP 所有 PENDING 报销单，依次执行：</p>
            <p>1. <b>M2 政策判定</b> — 逐单调 LLM 判断 FLAG/REJECT/APPROVE</p>
            <p>2. <b>M3 发票稽核</b> — 跨单查重 + 票面问题检测</p>
            <p>3. <b>M4 银行对账</b> — 银行流水与应收款匹配（可跳过）</p>
          </div>

          <div className="flex gap-4 items-center pt-2 border-t">
            <label className="flex items-center gap-1.5 text-sm cursor-pointer">
              <Checkbox checked={skipM4} onCheckedChange={(v) => setSkipM4(!!v)} /> 跳过M4（不跑银行对账）
            </label>
            <label className="flex items-center gap-1.5 text-sm cursor-pointer">
              <Checkbox checked={force} onCheckedChange={(v) => setForce(!!v)} /> 强制重跑（忽略已审标记）
            </label>
          </div>

          <div className="flex gap-3">
            <Button onClick={startBulkReview} disabled={submitting || !!runningJob}>
              {submitting ? "提交中..." : runningJob ? "有任务进行中" : "启动全量审核"}
            </Button>
            {runningJob && (
              <Link href={`/jobs/${runningJob.id}`}>
                <Button variant="outline">查看进度 →</Button>
              </Link>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 历史全量审核任务 */}
      <Card>
        <CardHeader><CardTitle>审核历史</CardTitle></CardHeader>
        <CardContent>
          <div className="max-h-[400px] overflow-y-auto border rounded">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background z-10">
                <tr className="border-b text-left">
                  <th className="p-2">任务</th>
                  <th className="p-2">状态</th>
                  <th className="p-2">进度</th>
                  <th className="p-2">操作人</th>
                  <th className="p-2">时间</th>
                </tr>
              </thead>
              <tbody>
                {bulkJobs.map((j) => (
                  <tr key={j.id} className="border-b hover:bg-accent cursor-pointer" onClick={() => router.push(`/jobs/${j.id}`)}>
                    <td className="p-2 font-mono">#{j.id.slice(0, 8)}</td>
                    <td className="p-2">
                      <span className={j.status === "COMPLETED" ? "text-green-600" : j.status === "FAILED" ? "text-red-600" : "text-blue-600"}>
                        {j.status}
                      </span>
                    </td>
                    <td className="p-2">{j.progress}%</td>
                    <td className="p-2">{j.user_display_name}</td>
                    <td className="p-2 text-xs text-muted-foreground">{new Date(j.created_at).toLocaleString("zh-CN")}</td>
                  </tr>
                ))}
                {bulkJobs.length === 0 && (
                  <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">暂无全量审核记录</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
