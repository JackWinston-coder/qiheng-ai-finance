// web/app/(dashboard)/layout.tsx
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { parseSession } from "@/lib/auth";
import { Sidebar } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { HealthBanner } from "@/components/health-banner";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const sessionCookie = cookieStore.get("qiheng_session")?.value;
  const session = sessionCookie ? parseSession(sessionCookie) : null;

  if (!session) {
    redirect("/login");
  }
  if (session.mustChange) {
    redirect("/change-password");
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex-1 flex flex-col">
        <Topbar displayName={session.displayName} />
        <HealthBanner />
        <main className="flex-1 p-6 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
