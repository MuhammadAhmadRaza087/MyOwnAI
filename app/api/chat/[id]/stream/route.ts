import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { SESSION_COOKIE, validSession } from "@/lib/auth";
import { subscribe } from "@/lib/generation";
import type { StreamEvent } from "@/lib/types";

/** One JSON object per line. Starts with everything written so far, so a reload can rejoin. */
export const GET = api(async (_req, { id }) => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const encoder = new TextEncoder();
  let leave: (() => void) | null = null;
  let ping: NodeJS.Timeout | undefined;
  const stop = () => {
    leave?.();
    clearInterval(ping);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: StreamEvent) => {
        try {
          // A device that was signed out must not go on reading an answer it had already opened.
          if (!validSession(token)) {
            stop();
            return controller.close();
          }
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
          if (e.t === "done" || e.t === "error") {
            stop();
            controller.close();
          }
        } catch {
          stop();
        }
      };
      leave = subscribe(id, send);
      if (!leave) return send({ t: "done", message: null });
      // Slow models can be silent for minutes. Proxies drop a connection that says nothing.
      ping = setInterval(() => send({ t: "ping" }), 15_000);
    },
    cancel: stop,
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
});
