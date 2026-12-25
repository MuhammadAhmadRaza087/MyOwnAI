import { cookies } from "next/headers";
import { ZodError } from "zod";
import { clientOf, SESSION_COOKIE, sessionOf } from "./auth";
import { HOSTS } from "./env";
import { ApiError, messageOf } from "./errors";
import { touchSession } from "./sessions";

type Ctx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, params: Record<string, string>) => unknown | Promise<unknown>;

/** Browsers send Origin on writes. If it names another site, this is a cross-site request. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * A web page can point its own domain at this machine and then talk to the app as if it were the same site.
 * That trick needs a public name, so only the names the owner chose are answered.
 */
export function knownHost(host: string | null, allowed = HOSTS): boolean {
  let name: string;
  try {
    name = new URL(`http://${host ?? ""}`).hostname.replace(/\.$/, "");
  } catch {
    return false;
  }
  const ip = name.startsWith("[") || /^\d+(\.\d+){3}$/.test(name);
  return ip || !name.includes(".") || /\.(localhost|local)$/.test(name) || allowed.includes(name);
}

const MB = 1024 * 1024;

/** Stops reading a body at the limit, also when its size was not announced. Without this, one request could fill the RAM. */
export function limitBody(req: Request, max: number): Request {
  if (!req.body) return req;
  const tooBig = () => new ApiError(413, `That is too big. The limit is ${max >= MB ? `${Math.floor(max / MB)} MB` : `${Math.floor(max / 1024)} KB`}.`);
  if (Number(req.headers.get("content-length") ?? 0) > max) throw tooBig();
  let read = 0;
  const body = req.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        read += chunk.byteLength;
        if (read > max) out.error(tooBig());
        else out.enqueue(chunk);
      },
    }),
  );
  return new Request(req.url, { method: req.method, headers: req.headers, body, duplex: "half", signal: req.signal } as RequestInit);
}

/** Wraps a route: host, same-origin and owner checks, a size limit, JSON in and out, one error shape. */
export function api(handler: Handler, opts: { public?: boolean; maxBody?: number; quiet?: boolean } = {}) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    let owner = false;
    try {
      if (!knownHost(req.headers.get("host"))) throw new ApiError(403, "This address is not allowed. Add it to ALLOWED_HOSTS in the .env file, then run: docker compose up -d");
      if (req.method !== "GET" && !sameOrigin(req)) throw new ApiError(403, "Cross-site request refused.");
      const session = sessionOf((await cookies()).get(SESSION_COOKIE)?.value);
      owner = !!session;
      if (session && !opts.quiet) {
        const ip = clientOf(req);
        touchSession(session, ip === "local" ? "" : ip);
      }
      if (!opts.public && !owner) throw new ApiError(401, "Please sign in.");
      const out = await handler(limitBody(req, opts.maxBody ?? (opts.public ? 4096 : MB)), (await ctx.params) ?? {});
      return out instanceof Response ? out : Response.json(out ?? { ok: true }, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      if (e instanceof ApiError) return Response.json({ error: e.message }, { status: e.status });
      if (e instanceof ZodError) {
        const i = e.issues[0];
        return Response.json({ error: `${i.path.join(".") || "Request"}: ${i.message}` }, { status: 400 });
      }
      if (e instanceof SyntaxError) return Response.json({ error: "The request is not valid JSON." }, { status: 400 });
      console.error(e);
      return Response.json({ error: owner ? messageOf(e) : "Something went wrong. The log of the app says what." }, { status: 500 });
    }
  };
}
