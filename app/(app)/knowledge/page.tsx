import type { Metadata } from "next";
import { KnowledgeView } from "@/components/knowledge-view";

export const metadata: Metadata = { title: "Knowledge - MyOwnAI" };

export default function KnowledgePage() {
  return <KnowledgeView />;
}
