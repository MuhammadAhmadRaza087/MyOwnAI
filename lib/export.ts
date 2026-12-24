import type { Chat, Message, Source } from "./types";

export const sourceName = (s: Pick<Source, "doc" | "page">) => (s.page ? `${s.doc}, page ${s.page}` : s.doc);
const sourceNames = (list: Source[]) => [...new Set(list.map(sourceName))].join("; ");

/** One chat as a readable Markdown document. Thinking is left out: it is working notes, not the answer. */
export function chatToMarkdown(chat: Chat, messages: Message[], nameOf: (model: string | null) => string): string {
  const when = new Date(chat.createdAt).toISOString().slice(0, 10);
  const parts = messages
    .filter((m) => m.content)
    .map((m) => `**${m.role === "user" ? "You" : nameOf(m.model) || "Model"}**\n\n${(m.extra?.files ?? []).map((f) => `_Attached: ${f.name}_\n\n`).join("")}${m.content.trim()}${m.extra?.sources?.length ? `\n\n_Sources: ${sourceNames(m.extra.sources)}_` : ""}`);
  return `# ${chat.title.replace(/\s+/g, " ").trim()}\n\n_${when}, MyOwnAI_\n\n${parts.join("\n\n---\n\n")}\n`;
}

/** Keeps letters of every language, drops what Windows, macOS or Linux refuse. */
export function fileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "");
  return `${safe || "chat"}.md`;
}
