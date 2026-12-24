import type { UsageRow, UsageView } from "./types";

const DAY = 86_400_000;

/** `offset` is the owner's distance from UTC in minutes, as the browser reports it. */
export function summarize(rows: UsageRow[], offset: number, now = Date.now(), span = 30): UsageView {
  const dayOf = (t: number) => new Date(t - offset * 60_000).toISOString().slice(0, 10);
  const days = Array.from({ length: span }, (_, i) => ({ day: dayOf(now - (span - 1 - i) * DAY), tokens: 0, answers: 0 }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  const models = new Map<string, { id: string; tokens: number; answers: number; timed: number; seconds: number }>();
  const total = { tokens: 0, promptTokens: 0, answers: 0, seconds: 0 };
  for (const r of rows) {
    const seconds = r.tps ? r.tokens / r.tps : 0;
    total.tokens += r.tokens;
    total.promptTokens += r.promptTokens;
    total.answers++;
    total.seconds += seconds;
    const d = byDay.get(dayOf(r.createdAt));
    if (d) {
      d.tokens += r.tokens;
      d.answers++;
    }
    const id = r.model ?? "";
    const m = models.get(id) ?? { id, tokens: 0, answers: 0, timed: 0, seconds: 0 };
    m.tokens += r.tokens;
    m.answers++;
    if (seconds) {
      m.timed += r.tokens;
      m.seconds += seconds;
    }
    models.set(id, m);
  }
  return {
    days,
    // Tokens over time, so one short answer does not weigh as much as a long one.
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens).map((m) => ({ id: m.id, tokens: m.tokens, answers: m.answers, tps: m.seconds ? Math.round((m.timed / m.seconds) * 10) / 10 : null })),
    total: { ...total, seconds: Math.round(total.seconds) },
  };
}
