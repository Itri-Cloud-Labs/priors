import Negotiator from "negotiator";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { readRuntimeFile } from "@/lib/runtime-files";
import { coreSnapshot } from "./client-snapshot";
import { packSnapshot } from "./packed-snapshot";
import type { Snapshot } from "./types";

export const packedJSON = (snapshot: Snapshot) => JSON.stringify({ snapshot: packSnapshot(coreSnapshot(snapshot)) });
const compress = promisify(brotliCompress), gzipAsync = promisify(gzip);
type Bodies = { identity?: string; br?: Promise<Buffer>; gzip?: Promise<Buffer> };
const bodies = new WeakMap<Snapshot, Bodies>();

// The build's file covers the bundled snapshot. A newer live snapshot must never inherit its bytes.
async function brotli(snapshot: Snapshot, json: () => string) {
  if (process.env.NODE_ENV === "production") {
    const file = await readRuntimeFile("data/snapshots/core.br").catch(() => null);
    const end = file?.indexOf(10) ?? -1;
    if (file && end > 0 && file.toString("utf8", 0, end) === snapshot.generatedAt) return file.subarray(end + 1);
  }
  return compress(json(), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
}

export async function packedResponse(req: Request, snapshot: Snapshot, headers: Headers) {
  // Workers manages compression at the edge. Its Cache API shares one decoded representation.
  const worker = process.env.PRIORS_CLOUDFLARE === "1";
  const negotiator = new Negotiator({ headers: { "accept-encoding": req.headers.get("accept-encoding") ?? "" } });
  // Negotiator 1.1 supports a server tie-break order. The published types still describe 0.6.
  const choose: (available: string[], options: { preferred: string[] }) => string | undefined = negotiator.encoding.bind(negotiator);
  const formats = ["br", "gzip", "identity"];
  const encoding = worker ? "identity" : choose(formats, { preferred: formats });
  if (!worker) headers.append("Vary", "Accept-Encoding");
  if (!encoding) return new Response(null, { status: 406, headers: { Vary: "Accept-Encoding" } });
  const tag = headers.get("ETag")!;
  headers.set("ETag", "W/" + tag);
  if (req.headers.get("if-none-match")?.split(",").some(t => t.trim().replace(/^W\//, "") === tag || t.trim() === "*"))
    return new Response(null, { status: 304, headers });

  let entry = bodies.get(snapshot);
  if (!entry) { entry = {}; bodies.set(snapshot, entry); }
  const json = () => entry.identity ??= packedJSON(snapshot);
  headers.set("Content-Type", "application/json");
  if (encoding === "identity") return new Response(json(), { headers });
  const key = encoding === "br" ? "br" : "gzip";
  const pending = entry[key] ??= (key === "br" ? brotli(snapshot, json) : gzipAsync(json())).catch(error => {
    delete entry[key];
    throw error;
  });
  headers.set("Content-Encoding", key);
  return new Response(new Uint8Array(await pending), { headers });
}
