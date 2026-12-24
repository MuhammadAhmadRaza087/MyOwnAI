import type { Metadata } from "next";
import { UsageView } from "@/components/usage-view";

export const metadata: Metadata = { title: "Usage - MyOwnAI" };

export default function UsagePage() {
  return <UsageView />;
}
