"use client";

import { Check, ChevronRight, Copy, Square, Volume2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { copyText } from "@/lib/client";
import { speak, stopSpeaking } from "@/lib/speech";
import { sourceName } from "@/lib/export";
import type { Source } from "@/lib/types";
import { fadeWords, settle, splitBlocks } from "@/lib/stream-text";

export function CopyButton({ text, label = "Copy" }: { text: () => string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex min-h-8 items-center gap-1.5 rounded px-1.5 text-xs text-muted hover:text-ink"
      onClick={async () => {
        setDone(await copyText(text()));
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={14} /> : <Copy size={14} />} {done ? "Copied" : label}
    </button>
  );
}

export function ListenButton({ text, onError }: { text: string; onError: (e: string) => void }) {
  const [on, setOn] = useState(false);
  const mine = useRef(false);
  useEffect(() => () => void (mine.current && stopSpeaking()), []);
  const set = (v: boolean) => {
    mine.current = v;
    setOn(v);
  };
  return (
    <button
      type="button"
      className="inline-flex min-h-8 items-center gap-1.5 rounded px-1.5 text-xs text-muted hover:text-ink"
      onClick={() => {
        if (on) return stopSpeaking();
        set(true);
        speak(text)
          .catch((e: Error) => onError(e.message))
          .finally(() => set(false));
      }}
    >
      {on ? <Square size={12} fill="currentColor" /> : <Volume2 size={14} />} {on ? "Stop" : "Listen"}
    </button>
  );
}

function CodeBlock({ children, node: _node, ...rest }: ComponentProps<"pre"> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement>(null);
  const cls = (children as { props?: { className?: string } } | undefined)?.props?.className ?? "";
  return (
    <div className="overflow-hidden rounded-md border border-line bg-side dark:border-transparent" dir="ltr">
      <div className="flex items-center justify-between border-b border-line pr-2 pl-4 font-mono text-xs text-muted">
        {/language-([\w+-]+)/.exec(cls)?.[1] ?? "text"}
        <CopyButton label="Copy code" text={() => ref.current?.textContent ?? ""} />
      </div>
      <pre ref={ref} {...rest}>
        {children}
      </pre>
    </div>
  );
}

const PLAIN = [rehypeHighlight];
const FADING = [rehypeHighlight, fadeWords];

const Block = memo(function Block({ text, live = false }: { text: string; live?: boolean }) {
  return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={live ? FADING : PLAIN}
        components={{
          pre: CodeBlock,
          a: ({ node: _node, ...p }) => <a {...p} target="_blank" rel="noreferrer noopener" />,
          // Remote images are blocked for privacy, so show where the link points instead.
          img: ({ src, alt }) => (
            <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">
              {alt || "Image link"}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
  );
});

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="answer">
      <Block text={text} />
    </div>
  );
});

/** For an answer still being written. Only its last block is parsed again as text arrives. */
export function LiveMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => splitBlocks(text), [text]);
  return (
    <div className="answer">
      {blocks.map((b, i) => (
        <Block key={i} live text={i === blocks.length - 1 ? settle(b) : b} />
      ))}
    </div>
  );
}

/** What the answer was based on, so it can be checked. */
export function Sources({ list }: { list: Source[] | undefined }) {
  if (!list) return null;
  if (!list.length) return <p className="mt-3 text-xs text-muted">Nothing new was found in your documents for this question.</p>;
  return (
    <details className="group/src mt-3 text-sm">
      <summary className="inline-flex max-w-full list-none items-center gap-1 text-muted hover:text-ink">
        <ChevronRight size={15} className="shrink-0 transition-transform group-open/src:rotate-90" />
        <span dir="auto" className="truncate">
          From {[...new Set(list.map(sourceName))].join("; ")}
        </span>
      </summary>
      <ul className="mt-2 space-y-2">
        {list.map((s) => (
          <li key={s.id} className="rounded-md border border-line bg-side px-3 py-2">
            <p dir="auto" className="text-xs font-medium">
              {sourceName(s)}
            </p>
            <p dir="auto" className="mt-1 max-h-48 overflow-y-auto break-words whitespace-pre-wrap text-muted">
              {s.text}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function Reasoning({ text, active }: { text: string; active: boolean }) {
  if (!text) return null;
  return (
    <details className="group/think mb-3 text-sm">
      <summary className="inline-flex list-none items-center gap-1 text-muted hover:text-ink">
        <ChevronRight size={15} className="transition-transform group-open/think:rotate-90" />
        <span className={active ? "blink" : ""}>{active ? "Thinking..." : "Show thinking"}</span>
      </summary>
      <div dir="auto" className="mt-2 max-h-80 overflow-y-auto border-l-2 border-line pl-3 whitespace-pre-wrap text-muted">
        {text}
      </div>
    </details>
  );
}
