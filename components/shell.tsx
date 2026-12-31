"use client";

import { BookOpen, ChartColumn, Boxes, ChevronRight, Folder, Keyboard, Link2, LogOut, Menu, Moon, MoreHorizontal, Pin, Search, Settings, Share2, SquarePen, Sun, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { call, downloadChat, gb } from "@/lib/client";
import type { Chat, ModelView, Offline, SystemView } from "@/lib/types";
import { ShareDialog } from "./share-dialog";
import { Bar, Button, Credit, Dialog, IconButton, inputClass, Loader, Logo, Notice } from "./ui";

type ShellState = {
  models: ModelView[] | null;
  system: SystemView | null;
  active: string | null;
  chats: Chat[] | null;
  refreshModels: () => Promise<void>;
  refreshChats: () => Promise<void>;
  pickModel: (id: string) => Promise<void>;
  /** Shows a new version in the sidebar, or takes the note away. */
  setUpdate: (version: string | null) => void;
};

const Ctx = createContext<ShellState | null>(null);

export function useShell(): ShellState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useShell needs <Shell>");
  return v;
}

const DAY = 86_400_000;

type Group = { name: string; list: Chat[]; folder?: boolean };

/** Pinned chats, then folders, then everything else by date. A chat shows up once. */
function groupChats(chats: Chat[]): Group[] {
  const pinned: Group = { name: "Pinned", list: [] };
  const folders = new Map<string, Group>();
  const today = new Date().setHours(0, 0, 0, 0);
  const dates: Group[] = ["Today", "Last 7 days", "Older"].map((name) => ({ name, list: [] }));
  for (const c of chats) {
    if (c.pinned) pinned.list.push(c);
    else if (c.folder) {
      const f = folders.get(c.folder) ?? { name: c.folder, list: [], folder: true };
      f.list.push(c);
      folders.set(c.folder, f);
    } else dates[c.updatedAt >= today ? 0 : c.updatedAt >= today - 6 * DAY ? 1 : 2].list.push(c);
  }
  return [pinned, ...[...folders.values()].sort((a, b) => a.name.localeCompare(b.name)), ...dates].filter((g) => g.list.length);
}

