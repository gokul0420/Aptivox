import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FORWARD_REQUEST = [
  "authorization",
  "content-type",
  "idempotency-key",
  "accept",
  "last-event-id",
  "user-agent",
  "origin",
  "x-forwarded-host",
  "x-forwarded-proto",
];
const DROP_RESPONSE = ["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length"];

/** Same-origin proxy to FastAPI. Streams bodies both ways so SSE and file downloads pass through. */
async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:8000";
  const url = `${base}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;

  const headers = new Headers();
  for (const h of FORWARD_REQUEST) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) headers.set("x-forwarded-for", fwd);

  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers,
    redirect: "manual",
    cache: "no-store",
    signal: req.signal,
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = req.body;
    init.duplex = "half";
  }

  let upstream: Response;
  try {
    upstream = await fetch(url, init);
  } catch {
    return Response.json({ detail: { code: "upstream_unavailable", message: "The API is not reachable. Try again shortly." } }, { status: 502 });
  }

  const out = new Headers(upstream.headers);
  // fetch decompresses encoded bodies, so their length no longer matches. Plain bodies keep it for download progress.
  const encoded = upstream.headers.has("content-encoding");
  for (const h of DROP_RESPONSE) if (h !== "content-length" || encoded) out.delete(h);
  if (out.get("content-type")?.includes("text/event-stream")) {
    out.set("cache-control", "no-cache, no-transform");
    out.set("x-accel-buffering", "no");
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE };
