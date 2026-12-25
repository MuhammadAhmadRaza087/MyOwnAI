"use client";

import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { call, copyText } from "@/lib/client";
import type { ShareView } from "@/lib/types";
import { useShell } from "./shell";
import { Button, Dialog, inputClass, Loader, Notice } from "./ui";

/** Such an address means something only on this computer or in this network. */
const isLocal = (host: string) => !host.includes(".") || /\.(localhost|local)$/.test(host) || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);

export function ShareDialog({ chatId, open, onClose }: { chatId: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog title="Share this chat" open={open} onClose={onClose}>
      <Body chatId={chatId} />
    </Dialog>
  );
}

function Body({ chatId }: { chatId: string }) {
  const { refreshChats } = useShell();
  const [share, setShare] = useState<ShareView | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/chats/${chatId}/share`;
  const load = useCallback(async () => setShare((await call<{ share: ShareView | null }>(path)).share), [path]);
  useEffect(() => void load().catch((e: Error) => setError(e.message)), [load]);

  async function change(method: "POST" | "DELETE") {
    setBusy(true);
    setError("");
    try {
      await call(path, { method });
      await load();
      await refreshChats();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const url = share ? `${location.origin}/s/${share.id}` : "";
  return (
    <div className="space-y-4 text-sm">
      {share === undefined && !error && <Loader className="py-6" />}
      {share === null && (
        <>
          <p className="text-muted">Anyone with the link can read this chat without a password. They cannot write in it or see your other chats.</p>
          <p className="text-muted">Thinking, attached files and passages from your documents are left out. The answers can still repeat what was in them, so read the chat first.</p>
        </>
      )}
      {share && (
        <>
          <div className="flex gap-2">
            <input readOnly aria-label="Link" value={url} dir="ltr" onFocus={(e) => e.target.select()} className={inputClass} />
            <Button
              look="primary"
              onClick={async () => {
                setCopied(await copyText(url));
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
          {isLocal(location.hostname) && <Notice tone="warn">You opened the app at a local address, so this link does not work for people outside. It needs an install on a server.</Notice>}
          <p className="text-muted">
            {share.waiting ? `${share.waiting} newer ${share.waiting === 1 ? "message is" : "messages are"} not in the link.` : "New messages stay private until you add them here."} Someone who has read or copied the chat keeps what they saw, also after you stop sharing.
          </p>
        </>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {share === null && (
        <div className="flex justify-end">
          <Button look="primary" disabled={busy} onClick={() => void change("POST")}>
            Create link
          </Button>
        </div>
      )}
      {share && (
        <div className="flex flex-wrap gap-2">
          <Button look="danger" disabled={busy} onClick={() => void change("DELETE")}>
            Stop sharing
          </Button>
          {share.waiting > 0 && (
            <Button disabled={busy} onClick={() => void change("POST")}>
              Add new messages
            </Button>
          )}
          <a href={url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex min-h-10 items-center gap-1.5 text-muted hover:text-ink sm:min-h-8">
            Open <ExternalLink size={14} />
          </a>
        </div>
      )}
    </div>
  );
}
