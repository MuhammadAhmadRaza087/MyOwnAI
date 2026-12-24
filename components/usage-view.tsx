"use client";

import { useEffect, useRef, useState } from "react";
import { call } from "@/lib/client";
import type { Settings, UsageView as Usage } from "@/lib/types";
import { useShell } from "./shell";
import { Button, Field, inputClass, Loader, Notice, PageHeader } from "./ui";

const num = (n: number) => n.toLocaleString("en");
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : num(n));
const money = (n: number) => (n === 0 ? "$0" : n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);
const time = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const dayName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en", { day: "numeric", month: "short" });

export function UsageView() {
  const { models } = useShell();
  const [u, setU] = useState<Usage | null>(null);
  const [price, setPrice] = useState<Settings["price"] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([call<Usage>(`/api/usage?offset=${new Date().getTimezoneOffset()}`), call<Settings>("/api/settings")])
      .then(([usage, s]) => {
        setU(usage);
        setPrice(s.price);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const cost = u && price ? (u.total.promptTokens * price.input + u.total.tokens * price.output) / 1e6 : 0;
  const stats = u && [
    { name: "Answers", value: num(u.total.answers) },
    { name: "Tokens written", value: short(u.total.tokens) },
    { name: "Time spent writing", value: time(u.total.seconds) },
    { name: "Same on a cloud API", value: money(cost) },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Usage" />
      <div className="@container relative min-h-0 flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
        {error && <Notice tone="bad">{error}</Notice>}
        {!stats && !error && <Loader />}
        {stats && (
          <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-line gap-px @3xl:grid-cols-4">
            {stats.map((s) => (
              <div key={s.name} className="bg-panel px-4 py-3">
                <dt className="text-xs text-muted">{s.name}</dt>
                <dd className="mt-0.5 text-lg font-semibold">{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {u && <Days days={u.days} />}
        {u && u.models.length > 0 && (
          <section className="rounded-lg border border-line bg-panel">
            <h2 className="px-4 pt-3 font-semibold">By model</h2>
            <table className="mt-2 w-full text-left">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="px-4 py-2 font-medium">Model</th>
                  <th className="px-2 py-2 text-right font-medium">Answers</th>
                  <th className="px-2 py-2 text-right font-medium">Tokens</th>
                  <th className="px-4 py-2 text-right font-medium">Average speed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {u.models.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2">{models?.find((x) => x.id === m.id)?.name ?? (m.id || "Unknown")}</td>
                    <td className="px-2 py-2 text-right">{num(m.answers)}</td>
                    <td className="px-2 py-2 text-right">{num(m.tokens)}</td>
                    <td className="px-4 py-2 text-right">{m.tps ? `${m.tps} tok/s` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {price && <Price price={price} onSaved={setPrice} />}
        {u && <p className="text-xs text-muted">Counts the chats you still have. Deleted chats and rewritten answers are not included. Reading is counted for answers written since version 0.2.0.</p>}
      </div>
    </div>
  );
}

const H = 160;

/** One series, so one color and no legend. Every value is also in the table below it. */
function Days({ days }: { days: Usage["days"] }) {
  const [at, setAt] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const peak = Math.max(...days.map((d) => d.tokens));
  const step = 10 ** Math.floor(Math.log10(Math.max(peak, 10)));
  const top = [1, 2, 5, 10].map((k) => k * step).find((v) => v >= peak) ?? peak;
  const d = at === null ? null : days[at];
  const move = (x: number) => {
    const b = plot.current!.getBoundingClientRect();
    setAt(Math.min(days.length - 1, Math.max(0, Math.floor(((x - b.left) / b.width) * days.length))));
  };
  return (
    <section className="rounded-lg border border-line bg-panel p-4">
      <h2 className="font-semibold">Tokens written per day</h2>
      <p className="text-xs text-muted">Last 30 days</p>
      {peak === 0 ? (
        <p className="py-10 text-center text-muted">No answers in the last 30 days.</p>
      ) : (
        <>
          <div className="mt-4 flex gap-2">
            <div className="flex w-10 shrink-0 flex-col justify-between text-right text-xs text-muted tabular-nums" style={{ height: H }} aria-hidden="true">
              <span className="-translate-y-1/2">{short(top)}</span>
              <span>{short(top / 2)}</span>
              <span className="translate-y-1/2">0</span>
            </div>
            <div
              ref={plot}
              role="img"
              aria-label={`Bar chart of tokens written per day. The busiest day had ${num(peak)}.`}
              tabIndex={0}
              className="relative min-w-0 flex-1 border-b border-line"
              style={{ height: H }}
              onPointerMove={(e) => move(e.clientX)}
              onPointerDown={(e) => move(e.clientX)}
              onPointerLeave={() => setAt(null)}
              onBlur={() => setAt(null)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                setAt(Math.min(days.length - 1, Math.max(0, (at ?? days.length) + (e.key === "ArrowLeft" ? -1 : 1))));
              }}
            >
              <div className="absolute inset-x-0 top-0 border-t border-line" />
              <div className="absolute inset-x-0 top-1/2 border-t border-line" />
              <div className="absolute inset-0 flex">
                {days.map((x, i) => (
                  <div key={x.day} className={`flex flex-1 items-end justify-center px-px ${i === at ? "bg-soft" : ""}`}>
                    {x.tokens > 0 && <div className="w-full max-w-6 rounded-t bg-chart" style={{ height: Math.max(2, (x.tokens / top) * H) }} />}
                  </div>
                ))}
              </div>
              {d && (
                <div role="status" className="pointer-events-none absolute top-1 z-10 rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg" style={at! < days.length / 2 ? { left: `calc(${((at! + 1) / days.length) * 100}% + 6px)` } : { right: `calc(${(1 - at! / days.length) * 100}% + 6px)` }}>
                  <span className="block font-semibold">{num(d.tokens)} tokens</span>
                  <span className="text-muted">
                    {dayName(d.day)}, {d.answers} {d.answers === 1 ? "answer" : "answers"}
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="mt-1 ml-12 flex justify-between text-xs text-muted" aria-hidden="true">
            <span>{dayName(days[0].day)}</span>
            <span>{dayName(days[Math.floor(days.length / 2)].day)}</span>
            <span>Today</span>
          </div>
          <details className="mt-3 text-sm">
            <summary className="text-muted hover:text-ink">Show as a table</summary>
            <table className="mt-2 w-full max-w-sm text-left tabular-nums">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-1 font-medium">Day</th>
                  <th className="py-1 text-right font-medium">Answers</th>
                  <th className="py-1 text-right font-medium">Tokens</th>
                </tr>
              </thead>
              <tbody>
                {days
                  .filter((x) => x.answers)
                  .reverse()
                  .map((x) => (
                    <tr key={x.day}>
                      <td className="py-1">{dayName(x.day)}</td>
                      <td className="py-1 text-right">{x.answers}</td>
                      <td className="py-1 text-right">{num(x.tokens)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}

function Price({ price, onSaved }: { price: Settings["price"]; onSaved: (p: Settings["price"]) => void }) {
  const [input, setInput] = useState(String(price.input));
  const [output, setOutput] = useState(String(price.output));
  const [note, setNote] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  return (
    <form
      className="space-y-3 rounded-lg border border-line bg-panel p-4"
      onSubmit={(e) => {
        e.preventDefault();
        call<Settings>("/api/settings", { method: "PATCH", body: { price: { input: Number(input), output: Number(output) } } })
          .then((s) => {
            onSaved(s.price);
            setNote({ tone: "good", text: "Saved." });
          })
          .catch((err: Error) => setNote({ tone: "bad", text: err.message }));
      }}
    >
      <div>
        <h2 className="font-semibold">Cloud price to compare with</h2>
        <p className="text-xs text-muted">Dollars per million tokens. It starts with the list price of GPT-5.4 mini from December 2026. Prices change, so enter today's. Your electricity or server is not part of this.</p>
      </div>
      <div className="grid max-w-md grid-cols-2 gap-3">
        <Field label="Reading (input)">
          <input type="number" min="0" step="any" required value={input} onChange={(e) => setInput(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Writing (output)">
          <input type="number" min="0" step="any" required value={output} onChange={(e) => setOutput(e.target.value)} className={inputClass} />
        </Field>
      </div>
      <Button type="submit">Save price</Button>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
    </form>
  );
}
