import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { packedResponse } from "./packed-core";
import { coreSnapshot } from "./client-snapshot";
import { describe, expect, it } from "vitest";
import { packSnapshot, unpackSnapshot } from "./packed-snapshot";
import type { Snapshot } from "./types";

const snap = (): Snapshot => ({
  version: 1, date: "2026-10-28", generatedAt: "2026-10-28T12:00:00Z", labs: [], models: [], variants: [], benchmarks: [], series: [], sources: [],
  observations: [
    { benchmarkId: "a", variantId: "m@high", value: 50, observedAt: "", sourceUrl: "https://a.example", ci: [48, 52], harness: "codex" },
    { benchmarkId: "a", variantId: "n@max", value: 40, observedAt: "", sourceUrl: "https://a.example", costUsd: 1.5, sourceModelId: "n", note: "estimated" },
    { benchmarkId: "b", variantId: "m@high", value: 7, observedAt: "", sourceUrl: "https://b.example", details: { priorsEstimate: 1 }, rank: 2, harness: "codex" },
  ],
});

describe("packed snapshot", () => {
  it("round-trips every observation field", () => {
    const s = snap();
    expect(unpackSnapshot(JSON.parse(JSON.stringify(packSnapshot(s))))).toEqual(s);
  });
  it("keeps a falsy field and a field on the first row", () => {
    const s = snap();
    s.observations[0].costUsd = 0;
    s.observations[1].value = 0;
    expect(unpackSnapshot(JSON.parse(JSON.stringify(packSnapshot(s))))).toEqual(s);
  });
  it("passes a plain snapshot through", () => {
    const s = snap();
    expect(unpackSnapshot(s)).toBe(s);
  });
});

describe("packed snapshot delivery", () => {
  const request = (snapshot: Snapshot, encoding: string, tag?: string) => packedResponse(
    new Request("https://example.test", { headers: { "Accept-Encoding": encoding, ...(tag && { "If-None-Match": tag }) } }),
    snapshot, new Headers({ ETag: '"' + snapshot.generatedAt + '-p2"' }),
  );
  it("negotiates compression without changing the JSON or mixing snapshot objects", async () => {
    const s = snap();
    const [br, gz, plain] = await Promise.all([request(s, "gzip, deflate, br"), request(s, "br;q=0, gzip"), request(s, "")]);
    expect(br.headers.get("content-encoding")).toBe("br");
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(plain.headers.has("content-encoding")).toBe(false);
    const json = await plain.text();
    expect(brotliDecompressSync(await br.arrayBuffer()).toString()).toBe(json);
    expect(gunzipSync(await gz.arrayBuffer()).toString()).toBe(json);
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify({ snapshot: packSnapshot(coreSnapshot(s)) })));
    const other = snap();
    other.observations[0].value = 0;
    expect(await (await request(other, "")).text()).not.toBe(json);
  });
  it("revalidates weak and old strong tags across encodings and rejects unacceptable encodings", async () => {
    const s = snap(), tag = '"' + s.generatedAt + '-p2"';
    for (const match of [tag, "W/" + tag, '"other", W/' + tag]) {
      const r = await request(s, "br", match);
      expect(r.status).toBe(304);
      expect(r.headers.get("vary")).toContain("Accept-Encoding");
      expect(r.body).toBeNull();
    }
    expect((await request(s, "identity;q=0, *;q=0")).status).toBe(406);
  });
});
