"use client";

import { ArrowUp, BookOpen, Brain, Download, FileText, Paperclip, Pencil, RotateCcw, Share2, Square, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BRAND } from "@/lib/brand";
import { call, downloadChat, readUpload, warm } from "@/lib/client";
import type { AnswerLength, Chat, ChatFile, KnowledgeBase, KnowledgeView, LiveState, Message, Persona, Settings, StreamEvent } from "@/lib/types";
import { cut, Pacer, wholeWords } from "@/lib/stream-text";
import { Files, MicButton, PickMenu, tokensOf, type Pick } from "./composer-parts";
import { CopyButton, ListenButton, LiveMarkdown, Markdown, Reasoning, Sources } from "./message";
import { DownloadButton } from "./models-view";
import { Select } from "./select";
import { ShareDialog } from "./share-dialog";
import { useShell } from "./shell";
import { Button, IconButton, inputClass, Loader, Notice, PageHeader, Working } from "./ui";

/**
 * The first question gives a new chat its own address, and there the page is built again.
 * It starts from what was on the screen, so nothing blinks.
 */
type Screen = { messages: Message[]; personas: Persona[]; personaId: string | null; bases: KnowledgeBase[]; baseId: string | null; thinking: boolean; length: AnswerLength; voice: string | null; text: string; focus: boolean };
let handover: (Screen & { chatId: string }) | null = null;

/** On a touch screen, focus would open the keyboard over the answer. */
const hasMouse = () => !matchMedia("(pointer: coarse)").matches;

