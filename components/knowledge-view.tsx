"use client";

import { FileText, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { call, gb, readUpload } from "@/lib/client";
import type { KnowledgeBase, KnowledgeView as View } from "@/lib/types";
import { Bar, Button, Dialog, IconButton, inputClass, Loader, Notice, PageHeader } from "./ui";

const wait = (s: number) => (s < 60 ? "less than a minute" : s < 5400 ? `about ${Math.round(s / 60)} min` : `about ${(s / 3600).toFixed(1)} hours`);

export function KnowledgeView() {
  const [v, setV] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [offline, setOffline] = useState("");
  const refresh = useCallback(async () => {
    setV(await call<View>("/api/knowledge"));
    setOffline("");
  }, []);
  const d = v?.model.download;
  const active = !!v && (v.left > 0 || (!!d && ["queued", "downloading", "verifying"].includes(d.status)));
  useEffect(() => {
    const tick = () => void (document.hidden || refresh().catch((e: Error) => setOffline(e.message)));
    tick();
    const t = setInterval(tick, active ? 1500 : 15_000);
    return () => clearInterval(t);
  }, [active, refresh]);

  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
      await refresh();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => call("/api/knowledge", { body: { name } }))) setName(null);
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Knowledge">
        {!!v?.bases.length && (
          <Button onClick={() => setName("")}>
            <Plus size={16} /> New
          </Button>
        )}
      </PageHeader>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-3xl space-y-4 p-4 sm:p-6">
          <p className="text-muted">Add documents once, then ask about them in any chat. Choose a knowledge base with the book button in the message box, or by typing /.</p>
          {(error || offline) && <Notice tone="bad">{error || offline}</Notice>}
          {!v && !error && !offline && <Loader />}
          {v && !v.model.installed && <SearchModel view={v} onAction={(method) => void run(() => call(`/api/models/${v.model.id}/download`, { method }))} />}
          {v?.model.installed && v.left > 0 && (
            <p role="status" className="text-sm text-muted">
              {v.error ? `Reading is on hold and tries again by itself: ${v.error}` : `Reading documents for search by meaning${v.secondsLeft === null ? "" : `, ${wait(v.secondsLeft)} left`}. It pauses while an answer is written. You can already ask.`}
            </p>
          )}
          {name !== null && (
            <form onSubmit={create} className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-panel p-4">
              <label className="min-w-0 flex-1 basis-56 text-sm font-medium">
                Name
                <input autoFocus required maxLength={60} dir="auto" value={name} placeholder="Company handbook" onChange={(e) => setName(e.target.value)} className={`${inputClass} mt-1 font-normal`} />
              </label>
              <Button type="submit" look="primary">
                Create
              </Button>
              <Button onClick={() => setName(null)}>Cancel</Button>
            </form>
          )}
          {v?.bases.length === 0 && name === null && (
            <div className="rounded-lg border border-line bg-panel px-4 py-10 text-center">
              <h2 className="font-semibold">No knowledge base yet</h2>
              <p className="mx-auto mt-1 mb-4 max-w-md text-sm text-muted">Make one for each subject, such as your notes or a company handbook. Smaller, focused ones give better answers.</p>
              <Button look="primary" onClick={() => setName("")}>
                <Plus size={16} /> New knowledge base
              </Button>
            </div>
          )}
          {v?.bases.map((b) => <Base key={b.id} base={b} reads={v.model.installed} run={run} />)}
        </div>
      </div>
    </div>
  );
}

