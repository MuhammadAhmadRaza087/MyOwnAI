import { api } from "@/lib/api";
import { stopGeneration } from "@/lib/generation";

export const POST = api(() => stopGeneration());
