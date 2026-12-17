// Logo proxy: some coin logos live on hosts that don't allow cross-origin reads, which would leave the canvas unable to
// draw (and export) them. This fetches the image server-side and returns it with CORS open. Images only, 3 MB cap,
// cached at the edge for a day.
export const onRequestGet = async ({ request }: { request: Request }) => {
  const u = new URL(request.url).searchParams.get("u") ?? "";
  let target: URL;
  try { target = new URL(u); } catch { return new Response("bad url", { status: 400 }); }
  if (!/^https?:$/.test(target.protocol)) return new Response("bad url", { status: 400 });
  const r = await fetch(target.toString(), { headers: { accept: "image/*" }, cf: { cacheTtl: 86400, cacheEverything: true } } as RequestInit);
  const type = r.headers.get("content-type") ?? "";
  if (!r.ok || !type.startsWith("image/")) return new Response("not an image", { status: 415 });
  const len = Number(r.headers.get("content-length") ?? 0);
  if (len > 3e6) return new Response("too big", { status: 413 });
  const body = await r.arrayBuffer();
  if (body.byteLength > 3e6) return new Response("too big", { status: 413 });
  return new Response(body, { headers: { "content-type": type, "access-control-allow-origin": "*", "cache-control": "public, max-age=86400" } });
};
