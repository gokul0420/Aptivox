export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Serves the backend's public config as a blocking script so the client never depends on build-time env. */
export async function GET() {
  let cfg: unknown = null;
  try {
    const res = await fetch(`${process.env.API_INTERNAL_URL}/api/config/public`, { cache: "no-store" });
    if (res.ok) cfg = await res.json();
  } catch {
    cfg = null;
  }
  const body = `window.__APP_CONFIG__=${JSON.stringify(cfg).replace(/</g, "\\u003c")};`;
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
