import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/auth";

export const POST = api(async () => void (await cookies()).delete(SESSION_COOKIE), { public: true });
