/** Makes a streaming answer look steady: whole words at an even speed, and no half-written markdown. */

/**
 * Tokens arrive in uneven bursts. This keeps a small reserve and lets text out at an even speed,
 * which follows the speed of the model. Times are in milliseconds.
 */
export class Pacer {
  private shown: number;
  private speed = 0;

  constructor(start = 0) {
    this.shown = start;
  }

  /** Returns how many characters of `total` to show after `dt` more time. */
  step(total: number, dt: number, ending = false): number {
    const reserve = ending ? 60 : 200;
    const t = Math.min(dt, 100);
    const waiting = Math.max(0, total - this.shown);
    this.speed += (waiting / reserve - this.speed) * (1 - Math.exp(-t / (reserve / 4)));
    this.shown = Math.min(total, this.shown + this.speed * t);
    if (total - this.shown < 0.5) this.shown = total;
    return Math.floor(this.shown);
  }
}

/**
 * How much of `text` to show so that it ends with a whole word. A word comes when the next one starts.
 * Languages without spaces, and very long words, are shown as they are.
 */
export function wholeWords(text: string, length: number): number {
  if (length >= text.length || /\s/.test(text[length])) return length;
  const start = text.slice(Math.max(0, length - 30), length).search(/\S+$/);
  if (start < 0) return length;
  const word = text.slice(Math.max(0, length - 30) + start, length);
  return word.length >= 30 || /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff]/.test(word) ? length : length - word.length;
}

type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

/** Rehype plugin: puts each word in its own element, so a new one can fade in. Code stays as it is. */
export function fadeWords() {
  const walk = (node: HastNode) => {
    if (!node.children || node.tagName === "pre" || node.tagName === "code") return;
    node.children = node.children.flatMap((c): HastNode[] => {
      if (c.type !== "text" || !c.value?.trim()) {
        walk(c);
        return [c];
      }
      return c.value.split(/(\s+)/).filter(Boolean).map((value) => (value.trim() ? { type: "element", tagName: "span", properties: { className: ["word"] }, children: [{ type: "text", value }] } : { type: "text", value }));
    });
  };
  return walk;
}

/** Cuts without splitting an emoji in half. */
export function cut(text: string, length: number): string {
  const code = text.charCodeAt(length - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length);
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
// Only starts that can never turn out to continue a list, quote or table above.
const NEW_BLOCK = /^(?:[^\s\d\-*+>|<[=_~`]|\*\*|`{3})/;

/** Splits markdown into blocks. Finished blocks never change as text is added, so they are drawn once. */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  let fence = "";
  let blank = false;
  let start = 0;
  let at = 0;
  for (const line of text.split("\n")) {
    if (!fence && blank && at > start && NEW_BLOCK.test(line)) {
      blocks.push(text.slice(start, at));
      start = at;
    }
    const mark = FENCE.exec(line);
    if (!fence && mark) fence = mark[1];
    else if (fence && mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = "";
    blank = !line.trim();
    at += line.length + 1;
  }
  blocks.push(text.slice(start));
  return blocks;
}

const inFence = (text: string) => {
  let fence = "";
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line);
    if (!fence && mark) fence = mark[1];
    else if (fence && mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = "";
  }
  return !!fence;
};

/** Tidies the block still being written, so symbols do not flash up before they turn into formatting. */
export function settle(text: string): string {
  const lines = text.split("\n");
  if (inFence(text)) {
    // The opening line waits until its language name is complete.
    if (FENCE.test(lines.at(-1)!)) return lines.slice(0, -1).join("\n");
    return text.replace(/\n\s*[`~]{1,2}$/, "");
  }
  if (!lines.at(-1)!.trim()) lines.pop();
  // A line of nothing but symbols is not decided yet: "-" could be a list, a rule or a heading.
  else if (/^\s*(?:[-*+>#=_~`\s]+|\d+[.)]?\s*)$/.test(lines.at(-1)!)) lines.pop();
  if (!lines.length) return "";

  let top = lines.length;
  while (top > 0 && lines[top - 1].trimStart().startsWith("|")) top--;
  const rows = lines.slice(top);
  // Markdown sees a table only after the line under its header, so write that line early.
  if (rows.length && rows.length < 3) {
    const cells = rows[0].trim().replace(/^\||\|$/g, "").split("|").map(settleInline);
    lines.length = top;
    if (cells.some((c) => c.trim())) lines.push(`|${cells.join("|")}|`, `|${cells.map(() => "---").join("|")}|`);
    return lines.join("\n");
  }
  const last = lines.pop()!;
  const cell = rows.length ? last.lastIndexOf("|") + 1 : 0;
  return [...lines, last.slice(0, cell) + settleInline(last.slice(cell))].join("\n");
}

/** Closes bold, italic and code that are still open, and hides symbols that are only half typed. */
function settleInline(line: string): string {
  const [lead] = /^\s*(?:[*+-]\s+|\d+[.)]\s+|>\s*|#+\s+)?/.exec(line)!;
  let body = line.slice(lead.length).replace(/!?\[([^\]]*)\]\([^)]*$/, "$1");
  if (body.replace(/`[^`]*`/g, "").includes("`")) {
    body = body.replace(/`$/, "");
    return lead + (body.replace(/`[^`]*`/g, "").includes("`") ? `${body.trimEnd()}\`` : body);
  }
  const end = /[*_~]+$/.exec(body)?.[0] ?? "";
  body = body.slice(0, body.length - end.length);
  const open = openMark(body);
  // Whatever is open gets closed here, so a real closing mark and a missing one look the same.
  if (open) return lead + body.trimEnd() + open;
  return lead + body;
}

function openMark(text: string): string {
  const plain = text.replace(/`[^`]*`/g, "");
  if (count(plain, /\*\*/g) % 2) return "**";
  return count(plain.replace(/\*\*/g, ""), /(?<![\s])\*|\*(?!\s)/g) % 2 ? "*" : "";
}

const count = (text: string, what: RegExp) => text.match(what)?.length ?? 0;
