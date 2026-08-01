// web/components/sidebar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/", label: "报销单" },
  { href: "/bulk-review", label: "全量审核" },
  { href: "/jobs", label: "任务" },
  { href: "/invoices", label: "发票稽核" },
  { href: "/bank", label: "银行对账" },
  { href: "/eval", label: "评测" },
  { href: "/settings", label: "配置" },
];

export function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="w-48 border-r bg-gray-50 min-h-screen p-4">
      <nav className="space-y-1">
        {navItems.map((item) => {
          const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "block px-3 py-2 rounded-md text-sm",
                active ? "bg-primary text-primary-foreground" : "hover:bg-accent"
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
