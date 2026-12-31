"use client";

import { Archive, Download, Monitor, Plus, RefreshCw, Smartphone, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BRAND } from "@/lib/brand";
import { call, gb } from "@/lib/client";
import pkg from "../package.json";
import type { Device, Persona, Settings, SslMode } from "@/lib/types";
import { canListen } from "@/lib/speech";
import { Select } from "./select";
import { useShell } from "./shell";
import { Button, Dialog, Field, IconButton, inputClass, Loader, Notice, PageHeader } from "./ui";

type Result = { tone: "good" | "bad"; text: string } | null;

const TABS = [
  { id: "answers", name: "Answers", view: Answers },
  { id: "personas", name: "Personas", view: Personas },
  { id: "voice", name: "Voice", view: Voice },
  { id: "database", name: "Database", view: DatabaseSection },
  { id: "backup", name: "Backup", view: Backup },
  { id: "password", name: "Password", view: Password },
  { id: "about", name: "About", view: About },
];

export function SettingsView() {
  const [tab, setTab] = useState("answers");
  // The hash keeps the open tab across a reload.
  useEffect(() => {
    const read = () => setTab(TABS.find((t) => `#${t.id}` === location.hash)?.id ?? "answers");
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const View = TABS.find((t) => t.id === tab)!.view;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" />
      <nav aria-label="Settings sections" className="flex shrink-0 gap-5 overflow-x-auto overflow-y-hidden border-b border-line px-4 sm:px-6">
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined} className="border-b-2 border-transparent py-2.5 text-muted hover:text-ink aria-[current=page]:border-accent aria-[current=page]:font-medium aria-[current=page]:text-ink">
            {t.name}
          </a>
        ))}
      </nav>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-2xl p-4 sm:p-6">
          <View />
        </div>
      </div>
    </div>
  );
}