export function Shell({ children }: { children: ReactNode }) {
  const [models, setModels] = useState<ModelView[] | null>(null);
  const [system, setSystem] = useState<SystemView | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [liveChat, setLiveChat] = useState<string | null>(null);
  const [shared, setShared] = useState<string[]>([]);
  const [chatError, setChatError] = useState("");
  const [offline, setOffline] = useState<Offline | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  const [help, setHelp] = useState(false);
  const [update, setUpdate] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const queryRef = useRef("");

  const refreshModels = useCallback(async () => {
    const r = await call<{ models: ModelView[]; system: SystemView; active: string | null }>("/api/models");
    setModels(r.models);
    setSystem(r.system);
    setActive(r.active);
  }, []);

  const refreshChats = useCallback(async () => {
    const q = queryRef.current;
    try {
      const r = await call<{ chats: Chat[]; live: string | null; shared: string[]; offline: Offline | null }>(`/api/chats?q=${encodeURIComponent(q)}`);
      if (q !== queryRef.current) return;
      setChats(r.chats);
      setLiveChat(r.live);
      setShared(r.shared);
      setOffline(r.offline);
      setChatError("");
    } catch (e) {
      setChatError((e as Error).message);
    }
  }, []);

  const pickModel = useCallback(
    async (id: string) => {
      setActive(id);
      await call("/api/settings", { method: "PATCH", body: { activeModel: id } }).finally(refreshModels);
    },
    [refreshModels],
  );

  useEffect(() => {
    queryRef.current = query;
    const t = setTimeout(refreshChats, query ? 250 : 0);
    return () => clearTimeout(t);
  }, [query, refreshChats]);

  // The other chats come back by themselves once the database does.
  const away = !!offline;
  useEffect(() => {
    if (!away) return;
    const t = setInterval(() => void (document.hidden || refreshChats()), 15_000);
    return () => clearInterval(t);
  }, [away, refreshChats]);

  // Quick while something is downloading or loading, slow otherwise.
  const downloading = models?.some((m) => m.download && ["queued", "downloading", "verifying"].includes(m.download.status));
  const loading = !!system?.engineOnline && !!system.loadingModel;
  useEffect(() => {
    const tick = () => void (document.hidden || refreshModels().catch(() => {}));
    tick();
    const t = setInterval(tick, downloading || loading ? 1500 : 10_000);
    return () => clearInterval(t);
  }, [downloading, loading, refreshModels]);

  // Another device can end this session. This page then goes to the sign-in page by itself, at once when it comes back into view.
  useEffect(() => {
    let asking = false;
    const check = () => {
      if (asking) return;
      asking = true;
      call("/api/session").catch(() => {}).finally(() => (asking = false));
    };
    const t = setInterval(check, 3000);
    document.addEventListener("visibilitychange", check);
    addEventListener("pageshow", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
      removeEventListener("pageshow", check);
    };
  }, []);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("closed-folders") ?? "[]");
      if (Array.isArray(saved)) setClosed(saved);
    } catch {
      // Only remembers which folders were closed, so starting fresh is fine.
    }
    const check = () => call<{ latest: string | null }>("/api/update").then((r) => setUpdate(r.latest), () => {});
    void check();
    const t = setInterval(check, 6 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const toggleFolder = (name: string) => {
    const next = closed.includes(name) ? closed.filter((n) => n !== name) : [...closed, name];
    setClosed(next);
    localStorage.setItem("closed-folders", JSON.stringify(next));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.isComposing || document.querySelector("dialog[open]")) return;
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [role=listbox]");
      const mod = e.ctrlKey || e.metaKey;
      // e.code, so the letters also work with an Urdu or other keyboard layout.
      if (mod && !e.shiftKey && e.code === "KeyK") {
        setOpen(true);
        setTimeout(() => search.current?.select());
      } else if (mod && e.shiftKey && e.code === "KeyO") router.push("/");
      else if (mod && e.key === "/") setHelp(true);
      else if (!mod && !typing && e.key === "/") document.getElementById("composer")?.focus();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [router]);
  const folders = [...new Set((chats ?? []).map((c) => c.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  const value = useMemo(() => ({ models, system, active, chats, refreshModels, refreshChats, pickModel, setUpdate }), [models, system, active, chats, refreshModels, refreshChats, pickModel]);
  const nav = "flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-muted hover:bg-soft hover:text-ink aria-[current=page]:text-ink sm:min-h-8 aria-[current=page]:bg-soft aria-[current=page]:font-medium";

  return (
    <Ctx value={value}>
      <PageBar />
      <div className="flex h-dvh">
        {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={() => setOpen(false)} />}
        <aside className={`${open ? "flex" : "hidden"} fixed inset-y-0 left-0 z-30 w-64 max-w-[85vw] flex-col border-r border-line bg-side dark:border-transparent md:static md:flex`}>
          <div className="flex min-h-13 items-center justify-between px-3">
            <Link href="/" className="px-1">
              <Logo />
            </Link>
            <IconButton label="Close menu" className="md:hidden" onClick={() => setOpen(false)}>
              <X size={18} />
            </IconButton>
          </div>
          <nav aria-label="Main" className="space-y-0.5 px-3 pt-1">
            <Link href="/" className="mb-2 flex min-h-10 items-center gap-2.5 rounded-lg border border-line bg-panel px-2.5 font-medium shadow-xs hover:bg-soft dark:border-transparent sm:min-h-9">
              <SquarePen size={16} /> New chat
            </Link>
            <Link href="/models" className={nav} aria-current={pathname === "/models" ? "page" : undefined}>
              <Boxes size={16} /> Models
            </Link>
            <Link href="/knowledge" className={nav} aria-current={pathname === "/knowledge" ? "page" : undefined}>
              <BookOpen size={16} /> Knowledge
            </Link>
            <Link href="/usage" className={nav} aria-current={pathname === "/usage" ? "page" : undefined}>
              <ChartColumn size={16} /> Usage
            </Link>
          </nav>
          <div className="relative mx-3 mt-3">
            <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
            <input ref={search} type="search" aria-label="Search chats" placeholder="Search chats" value={query} onChange={(e) => setQuery(e.target.value)} className={`${inputClass} pl-8`} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            {chatError && <Notice tone="bad">{chatError}</Notice>}
            {!chats && !chatError && <Loader label="Loading chats" className="py-6" />}
            {chats?.length === 0 && !chatError && <p className="px-2.5 py-3 text-sm text-muted">{query ? "No chat matches that." : "Your chats will show up here."}</p>}
            {groupChats(chats ?? []).map(({ name, list, folder }) => {
              // A search has to show what it found, also inside a closed folder.
              const shown = !folder || !!query || !closed.includes(name);
              return (
                <section key={`${folder ? "folder" : "group"}-${name}`}>
                  {folder ? (
                    <h2 className="pt-2">
                      <button type="button" aria-expanded={shown} onClick={() => toggleFolder(name)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted hover:text-ink sm:min-h-7">
                        <ChevronRight size={13} className={`shrink-0 transition-transform ${shown ? "rotate-90" : ""}`} />
                        <Folder size={13} className="shrink-0" />
                        <span dir="auto" className="min-w-0 truncate">
                          {name}
                        </span>
                        <span className="ml-auto font-normal">{list.length}</span>
                      </button>
                    </h2>
                  ) : (
                    <h2 className="px-2.5 pt-3 pb-1 text-xs font-medium text-muted">{name}</h2>
                  )}
                  {shown && (
                    <ul>
                      {list.map((c) => (
                        <ChatRow key={c.id} chat={c} shared={shared.includes(c.id)} folders={folders} current={pathname === `/c/${c.id}`} live={liveChat === c.id} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
          {update && (
            <a href="/settings#about" className="border-t border-line px-4 py-2 text-xs font-medium text-accent hover:bg-soft">
              Version {update} is available
            </a>
          )}
          <Machine />
          <div className="flex items-center gap-0.5 border-t border-line p-2 dark:border-transparent">
            <Link href="/settings" className={`${nav} mr-auto flex-1`} aria-current={pathname === "/settings" ? "page" : undefined}>
              <Settings size={16} /> Settings
            </Link>
            <IconButton label="Keyboard shortcuts" className="pointer-coarse:hidden" onClick={() => setHelp(true)}>
              <Keyboard size={16} />
            </IconButton>
            <ThemeButton />
            <IconButton label="Sign out" onClick={() => call("/api/auth/logout", { method: "POST" }).then(() => (window.location.href = "/login"))}>
              <LogOut size={16} />
            </IconButton>
          </div>
          <Credit className="px-4.5 pb-3" />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-1 border-b border-line bg-side px-2 py-1 md:hidden">
            <IconButton label="Open menu" onClick={() => setOpen(true)}>
              <Menu size={20} />
            </IconButton>
            <Logo />
          </header>
          {offline && (
            <p role="status" className="border-b border-line bg-side px-4 py-2 text-sm text-warn sm:px-6">
              Your {offline.kind === "oracle" ? "Oracle" : "PostgreSQL"} database is not answering. New chats are kept on this machine and move over when it is back.{" "}
              <a href="/settings#database" className="font-medium underline">
                Details
              </a>
            </p>
          )}
          <main className="min-h-0 min-w-0 flex-1">{children}</main>
        </div>
        <Shortcuts open={help} onClose={() => setHelp(false)} />
      </div>
    </Ctx>
  );
}

/** A thin line at the top from the click on a link until its page is there. */
function PageBar() {
  const pathname = usePathname();
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => setTo(null), [pathname]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a");
      if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target || a.hasAttribute("download")) return;
      if (a.origin !== location.origin || a.pathname === location.pathname) return;
      setTo(a.pathname);
      clearTimeout(t);
      t = setTimeout(() => setTo(null), 15_000);
    };
    document.addEventListener("click", onClick);
    return () => {
      clearTimeout(t);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return to && <div key={to} role="progressbar" aria-label="Opening the page" className="crawl fixed inset-x-0 top-0 z-50 h-0.5 bg-spark" />;
}

function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mod = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.userAgent) ? "⌘" : "Ctrl";
  const rows: [string, string[]][] = [
    ["Search chats", [mod, "K"]],
    ["New chat", [mod, "Shift", "O"]],
    ["Go to the message box", ["/"]],
    ["Choose a persona or knowledge", ["/", "in an empty message"]],
    ["Send", ["Enter"]],
    ["New line", ["Shift", "Enter"]],
    ["Show this list", [mod, "/"]],
  ];
  return (
    <Dialog title="Keyboard shortcuts" open={open} onClose={onClose}>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([name, keys]) => (
          <div key={name} className="flex items-center justify-between gap-4 py-2">
            <dt>{name}</dt>
            <dd className="flex items-center gap-1 text-muted">
              {keys.map((k) => (k.length > 6 ? <span key={k} className="text-xs">{k}</span> : <kbd key={k} className="rounded border border-line bg-side px-1.5 py-0.5 font-mono text-xs">{k}</kbd>))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/** What the machine is doing right now. On small hardware this is the thing people keep checking. */
function Machine() {
  const { system, models } = useShell();
  if (!system) return <div className="h-19 border-t border-line dark:border-transparent" />;
  const loaded = models?.find((m) => m.id === system.loadedModel);
  const loading = models?.find((m) => m.id === system.loadingModel);
  const used = system.ramTotal - system.ramFree;
  return (
    <section aria-label="This machine" className="space-y-2 border-t border-line px-4 py-3 text-xs dark:border-transparent">
      <div className="flex justify-between">
        <span className="text-muted">RAM in use</span>
        <span className="font-mono">
          {gb(used)} / {gb(system.ramTotal)} GB
        </span>
      </div>
      <Bar value={used / system.ramTotal} label="RAM in use" />
      <div className="flex justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-muted">
          <span className={`size-1.5 shrink-0 rounded-full ${!system.engineOnline ? "bg-bad" : loading ? "animate-pulse bg-accent" : loaded ? "bg-good" : "bg-muted"}`} />
          <span className="truncate">{!system.engineOnline ? "Model engine offline" : loading ? `Loading ${loading.name}` : (loaded?.name ?? "No model in memory")}</span>
        </span>
        {!loading && loaded?.tps && <span className="shrink-0 font-mono">{loaded.tps} tok/s</span>}
      </div>
    </section>
  );
}

/** Colors the phone's status bar, or an installed app's title bar, like the sidebar. */
function paintBar() {
  const color = getComputedStyle(document.documentElement).getPropertyValue("--side").trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", color));
}

function ThemeButton() {
  useEffect(paintBar, []);
  const flip = () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    paintBar();
  };
  return (
    <IconButton label="Switch light or dark" onClick={flip}>
      <Sun size={16} className="hidden dark:block" />
      <Moon size={16} className="dark:hidden" />
    </IconButton>
  );
}

function ChatRow({ chat, folders, current, live, shared }: { chat: Chat; folders: string[]; current: boolean; live: boolean; shared: boolean }) {
  const { refreshChats, models } = useShell();
  const router = useRouter();
  const [mode, setMode] = useState<"menu" | "rename" | "delete" | "share" | null>(null);
  const [title, setTitle] = useState(chat.title);
  const [folder, setFolder] = useState(chat.folder);
  const [error, setError] = useState("");
  const close = () => {
    setMode(null);
    setError("");
  };

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      close();
      await refreshChats();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const rename = (e: FormEvent) => {
    e.preventDefault();
    void run(() => call(`/api/chats/${chat.id}`, { method: "PATCH", body: { title, folder } }));
  };
  const pin = () => run(() => call(`/api/chats/${chat.id}`, { method: "PATCH", body: { pinned: !chat.pinned } }));
  const remove = () =>
    run(async () => {
      await call(`/api/chats/${chat.id}`, { method: "DELETE" });
      if (current) router.push("/");
    });

  return (
    <li className={`group flex items-center rounded-lg hover:bg-soft ${current ? "bg-soft" : ""}`}>
      <Link href={`/c/${chat.id}`} aria-current={current ? "page" : undefined} dir="auto" className="min-w-0 flex-1 truncate py-2 pl-2.5 sm:py-1.5">
        {live && <span className="blink mr-1.5 inline-block size-2 rounded-full bg-accent" title="Writing an answer" />}
        {shared && <Link2 size={14} role="img" aria-label="Shared" className="mr-1.5 inline-block align-[-2px] text-muted" />}
        {chat.title}
      </Link>
      <IconButton label={`Options for ${chat.title}`} className="sm:size-7 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100" onClick={() => {
          setTitle(chat.title);
          setFolder(chat.folder);
          setMode("menu");
        }}>
        <MoreHorizontal size={16} />
      </IconButton>
      <Dialog title={mode === "delete" ? "Delete this chat?" : "Chat options"} open={mode !== null && mode !== "share"} onClose={() => mode !== "share" && close()}>
        {mode === "delete" ? (
          <div className="space-y-4">
            <p className="text-sm text-muted">
              "{chat.title}" and all its messages will be removed. This cannot be undone.
            </p>
            {error && <Notice tone="bad">{error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button onClick={close}>Keep it</Button>
              <Button look="danger" onClick={remove}>
                Delete chat
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={rename} className="space-y-4">
            <label className="block text-sm font-medium">
              Name
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} dir="auto" className={`${inputClass} mt-1 font-normal`} />
            </label>
            <div>
              <label className="block text-sm font-medium">
                Folder
                <input value={folder} onChange={(e) => setFolder(e.target.value)} maxLength={60} dir="auto" placeholder="None. Type a name to make one." className={`${inputClass} mt-1 font-normal`} />
              </label>
              {folders.length > 0 && (
                <div className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                  {folders.map((f) => (
                    <button key={f} type="button" aria-pressed={f === folder} onClick={() => setFolder(f === folder ? "" : f)} className="max-w-full truncate rounded-md border border-line px-2 py-1 text-xs text-muted hover:text-ink aria-pressed:bg-soft aria-pressed:text-ink">
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {error && <Notice tone="bad">{error}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={pin}>
                <Pin size={14} /> {chat.pinned ? "Unpin" : "Pin"}
              </Button>
              <Button onClick={() => setMode("share")}>
                <Share2 size={14} /> Share
              </Button>
              <Button look="danger" className="order-last sm:order-none" onClick={() => setMode("delete")}>
                Delete
              </Button>
              <Button onClick={() => run(() => downloadChat(chat.id, (id) => models?.find((m) => m.id === id)?.name ?? id ?? ""))}>
                Download
              </Button>
              <Button type="submit" look="primary" className="ml-auto">
                Save
              </Button>
            </div>
          </form>
        )}
      </Dialog>
      <ShareDialog chatId={chat.id} open={mode === "share"} onClose={close} />
    </li>
  );
}
