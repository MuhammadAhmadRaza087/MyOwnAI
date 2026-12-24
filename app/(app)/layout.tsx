import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { SESSION_COOKIE, validSession } from "@/lib/auth";

export default async function AppLayout({ children }: { children: ReactNode }) {
  if (!validSession((await cookies()).get(SESSION_COOKIE)?.value)) redirect("/login");
  return <Shell>{children}</Shell>;
}
