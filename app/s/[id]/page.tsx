import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Markdown } from "@/components/message";
import { Credit, Logo } from "@/components/ui";
import { knownHost } from "@/lib/api";
import { readShare } from "@/lib/shares";

type Props = { params: Promise<{ id: string }> };

/** The only page with a chat on it that needs no password. */
const load = cache(async (id: string) => (knownHost((await headers()).get("host")) ? readShare(id) : null));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const chat = await load((await params).id);
  return { title: chat ? `${chat.title} - MyOwnAI` : "MyOwnAI", description: "A shared chat", robots: { index: false, follow: false } };
}

export default async function SharedChatPage({ params }: Props) {
  const chat = await load((await params).id);
  if (!chat) notFound();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 sm:px-6">
      <header className="flex min-h-13 items-center">
        <Logo />
      </header>
      <h1 dir="auto" className="mt-6 text-xl font-semibold tracking-tight break-words">
        {chat.title}
      </h1>
      <p className="mt-1 text-sm text-muted">Shared on {new Date(chat.createdAt).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}. Read only.</p>
      <div className="flex flex-1 flex-col gap-8 py-8">
        {chat.messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} dir="auto" className="ml-auto max-w-[85%] rounded-2xl bg-soft px-4 py-2.5 break-words whitespace-pre-wrap">
              {m.content}
            </div>
          ) : (
            <article key={m.id} dir="auto" className="min-w-0">
              <Markdown text={m.content} />
              {m.model && <p className="mt-2 text-xs text-muted">{m.model}</p>}
            </article>
          ),
        )}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-4 text-xs text-muted">
        <span>Written by an AI model. It can be wrong.</span>
        <Credit />
      </footer>
    </main>
  );
}