function Section({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-0.5 mb-5 text-muted">{intro}</p>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Answers() {
  const [s, setS] = useState<Settings | null>(null);
  const [result, setResult] = useState<Result>(null);
  useEffect(() => {
    call<Settings>("/api/settings")
      .then(setS)
      .catch((e: Error) => setResult({ tone: "bad", text: e.message }));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    try {
      const { systemPrompt, temperature, contextSize, unloadAfter } = s;
      setS(await call<Settings>("/api/settings", { method: "PATCH", body: { systemPrompt, temperature, contextSize, unloadAfter } }));
      setResult({ tone: "good", text: "Saved." });
    } catch (err) {
      setResult({ tone: "bad", text: (err as Error).message });
    }
  }

  return (
    <Section title="Answers" intro="These apply to every chat.">
      {!s && !result && <Loader />}
      {s && (
        <form onSubmit={save} className="space-y-4" onChange={() => setResult(null)}>
          <Field label="Instructions for the model">
            <textarea rows={4} dir="auto" value={s.systemPrompt} onChange={(e) => setS({ ...s, systemPrompt: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Creativity" hint="Low is focused, high is varied.">
              <Select
                label="Creativity"
                value={String(s.temperature ?? "auto")}
                onChange={(v) => {
                  setS({ ...s, temperature: v === "auto" ? null : Number(v) });
                  setResult(null);
                }}
                options={[
                  { value: "auto", label: "Best for each model" },
                  ...[...new Set([0, 0.3, 0.7, 1, 1.3, ...(s.temperature === null ? [] : [s.temperature])])].sort((a, b) => a - b).map((t) => ({ value: String(t), label: String(t) })),
                ]}
              />
            </Field>
            <Field label="Context size" hint="How much of the chat the model can see. Bigger uses more RAM.">
              <Select
                label="Context size"
                value={String(s.contextSize)}
                onChange={(v) => {
                  setS({ ...s, contextSize: Number(v) });
                  setResult(null);
                }}
                options={[...new Set([2048, 4096, 8192, 16384, 32768, s.contextSize])]
                  .sort((a, b) => a - b)
                  .map((n) => ({ value: String(n), label: `${n.toLocaleString("en")} tokens`, note: n === 8192 ? "Default" : undefined }))}
              />
            </Field>
            <Field label="Free the RAM" hint="Unloads the model when you are not using it. It loads again as you type.">
              <Select
                label="Free the RAM"
                value={String(s.unloadAfter)}
                onChange={(v) => {
                  setS({ ...s, unloadAfter: Number(v) });
                  setResult(null);
                }}
                options={[...new Set([5, 15, 30, 60, s.unloadAfter])]
                  .filter(Boolean)
                  .sort((a, b) => a - b)
                  .map((n) => ({ value: String(n), label: `After ${n} minutes`, note: n === 15 ? "Default" : undefined }))
                  .concat({ value: "0", label: "Never", note: undefined })}
              />
            </Field>
          </div>
          <Button type="submit" look="primary">
            Save
          </Button>
        </form>
      )}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </Section>
  );
}

/** Settings that save as soon as they are changed. */
function useSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const fail = (e: Error) => setError(e.message);
  useEffect(() => void call<Settings>("/api/settings").then(setS).catch(fail), []);
  const change = (body: Partial<Settings>) => {
    setError("");
    call<Settings>("/api/settings", { method: "PATCH", body }).then(setS).catch(fail);
  };
  return { s, change, error };
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3">
      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
    </label>
  );
}

function Personas() {
  const [list, setList] = useState<Persona[] | null>(null);
  const [draft, setDraft] = useState<Persona | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    call<{ personas: Persona[] }>("/api/personas")
      .then((r) => setList(r.personas))
      .catch((e: Error) => setError(e.message));
  }, []);
  async function store(next: Persona[]) {
    setError("");
    try {
      setList((await call<{ personas: Persona[] }>("/api/personas", { method: "PUT", body: next })).personas);
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const editor = draft && (
    <form
      className="space-y-3 rounded-lg border border-line bg-panel p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void store(list!.some((p) => p.id === draft.id) ? list!.map((p) => (p.id === draft.id ? draft : p)) : [...list!, draft]);
      }}
    >
      <Field label="Name">
        <input autoFocus required maxLength={60} dir="auto" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputClass} />
      </Field>
      <Field label="Instructions" hint="Say what the model should do, how, and what to leave out. They are added to the general instructions.">
        <textarea required rows={5} maxLength={8000} dir="auto" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} className={inputClass} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" look="primary">
          Save persona
        </Button>
        <Button onClick={() => setDraft(null)}>Cancel</Button>
      </div>
    </form>
  );
  return (
    <Section title="Personas" intro="Ready-made instructions for one chat. Type / in an empty message to choose one.">
      {!list && !error && <Loader />}
      {list && (
        <>
          <ul className="space-y-2">
            {list.map((p) => (
              <li key={p.id}>
                {draft?.id === p.id ? (
                  editor
                ) : (
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-panel py-2 pr-2 pl-4">
                    <div className="min-w-0 flex-1">
                      <p dir="auto" className="truncate font-medium">
                        {p.name}
                      </p>
                      <p dir="auto" className="truncate text-sm text-muted">
                        {p.prompt}
                      </p>
                    </div>
                    <Button look="quiet" aria-label={`Edit ${p.name}`} onClick={() => setDraft(p)}>
                      Edit
                    </Button>
                    <IconButton label={`Delete ${p.name}`} onClick={() => void store(list.filter((x) => x.id !== p.id))}>
                      <Trash2 size={15} />
                    </IconButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {draft && !list.some((p) => p.id === draft.id) && editor}
          {!draft && (
            <Button onClick={() => setDraft({ id: `p-${Date.now().toString(36)}`, name: "", prompt: "" })}>
              <Plus size={16} /> Add a persona
            </Button>
          )}
        </>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </Section>
  );
}

const VOICE_LANGS = [
  { value: "", label: "Same as the browser" },
  { value: "ur-PK", label: "Urdu" },
  { value: "hi-IN", label: "Hindi" },
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-IN", label: "English (India)" },
  { value: "pa-IN", label: "Punjabi" },
  { value: "bn-BD", label: "Bengali" },
  { value: "ar-SA", label: "Arabic" },
  { value: "tr-TR", label: "Turkish" },
  { value: "es-ES", label: "Spanish" },
  { value: "fr-FR", label: "French" },
  { value: "de-DE", label: "German" },
];

function Voice() {
  const { s, change, error } = useSettings();
  const [able, setAble] = useState(true);
  useEffect(() => setAble(canListen() && isSecureContext), []);
  return (
    <Section title="Voice" intro="Type by speaking, and have answers read to you.">
      {!s && !error && <Loader />}
      {s && (
        <>
          <Toggle
            label="Voice typing"
            hint="Adds a microphone to the message box. Your browser turns speech into text, not this machine. Chrome and most other browsers send the sound to their own company to do that, so it is not private like the rest of the app."
            checked={s.voiceInput}
            onChange={(voiceInput) => change({ voiceInput })}
          />
          {s.voiceInput && !able && <Notice tone="warn">This browser cannot do it here. It needs Chrome, Edge or Safari, and an https:// address or localhost.</Notice>}
          {s.voiceInput && (
            <div className="max-w-xs">
              <Field label="Language you speak">
                <Select label="Language you speak" value={s.voiceLang} onChange={(voiceLang) => change({ voiceLang })} options={VOICE_LANGS} />
              </Field>
            </div>
          )}
          <p className="text-sm text-muted">Listening to answers is always available under each answer. It uses only voices installed on your device, so nothing is sent anywhere. If a language has no voice, add one in the device's system settings.</p>
        </>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </Section>
  );
}

type Kind = "sqlite" | "postgres" | "oracle";
type DbInfo = { kind: Kind; oracle: { user: string; hasWallet: boolean } | null; pg: { host: string; port: number; database: string; user: string; ssl: SslMode } | null; inDocker: boolean; error: string | null };
const blank = { host: "localhost", port: "5432", database: "myownai", user: "postgres", password: "", ssl: "disable" as SslMode };

const blankOracle = { connectString: "", user: "ADMIN", password: "", wallet: "", walletPassword: "" };
const OPTIONS: { kind: Kind; name: string; text: string }[] = [
  { kind: "sqlite", name: "Built in (SQLite)", text: "A single file on this machine. Right for almost everyone." },
  { kind: "postgres", name: "PostgreSQL", text: "Your own local server, or a hosted one such as Neon or Supabase." },
  { kind: "oracle", name: "Oracle", text: "Oracle's free Autonomous Database. Chats survive if this machine is lost." },
];

function DatabaseSection() {
  const { refreshChats } = useShell();
  const [info, setInfo] = useState<DbInfo | null>(null);
  const [kind, setKind] = useState<Kind>("sqlite");
  const [way, setWay] = useState<"fields" | "url">("fields");
  const [url, setUrl] = useState("");
  const [f, setF] = useState(blank);
  const [o, setO] = useState(blankOracle);
  const [copy, setCopy] = useState(true);
  const [busy, setBusy] = useState<"test" | "switch" | null>(null);
  const [changing, setChanging] = useState(false);
  const [result, setResult] = useState<Result>(null);

  const load = useCallback(async () => {
    const i = await call<DbInfo>("/api/db");
    setInfo(i);
    setKind(i.kind);
    setChanging(false);
    // Clears what was typed, so nothing secret stays on the page.
    setO({ ...blankOracle, user: i.oracle?.user ?? blankOracle.user });
    setUrl("");
    if (i.pg) {
      setF({ ...i.pg, port: String(i.pg.port), password: "" });
      setWay("fields");
    }
  }, []);
  useEffect(() => {
    load().catch((e: Error) => setResult({ tone: "bad", text: e.message }));
  }, [load]);

  // An empty password box means "the saved one" only if there is a saved one.
  const details = () => {
    if (kind === "sqlite") return undefined;
    if (kind === "oracle") {
      const none = info?.oracle ? null : "";
      return { ...o, connectString: o.connectString.trim() || none, password: o.password || none, wallet: o.wallet || none, walletPassword: o.walletPassword || none };
    }
    return way === "url" ? { url } : { ...f, password: f.password || (info?.pg ? null : "") };
  };

  async function run(what: "test" | "switch") {
    setBusy(what);
    setResult(null);
    try {
      if (what === "test") {
        const r = await call<{ chats: number }>("/api/db/test", { body: { kind, details: details() } });
        setResult({ tone: "good", text: `Connected. The tables are ready${r.chats ? ` and hold ${r.chats} chats` : ""}.` });
      } else {
        const r = await call<{ copied: number }>("/api/db/switch", { body: { kind, copy, details: details() } });
        await Promise.all([load(), refreshChats()]);
        setResult({ tone: "good", text: copy ? `Switched. ${r.copied} chats were copied. The old data is still in the old database.` : "Switched. Your old chats are still in the old database." });
      }
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    }
    setBusy(null);
  }

  // The database in use shows only that it is connected, until the owner wants to change it.
  const saved = info?.kind === kind && kind !== "sqlite" && !changing;

  const option = "flex cursor-pointer items-start gap-3 rounded-md border border-line bg-panel p-3 has-checked:border-ink";
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    setResult(null);
  };

  const setOra = (k: keyof typeof blankOracle) => (e: { target: { value: string } }) => {
    setO({ ...o, [k]: e.target.value });
    setResult(null);
  };

  return (
    <Section title="Database" intro="Where your chats are kept. The built-in one needs no setup.">
      {!info && !result && <Loader />}
      {info && (
        <>
          {info.error && <Notice tone="bad">Your current database has a problem: {info.error}</Notice>}
          <fieldset className="space-y-2">
            <legend className="sr-only">Database type</legend>
            {OPTIONS.map((x) => (
              <label key={x.kind} className={option}>
                <input type="radio" name="db" className="mt-1 accent-ink" checked={kind === x.kind} onChange={() => { setKind(x.kind); setChanging(false); setResult(null); }} />
                <span>
                  <span className="font-medium">
                    {x.name}
                    {info.kind === x.kind && <span className="ml-2 font-normal text-good">In use</span>}
                  </span>
                  <span className="block text-muted">{x.text}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {saved && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-3">
              <div>
                <p className={`font-medium ${info.error ? "text-bad" : "text-good"}`}>{info.error ? "Not answering" : "Connected"}</p>
                <p className="text-sm text-muted">The connection details are stored encrypted and are not shown here.</p>
              </div>
              <Button onClick={() => { setChanging(true); setResult(null); }}>Change connection</Button>
            </div>
          )}

          {kind === "postgres" && !saved && (
            <div className="space-y-4">
              <div className="flex gap-1" role="group" aria-label="How to connect">
                {(["fields", "url"] as const).map((w) => (
                  <Button key={w} look={way === w ? "plain" : "quiet"} aria-pressed={way === w} onClick={() => setWay(w)}>
                    {w === "fields" ? "Fill in details" : "Paste a URL"}
                  </Button>
                ))}
              </div>
              {way === "url" ? (
                <Field label="Connection URL" hint="Copy it from your provider's dashboard.">
                  <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="postgresql://user:password@host:5432/database?sslmode=require" autoComplete="off" spellCheck={false} className={`${inputClass} font-mono`} />
                </Field>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Host" hint={info.inDocker ? "localhost means this computer, not the container." : undefined}>
                    <input value={f.host} onChange={set("host")} className={inputClass} />
                  </Field>
                  <Field label="Port">
                    <input value={f.port} onChange={set("port")} inputMode="numeric" className={inputClass} />
                  </Field>
                  <Field label="Database">
                    <input value={f.database} onChange={set("database")} className={inputClass} />
                  </Field>
                  <Field label="User">
                    <input value={f.user} onChange={set("user")} autoComplete="off" className={inputClass} />
                  </Field>
                  <Field label="Password" hint={info.pg ? "Leave empty to keep the saved one." : undefined}>
                    <input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" className={inputClass} />
                  </Field>
                  <Field label="SSL">
                    <Select
                      label="SSL"
                value={f.ssl}
                      onChange={(v) => set("ssl")({ target: { value: v } })}
                      options={[
                        { value: "disable", label: "Off (local server)" },
                        { value: "require", label: "On (hosted server)" },
                        { value: "verify", label: "On, and check the certificate" },
                      ]}
                    />
                  </Field>
                </div>
              )}
            </div>
          )}

          {kind === "oracle" && !saved && (
            <div className="space-y-4">
              <Field label="Connection string" hint={info.oracle ? "Leave empty to keep the saved one." : "Oracle console > your database > Database connection. Pick TLS and copy the one ending in _low."}>
                <textarea rows={3} value={o.connectString} onChange={setOra("connectString")} placeholder="(description=(retry_count=20)...)" spellCheck={false} className={`${inputClass} font-mono`} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="User">
                  <input value={o.user} onChange={setOra("user")} autoComplete="off" className={inputClass} />
                </Field>
                <Field label="Password" hint={info.oracle ? "Leave empty to keep the saved one." : undefined}>
                  <input type="password" value={o.password} onChange={setOra("password")} autoComplete="new-password" className={inputClass} />
                </Field>
              </div>
              <details>
                <summary className="text-muted hover:text-ink">My database needs a wallet (mutual TLS)</summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Field label="Wallet file" hint={info.oracle?.hasWallet ? "A wallet is saved." : "ewallet.pem from the wallet zip."}>
                    <input type="file" accept=".pem" className={inputClass} onChange={async (e) => { const wallet = (await e.target.files?.[0]?.text()) ?? ""; setO((old) => ({ ...old, wallet })); setResult(null); }} />
                  </Field>
                  <Field label="Wallet password">
                    <input type="password" value={o.walletPassword} onChange={setOra("walletPassword")} autoComplete="new-password" className={inputClass} />
                  </Field>
                </div>
              </details>
            </div>
          )}

          {!saved && (kind !== "sqlite" || info.kind !== "sqlite") && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-ink" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Copy my current chats to the new database
              </label>
              <div className="flex flex-wrap gap-2">
                {kind !== "sqlite" && (
                  <Button onClick={() => run("test")} disabled={!!busy}>
                    {busy === "test" ? "Connecting..." : "Test connection"}
                  </Button>
                )}
                {changing && (
                  <Button look="quiet" disabled={!!busy} onClick={() => { setResult(null); load().catch((e: Error) => setResult({ tone: "bad", text: e.message })); }}>
                    Cancel
                  </Button>
                )}
                <Button look="primary" onClick={() => run("switch")} disabled={!!busy || (kind === "sqlite" && info.kind === "sqlite")}>
                  {busy === "switch" ? "Switching..." : kind === "sqlite" ? "Switch to built in" : "Use this database"}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </Section>
  );
}

type SavedBackup = { name: string; size: number; at: number; manual: boolean };

function Backup() {
  const { refreshChats } = useShell();
  const file = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Result>(null);
  const { s, change, error } = useSettings();
  const [saved, setSaved] = useState<SavedBackup[]>([]);
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState<SavedBackup | null>(null);
  useEffect(() => void call<{ backups: SavedBackup[] }>("/api/backup/auto").then((r) => setSaved(r.backups), () => {}), []);
  const when = (b: SavedBackup) => new Date(b.at).toLocaleString("en", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const size = (n: number) => (n > 1e8 ? `${gb(n)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
  const restored = (n: number) => setResult({ tone: "good", text: n ? `${n} ${n === 1 ? "chat" : "chats"} restored.` : "Every chat in that backup is already here." });

  /** Both answer with the new list. */
  async function update(path: string, method: "POST" | "DELETE", done: string) {
    setResult(null);
    setBusy(true);
    try {
      setSaved((await call<{ backups: SavedBackup[] }>(path, { method })).backups);
      setResult({ tone: "good", text: done });
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    }
    setBusy(false);
  }

  async function restoreSaved(name: string) {
    setResult(null);
    try {
      const r = await call<{ added: number }>(`/api/backup/auto/${name}`, { method: "POST" });
      await refreshChats();
      restored(r.added);
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    }
  }

  async function restore(f: File | undefined) {
    if (!f) return;
    setResult(null);
    try {
      const r = await call<{ added: number }>("/api/backup", { body: JSON.parse(await f.text()) });
      await refreshChats();
      restored(r.added);
    } catch (e) {
      setResult({ tone: "bad", text: e instanceof SyntaxError ? "That file is not a MyOwnAI backup." : (e as Error).message });
    }
    if (file.current) file.current.value = "";
  }
  return (
    <Section title="Backup" intro="Free cloud machines can be taken back without warning. Save a copy of your chats now and then.">
      <div className="flex flex-wrap gap-2">
        <Button look="primary" disabled={busy} onClick={() => void update("/api/backup/auto", "POST", "Backup saved on this machine.")}>
          <Archive size={16} /> Back up now
        </Button>
        <a href="/api/backup" download className="inline-flex min-h-10 items-center gap-1.5 rounded-md sm:min-h-8 border border-line bg-panel px-3 text-sm font-medium hover:bg-soft dark:border-transparent dark:bg-soft dark:hover:brightness-115">
          <Download size={16} /> Download backup
        </a>
        <Button onClick={() => file.current?.click()}>
          <Upload size={16} /> Restore from file
        </Button>
        <input ref={file} type="file" accept="application/json,.json" aria-label="Backup file" hidden onChange={(e) => void restore(e.target.files?.[0])} />
      </div>
      {s && (
        <div className="space-y-3 border-t border-line pt-4">
          <Toggle
            label="Back up every day"
            hint="Keeps the last 7 days on this machine. Backups you make yourself stay until you delete them. It helps after a mistake, such as a deleted chat. It does not help if the machine itself is lost, so download a copy too."
            checked={s.autoBackup}
            onChange={(autoBackup) => change({ autoBackup })}
          />
          {saved.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
              {saved.map((b) => (
                <li key={b.name} className="flex flex-wrap items-center gap-2 py-1.5 pr-2 pl-4">
                  <span className="mr-auto">
                    {when(b)}{" "}
                    <span className="text-xs text-muted">
                      {size(b.size)}, {b.manual ? "made by you" : "automatic"}
                    </span>
                  </span>
                  <a href={`/api/backup/auto/${b.name}`} download className="inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium text-muted hover:bg-soft hover:text-ink sm:min-h-8">
                    Download
                  </a>
                  <Button look="quiet" onClick={() => void restoreSaved(b.name)}>
                    Restore
                  </Button>
                  <IconButton label={`Delete the backup from ${when(b)}`} disabled={busy} onClick={() => setRemove(b)}>
                    <Trash2 size={15} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          {saved.length === 0 && s.autoBackup && <p className="text-sm text-muted">The first one is made within an hour of your first chat.</p>}
        </div>
      )}
      {(result || error) && <Notice tone={result?.tone ?? "bad"}>{result?.text ?? error}</Notice>}
      <Dialog title="Delete this backup?" open={remove !== null} onClose={() => setRemove(null)}>
        <p className="mb-4 text-muted">The backup from {remove && when(remove)} is removed from this machine for good. Your chats stay as they are.</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setRemove(null)}>Cancel</Button>
          <Button
            look="danger"
            onClick={() => {
              if (remove) void update(`/api/backup/auto/${remove.name}`, "DELETE", "Backup deleted.");
              setRemove(null);
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}

function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // A new password ends the other sessions, so the list below is loaded again.
  const [changes, setChanges] = useState(0);
  const [result, setResult] = useState<Result>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await call("/api/auth/password", { body: { current, next } });
      setCurrent("");
      setNext("");
      setChanges((n) => n + 1);
      setResult({ tone: "good", text: "Password changed. Other devices were signed out." });
    } catch (err) {
      setResult({ tone: "bad", text: (err as Error).message });
    }
  }
  return (
    <Section title="Password" intro="Anyone with this password can read your chats.">
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Current password">
            <input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          </Field>
          <Field label="New password" hint="At least 10 characters. Three or four random words work well.">
            <input type="password" required minLength={10} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
          </Field>
        </div>
        <Button type="submit">Change password</Button>
      </form>
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
      <Devices key={changes} />
    </Section>
  );
}

const ago = (s: number) => {
  if (s < 90) return "Active now";
  const [n, unit] = s < 3600 ? [s / 60, "minute"] : s < 86_400 ? [s / 3600, "hour"] : [s / 86_400, "day"];
  return `Active ${new Intl.RelativeTimeFormat("en", { numeric: "always" }).format(-Math.round(n), unit as Intl.RelativeTimeFormatUnit)}`;
};

function Devices() {
  const [list, setList] = useState<Device[] | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setList((await call<{ devices: Device[] }>("/api/auth/devices")).devices), []);
  useEffect(() => {
    load().catch((e: Error) => setResult({ tone: "bad", text: e.message }));
    const t = setInterval(() => void (document.hidden || load().catch(() => {})), 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function signOut(path: string, done: string) {
    setBusy(true);
    try {
      await call(`/api/auth/devices${path}`, { method: "DELETE" });
      setResult({ tone: "good", text: done });
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    }
    await load().catch(() => {});
    setBusy(false);
  }

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div>
        <h3 className="font-medium">Signed-in devices</h3>
        <p className="mt-0.5 text-sm text-muted">See one you do not know? Sign it out, then change your password. A device that is signed out leaves the app within a few seconds.</p>
      </div>
      {!list && !result && <Loader />}
      {list && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {list.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2 pr-2 pl-4">
              {/iPhone|iPad|Android/.test(d.name) ? <Smartphone size={18} className="shrink-0 text-muted" /> : <Monitor size={18} className="shrink-0 text-muted" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {d.name}
                  {d.current && <span className="ml-2 text-sm font-normal text-good">This device</span>}
                </p>
                <p className="text-xs text-muted">
                  {[ago(d.current ? 0 : d.idleSeconds), `signed in ${new Date(d.createdAt).toLocaleDateString("en", { day: "numeric", month: "short" })}`, d.ip].filter(Boolean).join(" · ")}
                </p>
              </div>
              {!d.current && (
                <Button look="quiet" disabled={busy} aria-label={`Sign out ${d.name}`} onClick={() => void signOut(`/${d.id}`, `${d.name} was signed out.`)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list && list.length > 1 && (
        <Button disabled={busy} onClick={() => void signOut("", "All other devices were signed out.")}>
          Sign out other devices
        </Button>
      )}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </div>
  );
}

function About() {
  const { s, change, error } = useSettings();
  const shell = useShell();
  const [update, setUpdate] = useState<{ available: boolean; latest: string | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Result>(null);
  useEffect(() => void call<{ available: boolean; latest: string | null }>("/api/update").then(setUpdate, () => {}), []);
  async function checkNow() {
    setChecking(true);
    setResult(null);
    try {
      const r = await call<{ available: boolean; latest: string | null }>("/api/update", { method: "POST" });
      setUpdate(r);
      shell.setUpdate(r.latest);
      if (!r.latest) setResult({ tone: "good", text: `You have the latest version, ${pkg.version}.` });
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    }
    setChecking(false);
  }
  const rows = [{ name: "Version", label: pkg.version, href: null }, { name: "License", label: "MIT, open source", href: null }, ...BRAND.links];
  return (
    <Section title="About MyOwnAI" intro={`${BRAND.tagline} Free and self-hosted, by Ghost Dev Explains.`}>
      <dl className="divide-y divide-line rounded-lg border border-line bg-panel">
        {rows.map((r) => (
          <div key={r.name} className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-muted">{r.name}</dt>
            <dd>
              {r.href ? (
                <a href={r.href} target="_blank" rel="noreferrer noopener" className="text-accent underline-offset-2 hover:underline">
                  {r.label}
                </a>
              ) : (
                r.label
              )}
            </dd>
          </div>
        ))}
      </dl>
      {update?.latest && (
        <div className="space-y-2 rounded-lg border border-line bg-panel p-4">
          <h3 className="font-semibold">Version {update.latest} is available</h3>
          <p className="text-sm text-muted">Download a backup first. Then run this in the app's folder on the machine it is installed on. Your chats, models and password stay.</p>
          <pre className="overflow-x-auto rounded-md border border-line bg-side px-3 py-2 font-mono text-sm">{"git pull\nbash install.sh"}</pre>
          <p className="text-sm text-muted">On Windows, use install.ps1 instead of install.sh.</p>
        </div>
      )}
      {update?.available && (
        <Button disabled={checking} onClick={() => void checkNow()}>
          <RefreshCw size={16} /> {checking ? "Checking..." : "Check for updates now"}
        </Button>
      )}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
      {s && update?.available && <Toggle label="Look for updates" hint="Asks GitHub for the newest version number twice a day. Nothing about you or your chats is sent. Updates are never installed by themselves." checked={s.updateCheck} onChange={(updateCheck) => change({ updateCheck })} />}
      {error && <Notice tone="bad">{error}</Notice>}
    </Section>
  );
}
