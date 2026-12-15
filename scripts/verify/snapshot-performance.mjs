// Compare two production servers on the same snapshot. Keep the wire bytes for encoding checks.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

const before = process.env.BEFORE ?? "http://127.0.0.1:48798";
const after = process.env.BASE ?? "http://127.0.0.1:48799";
const route = "/api/snapshot?view=core&packed=2";
const browser = "gzip, deflate, br";

async function measure(base, encoding, suffix = "", etag) {
  const url = new URL(route + suffix, base);
  const get = url.protocol === "https:" ? httpsGet : httpGet;
  const start = performance.now();
  const response = await new Promise((resolve, reject) => {
    const req = get(url, { headers: { "Accept-Encoding": encoding, ...(etag && { "If-None-Match": etag }) } }, resolve);
    req.on("error", reject);
    req.setTimeout(30000, () => req.destroy(new Error("Snapshot timed out")));
  });
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  const ms = performance.now() - start;
  assert.equal(response.statusCode, etag ? 304 : 200);
  if (etag) { assert.equal(chunks.length, 0); return; }
  const bytes = Buffer.concat(chunks), format = response.headers["content-encoding"] ?? "identity";
  const body = format === "br" ? brotliDecompressSync(bytes) : format === "gzip" ? gunzipSync(bytes) : bytes;
  return { ms, bytes: bytes.length, format, etag: response.headers.etag, hash: createHash("sha256").update(body).digest("hex") };
}

for (const suffix of process.env.DATE ? ["", "&date=" + encodeURIComponent(process.env.DATE)] : [""]) {
  const original = await measure(before, browser, suffix);
  for (const [encoding, format] of [[browser, "br"], ["gzip", "gzip"], ["identity", "identity"]]) {
    const result = await measure(after, encoding, suffix);
    assert.equal(result.format, format);
    assert.equal(result.hash, original.hash);
    assert.ok(result.etag);
    await measure(after, encoding, suffix, result.etag);
  }
  console.log("Matched all encodings and validators", suffix || "latest");
}

const rows = new Map([[before, []], [after, []]]);
for (let i = 0; i < 11; i++) for (const base of i % 2 ? [before, after] : [after, before])
  rows.get(base).push(await measure(base, browser));
console.table([...rows].map(([base, samples]) => ({
  base, medianMs: +samples.map(s => s.ms).sort((a,b) => a-b)[5].toFixed(1), bytes: samples[0].bytes, format: samples[0].format,
})));
