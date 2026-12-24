"use client";

import { BookOpen, FileText, Mic, MicOff, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { canListen, listen } from "@/lib/speech";
import type { ChatFile, ModelView } from "@/lib/types";
import { Button, IconButton } from "./ui";

const seconds = (s: number) => (s < 5 ? "a few seconds" : s < 90 ? `about ${Math.round(s / 5) * 5} seconds` : `about ${Math.round(s / 60)} minutes`);

export const tokensOf = (files: ChatFile[]) => files.reduce((n, f) => n + f.tokens, 0);

/** Shortens the files to fit. Small files stay whole and the long ones share what is left. */
export function shorten(files: ChatFile[], room: number): ChatFile[] {
  // Token counts are estimates, so leave a little space.
  let left = Math.floor(room * 0.95);
  const allowed = new Map<ChatFile, number>();
  [...files].sort((a, b) => a.tokens - b.tokens).forEach((f, i) => {
    const share = Math.min(f.tokens, Math.floor(left / (files.length - i)));
    allowed.set(f, share);
    left -= share;
  });
  return files.map((f) => {
    const tokens = allowed.get(f)!;
    if (tokens >= f.tokens) return f;
    const name = f.name.includes("(first part)") ? f.name : `${f.name.slice(0, 100)} (first part)`;
    return { name, text: f.text.slice(0, Math.max(1, Math.floor((f.text.length * tokens) / f.tokens))), tokens };
  });
}

/** Attached files, with what they cost in time. On a CPU, reading is the slow part, so say it before sending. */
export function Files({ files, reading, model, onChange }: { files: ChatFile[]; reading: number; model: ModelView | undefined; onChange: (files: ChatFile[]) => void }) {
  if (!files.length && !reading) return null;
  const total = tokensOf(files);
  const over = !!model && total > model.fileRoom;
  return (
    <div className="space-y-2 px-3 pt-3">
      <ul className="flex flex-wrap gap-2">
        {files.map((f, i) => (
          <li key={`${i}-${f.name}`} className="flex max-w-full items-center gap-1.5 rounded-md border border-line bg-side pl-2 text-sm">
            <FileText size={14} className="shrink-0 text-muted" />
            <span dir="auto" className="min-w-0 truncate">
              {f.name}
            </span>
            <IconButton label={`Remove ${f.name}`} className="sm:size-7" onClick={() => onChange(files.filter((_, n) => n !== i))}>
              <X size={14} />
            </IconButton>
          </li>
        ))}
        {reading > 0 && <li className="blink px-1 py-1.5 text-sm text-muted">Reading file...</li>}
      </ul>
      {total > 0 &&
        (over ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-warn">
            <span>
              Too long: about {total.toLocaleString("en")} tokens, and {model.fileRoom.toLocaleString("en")} fit. A bigger context size in Settings makes more room.
            </span>
            <Button onClick={() => onChange(shorten(files, model.fileRoom))}>Use the first part</Button>
          </div>
        ) : (
          <p className="text-xs text-muted">
            About {total.toLocaleString("en")} tokens. The model needs {seconds(total / (model?.readTps ?? 50))} to read this once.
          </p>
        ))}
    </div>
  );
}

export type Pick = { kind: "persona" | "base"; id: string; name: string; note: string };

/** Personas and knowledge bases. Opens while the message is "/" and a name, or with the book button. */
export function PickMenu({ list, at, onHover, onPick }: { list: Pick[]; at: number; onHover: (i: number) => void; onPick: (p: Pick) => void }) {
  return (
    <ul role="listbox" id="picks" aria-label="Personas and knowledge" className="absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-lg border border-line bg-panel p-1 shadow-lg">
      {list.map((p, i) => (
        <li
          key={p.id}
          id={`pick-${i}`}
          role="option"
          aria-selected={i === at}
          onPointerMove={() => onHover(i)}
          // Keeps the focus, and the phone's keyboard, in the message box.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(p)}
          className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 ${i === at ? "bg-soft" : ""}`}
        >
          {p.kind === "base" ? <BookOpen size={16} className="shrink-0 text-muted" /> : <UserRound size={16} className="shrink-0 text-muted" />}
          <span className="min-w-0">
            <span dir="auto" className="block truncate font-medium">
              {p.name}
            </span>
            <span className="block truncate text-xs text-muted">{p.note}</span>
          </span>
        </li>
      ))}
      {!list.length && <li className="px-3 py-2 text-sm text-muted">Nothing to choose yet. Add personas in Settings, or documents on the Knowledge page.</li>}
    </ul>
  );
}

export function MicButton({ lang, text, onText, onError }: { lang: string; text: string; onText: (t: string) => void; onError: (e: string) => void }) {
  const [on, setOn] = useState(false);
  const [able, setAble] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    setAble(canListen());
    return () => stop.current?.();
  }, []);
  if (!able) return null;
  const toggle = () => {
    if (on) return stop.current?.();
    const before = text && !/\s$/.test(text) ? `${text} ` : text;
    try {
      stop.current = listen(lang, {
        text: (t) => onText(before + t),
        end: (error) => {
          setOn(false);
          stop.current = null;
          if (error) onError(error);
        },
      });
      setOn(true);
    } catch {
      onError("Voice typing could not start.");
    }
  };
  return (
    <IconButton label={on ? "Stop voice typing" : "Type by voice"} aria-pressed={on} onClick={toggle} className={on ? "blink text-accent" : ""}>
      {on ? <MicOff size={16} /> : <Mic size={16} />}
    </IconButton>
  );
}
