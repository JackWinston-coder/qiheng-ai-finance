// web/components/topbar.tsx
"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function Topbar({ displayName }: { displayName: string }) {
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="h-12 border-b flex items-center justify-between px-4">
      <h1 className="text-sm font-medium">启衡 AI 财务审核</h1>
      <div className="flex items-center gap-3">
        <span className="text-sm text-muted-foreground">{displayName}</span>
        <Button variant="ghost" size="sm" onClick={handleLogout}>登出</Button>
      </div>
    </header>
  );
}
