import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { NextApiRequest, NextApiResponse } from "next";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { loadSnapshot } from "@/data/load";
import { clientSnapshot } from "@/data/client-snapshot";
import { packedResponse } from "@/data/packed-core";
import { matchesETag } from "@/lib/etag";
import { DATA_TAG_HEADER } from "@/lib/data-cache-tag";

export const config = { api: { bodyParser: false, responseLimit: false } };
const run = promisify(execFile);
const state = globalThis as typeof globalThis & { priorsRefresh?: Promise<void> };
const localRefresh = process.env.NODE_ENV === "development" && !process.env.VERCEL;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const view = url.searchParams.get("view");
  const date = url.searchParams.get("date") ?? undefined;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "Invalid snapshot date." }, { status: 400 });
  const snapshot = await loadSnapshot(date);
  if (!snapshot) return Response.json({ error: "Snapshot not found." }, { status: 404 });
  const requestedVersion = url.searchParams.get("version");
  if (requestedVersion && requestedVersion !== snapshot.generatedAt) return Response.json({ error: "Snapshot changed. Reload to see the latest data." }, { status: 409 });
  if (view === "meta") return Response.json({ date: snapshot.date, generatedAt: snapshot.generatedAt, refreshing: !!state.priorsRefresh, canRefresh: localRefresh }, { headers: { "Cache-Control": "no-store" } });
  // `packed=2`: the current pages read the columnar form (`src/data/packed-snapshot.ts`). Plain JSON otherwise: tabs still running an older bundle ask for `packed=1` and read plain JSON just as well.
  if (view === "core") {
    const packed = url.searchParams.get("packed") === "2", cache = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";
    // The same data as last time costs a returning visitor nothing but this answer.
    const etag = `"${snapshot.generatedAt}${packed ? "-p2" : ""}"`;
    if (packed) return packedResponse(req, snapshot, new Headers({ ETag: etag, "Cache-Control": cache, ...DATA_TAG_HEADER }));
    if (matchesETag(req, etag)) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": cache, ...DATA_TAG_HEADER } });
    return Response.json({ snapshot: clientSnapshot(snapshot) }, { headers: { ETag: etag, "Cache-Control": cache, ...DATA_TAG_HEADER } });
  }
  return Response.json({ snapshot, refreshing: !!state.priorsRefresh, canRefresh: localRefresh }, { headers: { "Cache-Control": "no-store" } });
}

async function POST(req: Request) {
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? "";
  const origin = req.headers.get("origin");
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  if (!localRefresh || !loopback.includes(hostname) || (origin && origin !== `${url.protocol}//${host}`) || req.headers.get("x-priors-refresh") !== "1") {
    return Response.json({ error: "Source refresh is available only on the local development server." }, { status: 403 });
  }
  if (!state.priorsRefresh) {
    state.priorsRefresh = run(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("scripts/scrape/build.ts")], {
      cwd: process.cwd(), timeout: 300_000, maxBuffer: 2 * 1024 * 1024,
    }).then(() => undefined).finally(() => { state.priorsRefresh = undefined; });
  }
  try {
    await state.priorsRefresh;
    return GET(new Request(`${url.origin}/api/snapshot?view=core`));
  } catch {
    return Response.json({ error: "Refresh failed. The last successful snapshot is still available." }, { status: 502 });
  }
}

// Next's App Router strips Content-Encoding on the way out. Use the Node API response
// so a negotiated Brotli or gzip body reaches the browser with its matching header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const allow = "GET, HEAD, POST, OPTIONS";
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
    res.setHeader("Allow", allow);
    return res.status(req.method === "OPTIONS" ? 204 : 405).end();
  }
  const headers = new Headers();
  for (const name of ["host", "origin", "x-priors-refresh", "accept-encoding", "if-none-match"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  const protocol = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const request = new Request(new URL(req.url ?? "/", protocol + "://localhost"), { headers, method: req.method });
  const response = await (req.method === "POST" ? POST(request) : GET(request));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (req.method === "HEAD" || !response.body) return res.end();
  // Node Response bodies implement the async iterator missing from the DOM stream type.
  await pipeline(response.body as ReadableStream<Uint8Array>, res);
}
