"use client";

import { Check, Download, Gauge, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { call, gb } from "@/lib/client";
import type { ModelView } from "@/lib/types";
import { useShell } from "./shell";
import { Bar, Button, Dialog, IconButton, inputClass, Loader, Notice, PageHeader } from "./ui";

const FIT = {
  best: { label: "Best fit", tone: "text-good" },
  tight: { label: "Runs, but tight", tone: "text-warn" },
  low: { label: "Not enough RAM", tone: "text-bad" },
};

const COLUMNS = "@4xl:grid @4xl:grid-cols-[minmax(0,1fr)_7.5rem_6.5rem_4.5rem_5.5rem_11rem] @4xl:gap-x-4";

export function ModelsView() {
  const { models, system } = useShell();
  const categories = [...new Set(models?.map((m) => m.category))];
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Models" />
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="@container mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line @2xl:grid-cols-4">
            <Stat name="Memory">{system ? `${Math.round((system.ramTotal / 1024 ** 3) * 1.03)} GB` : "-"}</Stat>
            <Stat name="CPU threads">{system?.cpus ?? "-"}</Stat>
            <Stat name="Free disk">{system ? `${gb(system.diskFree, 0)} GB` : "-"}</Stat>
            <Stat name="Installed models">{models ? models.filter((m) => m.installed).length : "-"}</Stat>
          </dl>
          {system && !system.engineOnline && <Notice tone="warn">The model engine is offline, so chat will not work yet. Downloads still do.</Notice>}
          {!models && <Loader />}
          {models && (
            <div className="overflow-hidden rounded-lg border border-line bg-panel">
              <div aria-hidden="true" className={`hidden ${COLUMNS} border-b border-line bg-side px-4 py-2 text-xs font-medium text-muted`}>
                <span>Model</span>
                <span>This machine</span>
                <span>RAM needed</span>
                <span>Size</span>
                <span>Speed here</span>
                <span />
              </div>
              {categories.map((c) => (
                <section key={c} className="border-b border-line last:border-b-0">
                  <h2 className="px-4 pt-4 pb-1 text-xs font-medium text-muted">{c}</h2>
                  <ul className="divide-y divide-line">
                    {models
                      .filter((m) => m.category === c)
                      .map((m) => (
                        <ModelRow key={m.id} model={m} />
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {models && <AddCustom />}
        </div>
      </div>
    </div>
  );
}

function Stat({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="bg-panel px-4 py-3">
      <dt className="text-xs text-muted">{name}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

function ModelRow({ model: m }: { model: ModelView }) {
  const { refreshModels, pickModel, active } = useShell();
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  const [asking, setAsking] = useState(false);
  const fit = FIT[m.fit];

  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    await refreshModels().catch(() => {});
  };
  const test = async () => {
    setTesting(true);
    await run(() => call(`/api/models/${m.id}/bench`, { method: "POST" }));
    setTesting(false);
  };

  // Progress needs the full width, so it moves under the row.
  const running = isRunning(m);

  return (
    <li className="px-4 py-3">
      <div className={`${COLUMNS} @4xl:items-center`}>
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-x-2 font-medium">
            {m.name}
            {m.isDefault && <span className="rounded border border-line px-1.5 text-xs font-normal text-muted">Recommended</span>}
            {m.loaded && <span className="rounded border border-current/30 px-1.5 text-xs font-normal text-good">In memory</span>}
          </h3>
          <p className="mt-0.5 text-muted">{m.description}</p>
          <p className="mt-1 text-xs text-muted">
            <a href={m.licenseUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-ink">
              {m.license}
            </a>
            {m.licenseNote && `. ${m.licenseNote}`}
          </p>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 @lg:grid-cols-4 @4xl:contents">
          <Fact name="This machine">
            <span className={`inline-flex items-center gap-1.5 ${fit.tone}`}>
              <span className="size-1.5 shrink-0 rounded-full bg-current" /> {fit.label}
            </span>
          </Fact>
          <Fact name="RAM needed">
            {m.recommendedRamGb} GB <span className="text-muted">(min {m.minRamGb})</span>
          </Fact>
          <Fact name="Size">{gb(m.sizeBytes)} GB</Fact>
          <Fact name="Speed here">{m.tps ? `${m.tps} tok/s` : <span className="text-muted">Not tested</span>}</Fact>
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-1 @4xl:mt-0 @4xl:justify-end">
          {m.installed ? (
            <>
              {active === m.id ? (
                <span className="inline-flex min-h-8 items-center gap-1.5 px-2 text-muted">
                  <Check size={15} /> In use
                </span>
              ) : (
                <Button onClick={() => run(() => pickModel(m.id))}>Use in chat</Button>
              )}
              <IconButton label={testing ? "Testing speed..." : `Test speed of ${m.name}`} onClick={test} disabled={testing}>
                <Gauge size={16} className={testing ? "blink" : ""} />
              </IconButton>
              <IconButton label={`Delete ${m.name}`} onClick={() => setAsking(true)}>
                <Trash2 size={16} />
              </IconButton>
            </>
          ) : (
            !running && (
              <>
                <DownloadButton model={m} onError={setError} />
                {m.custom && !m.download && (
                  <IconButton label={`Remove ${m.name} from the list`} onClick={() => run(() => call(`/api/models/${m.id}`, { method: "DELETE" }))}>
                    <Trash2 size={16} />
                  </IconButton>
                )}
              </>
            )
          )}
        </div>
      </div>
      {running && (
        <div className="mt-3">
          <DownloadButton model={m} onError={setError} />
        </div>
      )}
      {(error || m.download?.error) && (
        <div className="mt-3">
          <Notice tone="bad">{error || m.download?.error}</Notice>
        </div>
      )}
      <Dialog title={`Delete ${m.name}?`} open={asking} onClose={() => setAsking(false)}>
        <p className="text-sm text-muted">This frees {gb(m.sizeBytes)} GB. Your chats are kept, and you can download the model again later.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setAsking(false)}>Keep it</Button>
          <Button
            look="danger"
            onClick={() => {
              setAsking(false);
              void run(() => call(`/api/models/${m.id}`, { method: "DELETE" }));
            }}
          >
            Delete model
          </Button>
        </div>
      </Dialog>
    </li>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="relative">
      <dt className="text-xs text-muted @4xl:sr-only">{name}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

const isRunning = (m: ModelView) => !!m.download && ["queued", "downloading", "verifying"].includes(m.download.status);

/** Pass onError to show problems somewhere else, for example under a table row. */
export function DownloadButton({ model: m, onError }: { model: ModelView; onError?: (text: string) => void }) {
  const { refreshModels } = useShell();
  const [error, setError] = useState("");
  const [warn, setWarn] = useState(false);
  const d = m.download;

  const report = onError ?? setError;
  const send = async (method: "POST" | "DELETE") => {
    report("");
    setWarn(false);
    try {
      await call(`/api/models/${m.id}/download`, { method });
    } catch (e) {
      report((e as Error).message);
    }
    await refreshModels().catch(() => {});
  };
  const start = () => (m.fit === "low" ? setWarn(true) : void send("POST"));
  const running = isRunning(m);

  return (
    <div className={running || !onError ? "w-full space-y-2" : "contents"}>
      {running && d ? (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-sm text-muted">
              {d.status === "queued" ? "Waiting for the current download" : d.status === "verifying" ? "Checking the file" : `${gb(d.received, 2)} of ${gb(d.total, 2)} GB`}
            </p>
            <Bar value={d.received / d.total} label={`Download of ${m.name}`} />
          </div>
          <Button onClick={() => send("DELETE")}>Cancel</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button look={onError ? "plain" : "primary"} onClick={start}>
            <Download size={16} /> {d ? `Resume (${Math.round((d.received / d.total) * 100)}%)` : onError ? "Download" : `Download ${gb(m.sizeBytes)} GB`}
          </Button>
          {d && d.received > 0 && (
            <Button look="quiet" onClick={() => send("DELETE")}>
              Discard
            </Button>
          )}
        </div>
      )}
      {!onError && (error || d?.error) && <Notice tone="bad">{error || d?.error}</Notice>}
      <Dialog title="This may not run here" open={warn} onClose={() => setWarn(false)}>
        <p className="text-sm text-muted">
          {m.name} needs at least {m.minRamGb} GB of RAM and this machine has less. It may fail to load or slow everything down.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setWarn(false)}>Pick another</Button>
          <Button onClick={() => send("POST")}>Download anyway</Button>
        </div>
      </Dialog>
    </div>
  );
}

function AddCustom() {
  const { refreshModels } = useShell();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call("/api/models/custom", { body: { url } });
      setUrl("");
      await refreshModels();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }
  return (
    <section className="rounded-lg border border-line bg-panel p-4">
      <h2 className="font-semibold">Add your own</h2>
      <p className="mt-1 mb-3 text-sm text-muted">Open any .gguf file on Hugging Face and paste its link. Q4_K_M files are the best choice for a CPU. Before anything is downloaded, the app checks that the engine can run it.</p>
      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <input aria-label="Link to a GGUF file" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://huggingface.co/.../model-Q4_K_M.gguf" className={inputClass} />
        <Button type="submit" disabled={busy} className="shrink-0">
          {busy ? "Checking..." : "Add model"}
        </Button>
      </form>
      {error && (
        <div className="mt-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
    </section>
  );
}
