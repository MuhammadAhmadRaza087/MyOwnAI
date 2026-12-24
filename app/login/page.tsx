import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { SESSION_COOKIE, validSession } from "@/lib/auth";

export default async function LoginPage() {
  if (validSession((await cookies()).get(SESSION_COOKIE)?.value)) redirect("/");
  return <LoginForm />;
}
