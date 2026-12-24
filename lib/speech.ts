/** Voice in and voice out, both done by the browser. */

/** Markdown as it should be spoken: no symbols, no code. */
export function speakable(markdown: string): string {
  return markdown
    .replace(/^\s*(`{3,}|~{3,})[\s\S]*?(^\s*\1\s*$|$(?![\s\S]))/gm, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "")
    .replace(/\|/g, ", ")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~#]+/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Short pieces: some browsers go silent in the middle of a long one. */
export function pieces(text: string, max = 220): string[] {
  const out: string[] = [];
  for (const part of text.split(/(?<=[.!?۔؟।])\s+|\n+/)) {
    let rest = part.trim();
    while (rest.length > max) {
      const at = rest.lastIndexOf(" ", max);
      const end = at > 0 ? at : max;
      out.push(rest.slice(0, end));
      rest = rest.slice(end).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/** Goes by the script, because one answer can mix languages. */
export function languageOf(text: string): string {
  if (/[\u0600-\u06ff]/.test(text)) return "ur";
  if (/[\u0900-\u097f]/.test(text)) return "hi";
  return "en";
}

let run = 0;

export function stopSpeaking(): void {
  run++;
  globalThis.speechSynthesis?.cancel();
}

async function voices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices();
  if (now.length) return now;
  // Chrome fills the list a moment after the first call.
  await new Promise<void>((done) => {
    speechSynthesis.addEventListener("voiceschanged", () => done(), { once: true });
    setTimeout(done, 1500);
  });
  return speechSynthesis.getVoices();
}

/** Reads aloud with a voice that is on this device, so the text is not sent anywhere. */
export async function speak(markdown: string): Promise<void> {
  if (!("speechSynthesis" in globalThis)) throw new Error("This browser cannot read aloud.");
  stopSpeaking();
  const mine = run;
  const local = (await voices()).filter((v) => v.localService);
  const parts = pieces(speakable(markdown)).map((text) => ({ text, voice: local.find((v) => v.lang.toLowerCase().startsWith(languageOf(text))) }));
  if (!parts.length) throw new Error("There is nothing to read aloud here.");
  const usable = parts.filter((p) => p.voice);
  if (!usable.length) throw new Error("This device has no voice for this language. You can add one in its system settings.");
  for (const { text, voice } of usable) {
    if (run !== mine) return;
    await new Promise<void>((done) => {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice!;
      u.lang = voice!.lang;
      u.onend = u.onerror = () => done();
      speechSynthesis.speak(u);
    });
  }
}

type Recognition = EventTarget & { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

const recognizer = () => {
  const w = globalThis as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
export const canListen = () => !!recognizer();

/** Calls back with everything heard so far. Returns a function that stops listening. */
export function listen(lang: string, on: { text: (t: string) => void; end: (error: string) => void }): () => void {
  const r = new (recognizer()!)();
  let error = "";
  r.lang = lang || navigator.language;
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (e) => on.text(Array.from(e.results, (x) => x[0].transcript).join("").trim());
  r.onerror = (e) => {
    error = { "not-allowed": "The microphone is blocked. Allow it in the browser's site settings.", "audio-capture": "No microphone was found.", network: "The browser's speech service could not be reached.", "service-not-allowed": "This browser does not allow voice typing here.", "language-not-supported": "The browser cannot type this language by voice." }[e.error] ?? "";
  };
  r.onend = () => on.end(error);
  r.start();
  return () => r.stop();
}