function SearchModel({ view: { model: m }, onAction }: { view: View; onAction: (method: "POST" | "DELETE") => void }) {
  const d = m.download;
  const running = d && ["queued", "downloading", "verifying"].includes(d.status);
  const mb = Math.round(m.sizeBytes / 1e6);
  return (
    <section className="space-y-3 rounded-lg border border-line bg-panel p-4">
      <div>
        <h2 className="font-semibold">Search by meaning</h2>
        <p className="mt-0.5 text-sm text-muted">
          Without it, a question only finds documents that use the same words. {m.name} also finds the right part when the words or the language differ. It is {mb} MB, uses about 0.5 GB of RAM while it works, and runs on this machine.{" "}
          <a href={m.licenseUrl} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-2">
            {m.license}
          </a>
        </p>
      </div>
      {running ? (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-sm text-muted">{d.status === "queued" ? "Waiting for the current download" : d.status === "verifying" ? "Checking the file" : `${Math.round(d.received / 1e6)} of ${mb} MB`}</p>
            <Bar value={d.received / d.total} label={`Download of ${m.name}`} />
          </div>
          <Button onClick={() => onAction("DELETE")}>Cancel</Button>
        </div>
      ) : (
        <Button look="primary" onClick={() => onAction("POST")}>
          {d?.received ? "Resume download" : `Download ${gb(m.sizeBytes)} GB`}
        </Button>
      )}
      {d?.error && <Notice tone="bad">{d.error}</Notice>}
    </section>
  );
}

function Base({ base, reads, run }: { base: KnowledgeBase; reads: boolean; run: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [rename, setRename] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function add(files: File[]) {
    if (busy || !files.length) return;
    const bad: string[] = [];
    setFailed([]);
    // One at a time, so several big PDFs do not fill the memory of a small machine.
    for (const [i, f] of files.entries()) {
      setBusy(`Adding ${f.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ""}...`);
      await run(async () => {
        await readUpload(f, undefined, `/api/knowledge/${base.id}/files`).catch((e: Error) => bad.push(e.message));
      });
    }
    setFailed(bad);
    setBusy("");
  }

  return (
    <section
      aria-label={base.name}
      className={`rounded-lg border bg-panel ${over ? "border-accent" : "border-line"}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        void add([...e.dataTransfer.files]);
      }}
    >
      <header className="flex items-center gap-1 py-2 pr-2 pl-4">
        <h2 dir="auto" className="min-w-0 flex-1 truncate font-semibold">
          {base.name}
        </h2>
        <Button disabled={!!busy} onClick={() => input.current?.click()}>
          <Upload size={15} /> Add files
        </Button>
        <IconButton label={`Rename ${base.name}`} onClick={() => setRename(base.name)}>
          <Pencil size={15} />
        </IconButton>
        <IconButton label={`Delete ${base.name}`} onClick={() => setRemove(true)}>
          <Trash2 size={15} />
        </IconButton>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          aria-label={`Files for ${base.name}`}
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </header>
      {base.docs.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line">
          {base.docs.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-1 pr-2 pl-4 text-sm">
              <FileText size={15} className="shrink-0 text-muted" />
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {d.name}
              </span>
              {reads && d.ready < d.chunks && <span className="shrink-0 text-xs text-muted tabular-nums">{Math.floor((d.ready / d.chunks) * 100)}% read</span>}
              <IconButton label={`Remove ${d.name}`} onClick={() => void run(() => call(`/api/knowledge/${base.id}/files?doc=${d.id}`, { method: "DELETE" }))}>
                <Trash2 size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line px-4 py-6 text-center text-sm text-muted">Drop PDF, text or code files here. Each can be up to 20 MB.</p>
      )}
      {(busy || failed.length > 0) && (
        <div className="space-y-2 border-t border-line p-4">
          {busy && <p className="blink truncate text-sm text-muted">{busy}</p>}
          {failed.map((f) => (
            <Notice key={f} tone="bad">
              {f}
            </Notice>
          ))}
        </div>
      )}
      <Dialog title="Rename" open={rename !== null} onClose={() => setRename(null)}>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => call(`/api/knowledge/${base.id}`, { method: "PATCH", body: { name: rename } }))) setRename(null);
          }}
        >
          <input required maxLength={60} dir="auto" aria-label="Name" value={rename ?? ""} onChange={(e) => setRename(e.target.value)} className={inputClass} />
          <div className="flex justify-end">
            <Button type="submit" look="primary">
              Save
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog title="Delete this knowledge base?" open={remove} onClose={() => setRemove(false)}>
        <p className="mb-4 text-sm text-muted">
          "{base.name}" and its {base.docs.length} {base.docs.length === 1 ? "document" : "documents"} will be removed from the app. Answers you already have keep the passages they used.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setRemove(false)}>Keep it</Button>
          <Button look="danger" onClick={() => void run(() => call(`/api/knowledge/${base.id}`, { method: "DELETE" }))}>
            Delete
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
