import type { Metadata } from "next";
import { ModelsView } from "@/components/models-view";

export const metadata: Metadata = { title: "Models - MyOwnAI" };

export default function ModelsPage() {
  return <ModelsView />;
}
