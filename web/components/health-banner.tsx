// web/components/health-banner.tsx
"use client";

import { useEffect, useState } from "react";

interface HealthStatus {
  db: boolean;
  worker: boolean;
  erp: boolean;
}

export function HealthBanner() {
  const [health, setHealth] = useState<HealthStatus | null>(null);

  useEffect(() => {
    async function check() {
      try {
        const res = await fetch("/api/health");
        const data = await res.json();
        setHealth(data);
      } catch {
        setHealth({ db: false, worker: false, erp: false });
      }
    }
    check();
    const interval = setInterval(check, 30000);
    return () => clearInterval(interval);
  }, []);

  if (!health) return null;
  if (health.db && health.worker && health.erp) return null;

  const messages: string[] = [];
  if (!health.worker) messages.push("⚠️ 审核服务离线，任务已排队暂不执行，请联系 IT");
  if (!health.erp) messages.push("⚠️ ERP 不可达，无法刷新/审核");
  if (!health.db) messages.push("⚠️ 数据库不可达");

  return (
    <div className="bg-orange-100 border-b border-orange-300 px-4 py-2 text-sm text-orange-800">
      {messages.join(" | ")}
    </div>
  );
}
