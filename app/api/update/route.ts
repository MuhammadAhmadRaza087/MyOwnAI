import { api } from "@/lib/api";
import { checkUpdate } from "@/lib/update";

export const GET = api(() => checkUpdate());