export function ChatView({ chatId }: { chatId: string | null }) {
  const router = useRouter();
  const [from] = useState(() => (chatId && handover?.chatId === chatId ? handover : null));
  const { models, active, chats, pickModel, refreshChats, refreshModels } = useShell();
  const [messages, setMessages] = useState<Message[] | null>(from?.messages ?? (chatId ? null : []));
  const [live, setLive] = useState<LiveState | null>(null);
  const [title, setTitle] = useState("");
  // From Send until the answer itself is on the screen.
  const [sending, setSending] = useState(!!from);
  const [error, setError] = useState("");
  const [text, setText] = useState(from?.text ?? "");
  const [thinking, setThinking] = useState(from?.thinking ?? false);
  const [length, setLength] = useState<AnswerLength>(from?.length ?? "normal");
  const [voice, setVoice] = useState<string | null>(from?.voice ?? null);
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [reading, setReading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [personas, setPersonas] = useState<Persona[]>(from?.personas ?? []);
  const [personaId, setPersonaId] = useState<string | null>(from?.personaId ?? null);
  const [bases, setBases] = useState<KnowledgeBase[]>(from?.bases ?? []);
  const [baseId, setBaseId] = useState<string | null>(from?.baseId ?? null);
  const [baseMenu, setBaseMenu] = useState(false);
  const [at, setAt] = useState(0);
  const [closedMenu, setClosedMenu] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const gone = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const gliding = useRef(0);
  const following = useRef(false);

  const installed = models?.filter((m) => m.installed) ?? [];
  const model = installed.find((m) => m.id === active);
  const nameOf = (id: string | null) => models?.find((m) => m.id === id)?.name ?? id ?? "";
  const busy = sending || !!live;
  const persona = personas.find((p) => p.id === personaId);
  const base = bases.find((b) => b.id === baseId);
  // "/" and a name opens the personas and knowledge bases. Anything else that starts with a slash is a normal message.
  const wanted = /^\/([^\n/]{0,40})$/.exec(text)?.[1].trim().toLowerCase();
  const basePicks = bases.map((b): Pick => ({ kind: "base", id: b.id, name: b.name, note: `Answers from ${b.docs.length} ${b.docs.length === 1 ? "document" : "documents"}` }));
  const picks = [...personas.map((p): Pick => ({ kind: "persona", id: p.id, name: p.name, note: p.prompt })), ...basePicks];
  const matches = wanted !== undefined ? picks.filter((p) => p.name.toLowerCase().includes(wanted)) : baseMenu ? basePicks : [];
  const menu = (wanted !== undefined && closedMenu !== text && (matches.length > 0 || !wanted)) || (wanted === undefined && baseMenu);
  const tooLong = !!model && tokensOf(files) > model.fileRoom;
  const canSend = !!text.trim() && !!model && !busy && !reading && !tooLong;

  // Loading takes a while, so it starts with the first word and not with Send.
  const writing = !!text.trim() && !busy && model?.id;
  useEffect(() => {
    if (writing) warm(writing);
  }, [writing, text]);

  const load = useCallback(async (): Promise<boolean> => {
    if (!chatId) return false;
    const r = await call<{ chat: Chat; messages: Message[]; live: boolean; error: string | null }>(`/api/chats/${chatId}`, { signal: gone.current?.signal });
    setMessages(r.messages);
    setTitle(r.chat.title);
    setPersonaId(r.chat.persona);
    // A chat goes on with the knowledge base of its last question.
    setBaseId(r.messages.findLast((m) => m.role === "user")?.extra?.knowledge ?? null);
    // Together with the messages, or the page would offer to get an answer that is already on its way.
    setSending(r.live);
    if (r.error) setError(r.error);
    return r.live;
  }, [chatId]);

  /** Eases down to the newest line instead of jumping a line at a time. */
  const glide = useCallback(() => {
    if (gliding.current) return;
    let before = performance.now();
    const move = (now: number) => {
      const el = scroller.current;
      const gap = el ? el.scrollHeight - el.clientHeight - el.scrollTop : 0;
      if (!el || !stick.current || gap < 1) return void (gliding.current = 0);
      const far = gap > el.clientHeight || matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollTop += far ? gap : Math.max(1, gap * (1 - Math.exp((before - now) / 100)));
      before = now;
      gliding.current = requestAnimationFrame(move);
    };
    gliding.current = requestAnimationFrame(move);
  }, []);

  /** Follows the running answer until it ends. Rejoins by itself if the connection drops. */
  const follow = useCallback(async () => {
    const signal = gone.current?.signal;
    let current: LiveState | null = null;
    let frame = 0;
    let pacer: Pacer | null = null;
    let before = 0;
    let ending: (() => void) | null = null;
    let drawn = -1;
    let drawnPhase = "";
    // Runs only while there is text left to show.
    const tick = (now: number) => {
      frame = 0;
      if (!current || signal?.aborted) return;
      pacer ??= new Pacer(current.content.length);
      const total = current.content.length;
      const shown = pacer.step(total, before ? now - before : 16, !!ending);
      before = now;
      // The last word is complete once the model has finished.
      const upTo = ending ? shown : wholeWords(current.content, shown);
      const phase = `${current.phase} ${current.progress} ${current.reasoning.length}`;
      if (upTo !== drawn || phase !== drawnPhase) {
        setLive({ ...current, content: cut(current.content, upTo) });
        setSending(false);
      }
      drawn = upTo;
      drawnPhase = phase;
      if (shown < total) frame = requestAnimationFrame(tick);
      else {
        before = 0;
        ending?.();
      }
    };
    const draw = () => {
      frame ||= requestAnimationFrame(tick);
    };
    const finish = async (message: Message | null) => {
      // Let the last words finish typing. The timer covers a hidden tab, where frames stop.
      if (current && !document.hidden)
        await new Promise<void>((resolve) => {
          ending = resolve;
          setTimeout(resolve, 800);
          draw();
        });
      if (signal?.aborted) return;
      cancelAnimationFrame(frame);
      current = null;
      setLive(null);
      setSending(false);
      if (message) setMessages((m) => [...(m ?? []).filter((x) => x.id !== message.id), message]);
      void refreshChats();
      void refreshModels().catch(() => {});
    };
    while (!signal?.aborted) {
      try {
        const res = await fetch(`/api/chat/${chatId}/stream`, { signal });
        if (!res.ok || !res.body) throw new Error();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (const line of lines) {
            const e = JSON.parse(line) as StreamEvent;
            if (e.t === "snapshot") {
              current = e.live;
              drawn = -1;
            }
            else if (e.t === "phase" && current) Object.assign(current, { phase: e.phase, progress: e.progress });
            else if (e.t === "content" && current) current.content += e.v;
            else if (e.t === "reasoning" && current) current.reasoning += e.v;
            else if (e.t === "error") {
              await finish(e.message);
              if (!signal?.aborted) setError(e.error);
              return;
            } else if (e.t === "done") {
              // Nothing was running: it ended before we joined, so the saved copy is the answer.
              if (!e.message && !current) await load().catch(() => {});
              return finish(e.message);
            }
            draw();
          }
        }
      } catch {
        if (signal?.aborted) return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }, [chatId, load, refreshChats, refreshModels]);

  useEffect(() => {
    const abort = new AbortController();
    gone.current = abort;
    if (chatId)
      load()
        .then((isLive) => {
          if (isLive && !abort.signal.aborted) void follow();
        })
        .catch((e: Error) => {
          if (abort.signal.aborted) return;
          setMessages((m) => m ?? []);
          setSending(false);
          setError(e.message);
        });
    return () => abort.abort();
  }, [chatId, load, follow]);

  useEffect(() => {
    call<Settings>("/api/settings")
      .then((s) => {
        setThinking(s.thinking);
        setLength(s.length);
        setVoice(s.voiceInput ? s.voiceLang : null);
      })
      .catch(() => {});
    call<{ personas: Persona[] }>("/api/personas")
      .then((r) => setPersonas(r.personas))
      .catch(() => {});
    call<KnowledgeView>("/api/knowledge")
      .then((r) => setBases(r.bases))
      .catch(() => {});
  }, []);

  useLayoutEffect(() => {
    if (from) handover = null;
    // Ready to type, unless the user is already typing somewhere else, such as the search.
    if ((hasMouse() || from?.focus) && !document.activeElement?.matches("input, textarea")) box.current?.focus();
  }, [from]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !stick.current) return;
    if (following.current) glide();
    else el.scrollTop = el.scrollHeight;
    following.current = !!live;
  }, [messages, live, glide]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  async function ask(body: { content: string; edit?: string } | { regenerate: true }) {
    if (!model || busy) return;
    setSending(true);
    setError("");
    stick.current = true;
    // The button that was clicked goes away, and the focus would go with it.
    if (hasMouse()) box.current?.focus();
    const before = messages;
    const attached = files;
    const local = `local-${Date.now()}`;
    let asked: Message[] = [];
    try {
      if ("content" in body) {
        const now = Date.now();
        if (body.edit) setEditing(null);
        else {
          setText("");
          setFiles([]);
        }
        const shown = body.edit ? before?.find((x) => x.id === body.edit)?.extra?.files : attached.length ? attached.map((f) => ({ ...f, text: "" })) : undefined;
        const keep = (m: Message[]) => (body.edit ? m.slice(0, m.findIndex((x) => x.id === body.edit)) : m);
        asked = [...keep(before ?? []), { id: local, chatId: chatId ?? "", role: "user", content: body.content, reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: now, ...(shown ? { extra: { files: shown } } : {}) }];
        setMessages(asked);
      } else setMessages((m) => (m?.at(-1)?.role === "assistant" ? m.slice(0, -1) : m));
      const r = await call<{ chatId: string; messageId: string | null }>("/api/chat", { body: { ...body, ...("content" in body && !body.edit ? { files: attached, persona: persona?.id ?? null } : {}), chatId, model: model.id, length, knowledge: base?.id ?? null, thinking: model.thinking !== "none" && thinking } });
      void refreshChats();
      if (chatId) {
        // The saved id is needed to edit this message later.
        setMessages((m) => m?.map((x) => (x.id === local && r.messageId ? { ...x, id: r.messageId } : x)) ?? m);
        void follow();
      } else {
        handover = { chatId: r.chatId, messages: asked, personas, personaId, bases, baseId, thinking, length, voice, text: "", focus: document.activeElement === box.current };
        router.push(`/c/${r.chatId}`);
      }
    } catch (e) {
      // Put everything back so nothing the user typed is lost.
      setMessages(before);
      if ("content" in body) {
        if (body.edit) setEditing({ id: body.edit, text: body.content });
        else {
          setText(body.content);
          setFiles(attached);
        }
      }
      setError((e as Error).message);
      setSending(false);
    }
  }

  const send = () => void (canSend && ask({ content: text.trim() }));
  const pick = (p: Pick) => {
    setBaseMenu(false);
    if (p.kind === "persona") return pickPersona(p.id);
    if (wanted !== undefined) setText("");
    setBaseId(p.id);
    box.current?.focus();
  };
  const pickPersona = (id: string | null) => {
    const old = personaId;
    if (id) setText("");
    setPersonaId(id);
    box.current?.focus();
    if (chatId)
      call(`/api/chats/${chatId}`, { method: "PATCH", body: { persona: id } }).catch((e: Error) => {
        setPersonaId(old);
        setError(e.message);
      });
  };
  async function attach(list: File[]) {
    if (!list.length) return;
    setError("");
    if (files.length + reading + list.length > 10) return setError("You can attach up to 10 files to one message.");
    setReading((n) => n + list.length);
    // One at a time, so several big PDFs do not fill the memory of a small machine.
    for (const f of list) {
      try {
        const read = await readUpload(f, gone.current?.signal);
        setFiles((all) => [...all, read]);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError((e as Error).message);
      } finally {
        setReading((n) => n - 1);
      }
    }
  }
  const changeLength = (v: string) => {
    setLength(v as AnswerLength);
    call("/api/settings", { method: "PATCH", body: { length: v } }).catch(() => {});
  };
  const toggleThinking = () => {
    setThinking(!thinking);
    call("/api/settings", { method: "PATCH", body: { thinking: !thinking } }).catch(() => {});
  };

  const empty = messages?.length === 0 && !live;
  // A new chat opens with the message box in the middle of the page.
  const start = empty && !error && !sending && (!models || models.some((m) => m.installed));
  const last = messages?.at(-1);

  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(false);
        void attach([...e.dataTransfer.files]);
      }}
    >
      {dragging && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-bg/90 font-medium">Drop a PDF, text or code file</div>}
      <PageHeader title={empty ? "" : (chats?.find((c) => c.id === chatId)?.title ?? title)} plain>
        {chatId && !!messages?.length && (
          <div className="flex">
            <IconButton label="Share this chat" disabled={busy} onClick={() => setSharing(true)}>
              <Share2 size={16} />
            </IconButton>
            <IconButton label="Download this chat" disabled={busy} onClick={() => downloadChat(chatId, nameOf).catch((e: Error) => setError(e.message))}>
              <Download size={16} />
            </IconButton>
            <ShareDialog chatId={chatId} open={sharing} onClose={() => setSharing(false)} />
          </div>
        )}
      </PageHeader>
      <div
        ref={scroller}
        className={`relative min-h-0 overflow-y-auto flex-1 ${start ? "roomy:mt-auto roomy:flex-initial" : ""}`}
        onScroll={(e) => {
          const el = e.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          // Moving up means the user wants to read. Coming back to the end follows again.
          if (gap < 40) stick.current = true;
          if (el.scrollTop < lastTop.current - 1 && gap > 1) stick.current = false;
          lastTop.current = el.scrollTop;
        }}
      >
        <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-6 px-4 py-6">
          {!messages && <Loader label="Loading the chat" className="m-auto" />}
          {empty && !error && <Welcome />}
          {messages?.map((m, i) =>
            m.role === "user" ? (
              editing?.id === m.id ? (
                <EditBox key={m.id} start={editing.text} last={i >= messages.length - 2} disabled={busy || !model} onCancel={() => setEditing(null)} onSend={(content) => void ask({ content, edit: m.id })} />
              ) : (
                <div key={m.id} className="group/me ml-auto flex max-w-[85%] flex-col items-end">
                  {!!m.extra?.files?.length && (
                    <ul aria-label="Attached files" className="mb-1.5 flex max-w-full flex-wrap justify-end gap-1.5">
                      {m.extra.files.map((f, n) => (
                        <li key={n} className="flex max-w-full items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-muted">
                          <FileText size={13} className="shrink-0" />
                          <span dir="auto" className="min-w-0 truncate">
                            {f.name}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div dir="auto" className="max-w-full rounded-2xl bg-soft px-4 py-2.5 text-[0.9375rem] break-words whitespace-pre-wrap">
                    {m.content}
                  </div>
                  {!busy && model && (
                    <button
                      type="button"
                      onClick={() => setEditing({ id: m.id, text: m.content })}
                      className="-mb-5 inline-flex min-h-8 items-center gap-1.5 rounded px-1.5 text-xs text-muted transition-opacity hover:text-ink pointer-fine:opacity-0 pointer-fine:group-hover/me:opacity-100 pointer-fine:focus-visible:opacity-100"
                    >
                      <Pencil size={13} /> Edit
                    </button>
                  )}
                </div>
              )
            ) : (
              <article key={m.id} className="min-w-0">
                <Reasoning text={m.reasoning} active={false} />
                {m.content ? <Markdown text={m.content} /> : <p className="text-sm text-muted">The answer ended while the model was still thinking.</p>}
                {m.status === "length" && (
                  <div className="mt-3">
                    <Notice tone="warn">The model ran out of room and stopped early. Raise the context size in Settings, or start a new chat.</Notice>
                  </div>
                )}
                <Sources list={m.extra?.sources} />
                <footer className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-muted">
                  <CopyButton text={() => m.content} />
                  {m.content && <ListenButton text={m.content} onError={setError} />}
                  {i === messages.length - 1 && !busy && model && (
                    <button type="button" className="inline-flex min-h-8 items-center gap-1.5 hover:text-ink" onClick={() => void ask({ regenerate: true })}>
                      <RotateCcw size={14} /> Regenerate
                    </button>
                  )}
                  <span>
                    {nameOf(m.model)}
                    {m.status === "stopped" && ", stopped"}
                  </span>
                  {m.tps && <span className="font-mono">{m.tps} tok/s</span>}
                </footer>
              </article>
            ),
          )}
          {live && <LiveAnswer live={live} name={nameOf(live.model)} />}
          {sending && !live && messages && <Working>Getting the answer...</Working>}
          {error && <Notice tone="bad">{error}</Notice>}
          {!busy && last?.role === "user" && model && (
            <Button className="self-start" onClick={() => void ask({ regenerate: true })}>
              <RotateCcw size={15} /> Get an answer
            </Button>
          )}
        </div>
      </div>
      <div className={`flex flex-col px-3 pb-3 sm:px-4 sm:pb-4 ${start ? "roomy:mb-auto" : ""}`}>
        <form
          className="relative mx-auto w-full max-w-3xl rounded-2xl border border-line bg-panel shadow-sm focus-within:border-muted dark:border-transparent dark:focus-within:border-edge"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {menu && <PickMenu list={matches} at={Math.min(at, matches.length - 1)} onHover={setAt} onPick={pick} />}
          {(persona || base) && (
            <div className="flex flex-wrap gap-2 px-3 pt-3">
              {persona && <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-soft pl-2.5 text-sm">
                <span dir="auto" className="min-w-0 truncate">
                  {persona.name}
                </span>
                <IconButton label={`Stop using ${persona.name}`} className="sm:size-7" disabled={busy} onClick={() => pickPersona(null)}>
                  <X size={14} />
                </IconButton>
              </span>}
              {base && (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-soft pl-2.5 text-sm">
                  <BookOpen size={14} className="shrink-0 text-muted" />
                  <span dir="auto" className="min-w-0 truncate">
                    {base.name}
                  </span>
                  <IconButton label={`Stop using ${base.name}`} className="sm:size-7" disabled={busy} onClick={() => setBaseId(null)}>
                    <X size={14} />
                  </IconButton>
                </span>
              )}
            </div>
          )}
          <Files files={files} reading={reading} model={model} onChange={setFiles} />
          <textarea
            ref={box}
            id="composer"
            aria-controls={menu ? "picks" : undefined}
            aria-activedescendant={menu && matches.length ? `pick-${Math.min(at, matches.length - 1)}` : undefined}
            onPaste={(e) => {
              // Office apps put a picture next to the text. The text is what people want then.
              const pasted = [...e.clipboardData.files];
              if (!pasted.length || e.clipboardData.types.includes("text/plain")) return;
              e.preventDefault();
              void attach(pasted);
            }}
            rows={1}
            dir="auto"
            value={text}
            aria-label="Message"
            placeholder={model || !models ? "Ask anything, or type / for more" : "Download a model to start"}
            onChange={(e) => {
              setText(e.target.value);
              if (handover) handover.text = e.target.value;
              setAt(0);
              setBaseMenu(false);
            }}
            onKeyDown={(e) => {
              if (menu && !e.nativeEvent.isComposing) {
                const n = matches.length;
                const now = Math.min(at, n - 1);
                if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  return setAt((now + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                }
                if (n && !e.shiftKey && (e.key === "Enter" || e.key === "Tab")) {
                  e.preventDefault();
                  return pick(matches[now]);
                }
                if (e.key === "Escape") {
                  setBaseMenu(false);
                  return setClosedMenu(text);
                }
              }
              // On touch keyboards Enter makes a new line. isComposing covers input methods for other scripts.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia("(pointer: coarse)").matches) {
                e.preventDefault();
                if (!busy) send();
              }
            }}
            className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base outline-none sm:text-[0.9375rem]"
          />
          {/* Two rows on a phone, so the model name stays readable. */}
          <div className="flex flex-wrap items-center justify-end gap-1 p-2">
            <div className="flex min-w-0 basis-full items-center gap-1 sm:flex-1 sm:basis-0">
            {installed.length > 0 ? (
              <Select
                bare
                label="Model"
                value={active ?? ""}
                disabled={busy}
                onChange={(id) => pickModel(id).catch((err: Error) => setError(err.message))}
                options={installed.map((m) => ({ value: m.id, label: m.name, note: m.tps ? `${m.tps} tok/s` : undefined }))}
              />
            ) : !models ? null : (
              <Link href="/models" className="px-2 text-sm text-accent underline underline-offset-2">
                Choose a model
              </Link>
            )}
            {model?.thinking === "toggle" && (
              <button type="button" aria-pressed={thinking} title="Slower, better at hard questions" onClick={toggleThinking} className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-muted hover:bg-soft aria-pressed:bg-soft aria-pressed:font-medium aria-pressed:text-ink sm:min-h-8">
                <Brain size={16} /> Think
              </button>
            )}
            {model?.thinking === "always" && <span className="hidden px-2 text-sm text-muted sm:inline">Always thinks first</span>}
            <Select
              bare
              label="Answer length"
              value={length}
              onChange={changeLength}
              options={[
                { value: "short", label: "Short" },
                { value: "normal", label: "Normal" },
                { value: "detailed", label: "Detailed" },
              ]}
            />
            </div>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Files"
              onChange={(e) => {
                void attach([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            {bases.length > 0 && (
              <IconButton
                label="Answer from a knowledge base"
                aria-expanded={baseMenu}
                onClick={() => {
                  setAt(0);
                  setBaseMenu(!baseMenu);
                  box.current?.focus();
                }}
              >
                <BookOpen size={16} />
              </IconButton>
            )}
            <IconButton label="Attach a PDF, text or code file" disabled={!model} onClick={() => picker.current?.click()}>
              <Paperclip size={16} />
            </IconButton>
            {voice !== null && <MicButton lang={voice} text={text} onText={setText} onError={setError} />}
            {live ? (
              <Button
                look="primary"
                onClick={() => {
                  if (hasMouse()) box.current?.focus();
                  call("/api/chat/stop", { method: "POST" }).catch((e: Error) => setError(e.message));
                }}
              >
                <Square size={14} fill="currentColor" /> Stop
              </Button>
            ) : (
              <button type="submit" aria-label="Send" title="Send" disabled={!canSend} className="ml-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-bg transition-opacity hover:opacity-85 disabled:opacity-30 sm:size-8">
                <ArrowUp size={17} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </form>
        {start && (
          <ul aria-label="Ideas" className={`order-first mb-3 flex gap-2 overflow-x-auto roomy:order-none roomy:mx-auto roomy:mt-4 roomy:mb-0 roomy:max-w-3xl roomy:flex-wrap roomy:justify-center ${text ? "max-sm:hidden" : ""}`}>
            {STARTERS.map((idea) => (
              <li key={idea} className="shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setText(idea);
                    box.current?.focus();
                  }}
                  className="min-h-10 rounded-full border border-line px-3.5 text-left text-muted transition-colors hover:bg-soft hover:text-ink dark:border-transparent dark:bg-panel dark:hover:bg-soft sm:min-h-8"
                >
                  {idea.replace(/[:\s]+$/, "")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EditBox({ start, last, disabled, onCancel, onSend }: { start: string; last: boolean; disabled: boolean; onCancel: () => void; onSend: (text: string) => void }) {
  const [text, setText] = useState(start);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    box.current?.setSelectionRange(start.length, start.length);
  }, [start]);
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 320)}px`;
  }, [text]);
  const send = () => void (!disabled && text.trim() && onSend(text.trim()));
  return (
    <form
      className="w-full rounded-lg border border-line bg-panel p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        ref={box}
        dir="auto"
        aria-label="Edit your message"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia("(pointer: coarse)").matches) {
            e.preventDefault();
            send();
          }
        }}
        className={`${inputClass} block resize-none`}
      />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted">{last ? "The answer will be written again." : "Everything after this message will be removed."}</span>
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" look="primary" disabled={disabled || !text.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

function LiveAnswer({ live, name }: { live: LiveState; name: string }) {
  const pct = live.progress === null ? "" : ` ${Math.round(live.progress * 100)}%`;
  return (
    <article className="min-w-0" aria-busy="true">
      <Reasoning text={live.reasoning} active={live.phase === "thinking"} />
      {live.content && <LiveMarkdown text={live.content} />}
      {live.phase === "searching" && <Working>Searching your documents...</Working>}
      {live.phase === "loading" && <Working>Loading {name} into memory. The first answer takes longer.</Working>}
      {live.phase === "reading" && <Working>Reading the conversation{pct}. A long chat takes a while the first time.</Working>}
    </article>
  );
}

const STARTERS = ["Summarize this text in five points:", "Write a short, polite email that says ", "Explain step by step how ", "Find the bug in this code:"];

function Welcome() {
  const { models, system } = useShell();
  if (!models || models.some((m) => m.installed))
    return (
      <div className="m-auto text-center">
        <h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-[1.75rem]">What do you want to know?</h2>
        <p className="mt-1.5 text-muted">{BRAND.tagline}</p>
      </div>
    );
  const starter = models.find((m) => m.isDefault) ?? models[0];
  return (
    <div className="m-auto w-full max-w-md space-y-4">
      <div>
        <h2 className="text-xl font-semibold">First, get a model</h2>
        <p className="mt-1 text-muted">
          {starter.name} is a good place to start{system && starter.fit !== "low" ? " and it fits this machine" : ""}. It downloads once, then works without the internet.
        </p>
      </div>
      <DownloadButton model={starter} />
      <Link href="/models" className="inline-block text-sm text-accent underline underline-offset-2">
        See all models
      </Link>
    </div>
  );
}
