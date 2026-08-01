// web/app/(dashboard)/jobs/page.tsx
"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface Job {
  id: string;
  type: string;
  status: string;
  progress: number;
  progress_detail: any;
  result_summary: any;
  error_code: string | null;
  error_message: string | null;
  user_display_name: string;
  created_at: string;
  completed_at: string | null;
}

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/jobs");
    const data = await res.json();
    setJobs(data.jobs || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const cancelJob = async (jobId: string) => {
    setCancelingId(jobId);
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "取消失败");
      } else {
        await load();
      }
    } catch (e) {
      alert("取消失败: " + (e as Error).message);
    } finally {
      setCancelingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>任务列表</CardTitle>
        <Button variant="ghost" size="sm" onClick={load}>刷新</Button>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">任务</th>
              <th className="p-2">类型</th>
              <th className="p-2">状态</th>
              <th className="p-2">发起人</th>
              <th className="p-2">创建时间</th>
              <th className="p-2">结果</th>
              <th className="p-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => {
              const cancellable = j.status === "RUNNING" || j.status === "QUEUED";
              return (
                <tr key={j.id} className="border-b hover:bg-accent">
                  <td className="p-2">
                    <Link href={`/jobs/${j.id}`} className="font-mono text-blue-600">#{j.id.slice(0, 8)}</Link>
                  </td>
                  <td className="p-2">{j.type === "RUN" ? "审核" : "评测"}</td>
                  <td className="p-2">
                    <span className={
                      j.status === "COMPLETED" ? "text-green-600" :
                      j.status === "FAILED" ? "text-red-600" :
                      j.status === "CANCELED" ? "text-muted-foreground" :
                      j.status === "CANCELING" ? "text-orange-600" :
                      j.status === "RUNNING" ? "text-blue-600" : "text-muted-foreground"
                    }>{j.status}</span>
                  </td>
                  <td className="p-2">{j.user_display_name}</td>
                  <td className="p-2">{new Date(j.created_at).toLocaleString("zh-CN")}</td>
                  <td className="p-2">
                    {j.result_summary ? (
                      <span className="text-xs">
                        {j.type === "EVAL" && j.result_summary.evalAccuracy != null && `准确率 ${(j.result_summary.evalAccuracy * 100).toFixed(1)}%`}
                        {j.type === "RUN" && `A=${j.result_summary.approve ?? 0} R=${j.result_summary.reject ?? 0} F=${j.result_summary.flag ?? 0}`}
                      </span>
                    ) : j.error_message ? (
                      <span className="text-xs text-red-600">{j.error_message}</span>
                    ) : "-"}
                  </td>
                  <td className="p-2">
                    {cancellable && (
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={cancelingId === j.id}
                        onClick={() => cancelJob(j.id)}
                      >
                        {cancelingId === j.id ? "取消中..." : "取消"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {jobs.length === 0 && !loading && (
              <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">暂无任务</td></tr>
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
