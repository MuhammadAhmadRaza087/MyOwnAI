/** Types shared by the server and the browser. */
export type ThinkingMode = "toggle" | "always" | "none";
export type Fit = "best" | "tight" | "low";

export type AnswerLength = "short" | "normal" | "detailed";
/** Text taken out of an attached file. The browser gets it back without the text. */
export type ChatFile = { name: string; text: string; tokens: number };
/** A piece of the owner's documents that was given to the model for one answer. */
export type Source = { id: number; doc: string; page: number | null; text: string };
export type KnowledgeDoc = { id: string; name: string; chunks: number; ready: number; createdAt: number };
export type KnowledgeBase = { id: string; name: string; docs: KnowledgeDoc[] };
export type KnowledgeView = {
  bases: KnowledgeBase[];
  model: { id: string; name: string; sizeBytes: number; license: string; licenseUrl: string; installed: boolean; download: DownloadView | null };
  /** Pieces still to be read for search by meaning, and about how long that takes. */
  left: number;
  secondsLeft: number | null;
  error: string | null;
};
export type Persona = { id: string; name: string; prompt: string };

export type Message = {
  id: string;
  chatId: string;
  role: "user" | "assistant";
  content: string;
  reasoning: string;
  model: string | null;
  /** done, stopped (by the owner) or length (ran out of context) */
  status: "done" | "stopped" | "length";
  tokens: number | null;
  tps: number | null;
  createdAt: number;
  /** files, length and knowledge belong to a question, promptTokens and sources to an answer */
  extra?: { files?: ChatFile[]; length?: AnswerLength; knowledge?: string; promptTokens?: number; sources?: Source[] };
};

export type Chat = { id: string; title: string; model: string | null; pinned: boolean; folder: string; persona: string | null; createdAt: number; updatedAt: number };
export type ChatChange = Partial<Pick<Chat, "title" | "model" | "pinned" | "folder" | "persona" | "updatedAt">>;
export type UsageRow = { model: string | null; tokens: number; tps: number | null; promptTokens: number; createdAt: number };
export type UsageView = {
  days: { day: string; tokens: number; answers: number }[];
  models: { id: string; tokens: number; answers: number; tps: number | null }[];
  total: { tokens: number; promptTokens: number; answers: number; seconds: number };
};

export type Phase = "searching" | "loading" | "reading" | "thinking" | "writing";

export type LiveState = {
  id: string;
  chatId: string;
  model: string;
  phase: Phase;
  /** 0 to 1 while the prompt is being read */
  progress: number | null;
  content: string;
  reasoning: string;
};

export type StreamEvent =
  | { t: "snapshot"; live: LiveState }
  | { t: "phase"; phase: Phase; progress: number | null }
  | { t: "content"; v: string }
  | { t: "reasoning"; v: string }
  | { t: "done"; message: Message | null }
  | { t: "error"; error: string; message: Message | null }
  | { t: "ping" };

export type DownloadView = {
  status: "queued" | "downloading" | "verifying" | "error" | "paused";
  received: number;
  total: number;
  error?: string;
};

export type ModelView = {
  id: string;
  name: string;
  category: string;
  description: string;
  sizeBytes: number;
  minRamGb: number;
  recommendedRamGb: number;
  thinking: ThinkingMode;
  license: string;
  licenseUrl: string;
  licenseNote?: string;
  isDefault: boolean;
  custom: boolean;
  fit: Fit;
  installed: boolean;
  loaded: boolean;
  tps: number | null;
  /** how fast it reads, in tokens per second */
  readTps: number | null;
  /** the most tokens attached files may use */
  fileRoom: number;
  download: DownloadView | null;
};

export type SystemView = {
  ramTotal: number;
  ramFree: number;
  diskFree: number;
  cpus: number;
  engineOnline: boolean;
  loadedModel: string | null;
  loadingModel: string | null;
};

export type Settings = {
  systemPrompt: string;
  /** null means: use each model's own recommended value */
  temperature: number | null;
  contextSize: number;
  activeModel: string | null;
  /** minutes without a question until the model leaves the RAM, 0 for never */
  unloadAfter: number;
  thinking: boolean;
  length: AnswerLength;
  voiceInput: boolean;
  /** a language tag such as ur-PK, or empty for the browser's own */
  voiceLang: string;
  autoBackup: boolean;
  updateCheck: boolean;
  /** what a cloud API would charge, in dollars per million tokens */
  price: { input: number; output: number };
};

export type SslMode = "disable" | "require" | "verify";

/** The link to a shared chat, as its owner sees it. `waiting` counts messages that are not in it yet. */
export type ShareView = { id: string; createdAt: number; waiting: number };

/** One signed-in device, as Settings shows it. */
export type Device = { id: string; name: string; ip: string; createdAt: number; idleSeconds: number; current: boolean };

/** The owner's database does not answer, so new chats are kept on this machine for now. */
export type Offline = { kind: "sqlite" | "postgres" | "oracle"; since: number; reason: string };
