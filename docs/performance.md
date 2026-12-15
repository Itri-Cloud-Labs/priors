# Priors performance changes and benchmark results

## Scope

- Base repository: https://github.com/adamholter/priors
- Base commit: `8e10cf0b2e458ca143ccba55fc69a167f9d07d8f`
- Modified repository: https://github.com/Itri-Cloud-Labs/priors
- Modified commit: `8d0306d960613d6d513acc3681a5bb386bbc7da4`
- Snapshot: `2026-12-15T01:28:00.576Z`
- No upstream PR or deployment. [View the complete diff](https://github.com/Itri-Cloud-Labs/priors/commit/8d0306d960613d6d513acc3681a5bb386bbc7da4) or [download the patch](https://github.com/Itri-Cloud-Labs/priors/commit/8d0306d960613d6d513acc3681a5bb386bbc7da4.patch).
- All changes were benchmarked together. The results do not isolate the effect of any individual change.

## Implementation

### Snapshot delivery

- Moved `src/app/api/snapshot/route.ts` to `src/pages/api/snapshot.ts`. Public URL remains `/api/snapshot`.
- Reason: Next.js 16.4.5 filters `content-encoding` in `next/dist/server/send-response.js`. An initial App Router implementation returned 494,939 compressed bytes without the encoding header. Direct handler tests passed. The HTTP comparison failed. The Pages API implementation preserves the header.
- The API handler forwards the method and selected request headers to the GET/POST logic, writes the status and response headers, and streams the body to the Node response. Body parsing and the Pages API response size warning are disabled. The route move also affects metadata, legacy JSON, full snapshot and development refresh requests.
- `scripts/scrape/packed-core.ts` reads the checked-in latest snapshot through `parseSnapshot`, applies `coreSnapshot` and `packSnapshot`, and serializes the same JSON envelope as the original endpoint. It writes the generation timestamp, a newline and maximum-quality Brotli bytes to an ignored file at `data/snapshots/core.br` using a temporary file and rename.
- `package.json` runs the generator in the production prebuild path. `next.config.ts` includes the artifact in output tracing for the API route. The build incurs additional CPU time. No controlled build-time comparison was made.
- `src/data/packed-core.ts` handles `view=core&packed=2`. Node negotiates Brotli, gzip or identity with `negotiator` 1.1.0, preferring Brotli on equal quality. It returns 406 when none is acceptable. The route uses `Vary: Accept-Encoding` and a weak ETag across representations. It accepts the previous strong tag for revalidation.
- A production Brotli request can use the generated file if its timestamp matches the loaded snapshot. Otherwise it compresses on demand at Brotli quality 5. Gzip and identity are generated on demand. A WeakMap keyed by the immutable snapshot object holds serialized JSON and compression promises. Concurrent requests share compression work. Rejected promises are removed. A new snapshot object starts a new cache entry.
- The endpoint still calls `loadSnapshot` before selecting the artifact. The prebuilt file does not eliminate cold snapshot loading. The cache is per process. Memory use with multiple retained snapshots and encodings was not measured.
- With `PRIORS_CLOUDFLARE=1`, the handler returns identity and leaves compression to the edge. Workers and OpenNext parity were not tested.

### Server rendering

- `src/app/builder/page.tsx` caches the 20-row default ranking preview by snapshot identity. Custom index links retain their existing preview behavior.
- `src/app/benchmarks/page.tsx` caches directory rows and quality calculations by snapshot identity. Community lookup starts before row construction. Stars and usage counts are merged separately using the existing community data source and its cache lifetime. The local benchmark had no Convex data.

### Client rendering

- `src/lib/metrics.ts` uses the existing `observationsOf` index for time to first token, output tokens, uptime and T3 usage. Per-variant lookups retain the last observation in scrape order. The shared index still scans observations on first use.
- `src/components/RankColumns.tsx` inserts hidden measurement lines for all candidate font sizes before reading widths, then removes them together. This trades more temporary DOM nodes for fewer alternating layout writes and reads. Its isolated CPU cost was not measured.
- `src/app/layout.tsx` removes the optional optical-size axis from upright Newsreader. Variable weight remains. The italic face is unchanged. This can change glyph shapes, spacing and wrapping. The clipping check passed. Pixel parity was not established.
- No changes to scoring formulas, benchmark weights, stored data, scraper measurements or ECharts dependencies.

## Browser benchmark

Node 24.19.0, Next.js 16.4.5, Chromium 156.0.8078.4, Playwright, Linux shared host, 1440 × 1000 viewport. Both servers used production builds, the same checked-in data, anonymous sessions, no Clerk or Convex credentials, no CDN and no deliberate network or CPU throttling. Other processes were active on the host.

One warm-up round followed by five measured rounds. Each navigation used a new browser context. Build order alternated by round. The baseline server restarted during round five. The affected builder sample recorded 7,035 ms TTFB and 11,407 ms to the first ranking row. All eight measurements from that round were replaced with a fresh warm-up and one complete paired round. The original and replacement rows are included below.

- FCP is the browser's first contentful paint.
- TTFB is navigation responseStart relative to navigation start.
- Landmark is DOM insertion of the first matching `.ranking-list [data-k]` on home and builder, or the first `h1` on benchmarks and explore. It does not measure paint, chart readiness or interactivity.
- Blocking is the sum of long-task duration exceeding 50 ms per task, observed until 1.5 seconds after both load and landmark detection. The observation window varies by navigation. This is a custom metric, not Lighthouse TBT or INP.
- Snapshot end is resource responseEnd relative to navigation start. It includes time before the request starts.
- Sizes are encoded body sizes from Resource Timing, excluding headers and opaque resources. One KiB is 1,024 bytes.
- All summary values are medians. Percentage change is (after − before) / before. Negative values indicate a reduction. No significance tests were performed.

### Timing (ms)

| Route | Metric | Before | After | Change |
|---|---|---:|---:|---:|
| / | FCP | 980 | 612 | -37.6% |
| / | Landmark | 2813 | 2561 | -9.0% |
| / | TTFB | 110 | 61 | -44.5% |
| / | Blocking | 1963 | 2226 | +13.4% |
| / | Snapshot end | 764 | 397 | -48.0% |
| /builder | FCP | 1200 | 632 | -47.3% |
| /builder | Landmark | 3141 | 2443 | -22.2% |
| /builder | TTFB | 111 | 105 | -5.4% |
| /builder | Blocking | 2140 | 1995 | -6.8% |
| /builder | Snapshot end | 1007 | 351 | -65.1% |
| /benchmarks | FCP | 1012 | 728 | -28.1% |
| /benchmarks | Landmark | 808 | 522 | -35.4% |
| /benchmarks | TTFB | 545 | 283 | -48.1% |
| /benchmarks | Blocking | 343 | 277 | -19.2% |
| /explore | FCP | 556 | 552 | -0.7% |
| /explore | Landmark | 327 | 333 | +1.8% |
| /explore | TTFB | 91 | 87 | -4.4% |
| /explore | Blocking | 227 | 169 | -25.6% |

### Encoded size (KiB)

| Route | Metric | Before | After | Change |
|---|---|---:|---:|---:|
| / | Snapshot | 3260 | 483 | -85.2% |
| / | Fonts | 215 | 143 | -33.5% |
| / | JS | 688 | 688 | 0.0% |
| / | HTML | 12 | 12 | 0.0% |
| / | Total | 4228 | 1380 | -67.4% |
| /builder | Snapshot | 3260 | 483 | -85.2% |
| /builder | Fonts | 215 | 143 | -33.5% |
| /builder | JS | 688 | 688 | 0.0% |
| /builder | HTML | 12 | 12 | 0.0% |
| /builder | Total | 4228 | 1379 | -67.4% |
| /benchmarks | Fonts | 215 | 143 | -33.5% |
| /benchmarks | JS | 293 | 293 | 0.0% |
| /benchmarks | HTML | 97 | 97 | 0.0% |
| /benchmarks | Total | 668 | 596 | -10.8% |
| /explore | Fonts | 215 | 143 | -33.5% |
| /explore | JS | 245 | 245 | 0.0% |
| /explore | HTML | 14 | 14 | 0.0% |
| /explore | Total | 510 | 438 | -14.1% |

## Snapshot HTTP benchmark

Eleven alternating warm requests per build per run. Local HTTP, time to receive the body, excluding client decompression and hashing. Browser Accept-Encoding header.

| Run | Before (ms) | After (ms) | Change |
|---|---:|---:|---:|
| 1 | 355.4 | 17.6 | -95.0% |
| 2 | 422.5 | 13.0 | -96.9% |

Run 1 samples in request order within each build (ms)

- 48798 — 498.8, 420.8, 482.7, 304.6, 305.2, 358.6, 350.8, 354.1, 336.1, 355.4, 355.6
- 48799 — 21.4, 17.7, 13.5, 13.4, 17.6, 16.4, 11, 13, 21.2, 21, 17.9

| Snapshot | Identity bytes | Gzip bytes | Brotli bytes |
|---|---:|---:|---:|
| Latest | 3,337,911 | 631,073 | 494,939 |
| 2026-12-10 | 3,299,086 | 624,594 | 570,101 |

For both dates, SHA-256 of each decoded response matched the original endpoint's JSON bytes. Conditional requests returned 304 with no body. Additional checks returned 200 for metadata and legacy packed=1, 409 for a version mismatch, 400 for an invalid date, 403 for production refresh, 204 for OPTIONS and 405 for PUT.

## Interpretation and outstanding issues

1. Home blocking rose from 1,963 to 2,226 ms (+263 ms, +13.4%). Builder blocking fell from 2,140 to 1,995 ms (-145 ms, -6.8%). Home ranges were 1,669–2,375 ms before and 1,726–2,343 ms after. Overlap does not establish that the regression is noise. Cause unknown. No consistent main-thread improvement established.
2. Explore FCP changed by -4 ms and heading insertion by +6 ms. Treat these differences as inconclusive.
3. The original local server served uncompressed JSON. The public site already served Brotli and a CDN cache hit was observed. The local 67% reduction in total home bytes and 95% reduction in warm API latency cannot be extrapolated to production.
4. A separate public response captured during the audit was 638,610 bytes with Brotli and 3,344,366 bytes decoded. Offline recompression of those exact bytes produced 495,529 bytes at build quality (-22.4%) and 576,793 bytes at quality 5 (-9.7%). The public response was a different snapshot from the local benchmark. These are size estimates only. No modified public deployment was timed.
5. The prebuilt file matches by generation timestamp only. A newer live scrape normally falls back to quality 5. Confirm that deployments cannot serve different packed content under the same timestamp. Review cache invalidation for catalog or serializer changes.
6. Review whether the Pages API dependency is acceptable during the Cloudflare migration. Test Workers, Vercel, CDN cache keys, validators, development refresh and live snapshot rollover. Retain the App Router endpoint if platform-level compression is preferred.
7. For attribution, compare isolated changes against the same base. Separate server caches, metric indexing, ranking DOM measurements, font settings and snapshot delivery. Repeat with a quiet host, fixed CPU and network settings and more paired runs. Collect long-task traces and check ranking expansion, font changes and theme switching. Measure cold and warm responses separately.

## Verification

- 279 Vitest files, 1,684 tests passed. Added compression, representation parity, snapshot isolation, ETag and encoding negotiation cases in `src/data/packed-snapshot.test.ts`.
- Type checking passed with tsc-rs and the reference TypeScript compiler. ESLint reported 36 warnings and no errors.
- Production build passed. Local smoke test passed across 26 routes including onboarding with 16 models. No page errors or clipped text were reported.
- CI passed, including the production build and end-to-end job. Dependency advisory check passed.
- CI: https://github.com/Itri-Cloud-Labs/priors/actions/runs/49636106401
- Dependency check: https://github.com/Itri-Cloud-Labs/priors/actions/runs/49636106408

## Reproduction

Clone the public repository and use separate working directories for the two commits. Do not copy deployment credentials into either directory.

```sh
git clone https://github.com/Itri-Cloud-Labs/priors.git priors-comparison
cd priors-comparison
git worktree add --detach ../priors-before 8e10cf0b2e458ca143ccba55fc69a167f9d07d8f
git worktree add --detach ../priors-after 8d0306d960613d6d513acc3681a5bb386bbc7da4
export SNAPSHOT_BASE_URL=''
(cd ../priors-before && npm ci && npm run build)
(cd ../priors-after && npm ci && npx playwright install chromium && npm run build)
```

Start each server in its own terminal from the same original directory.

```sh
(cd ../priors-before && SNAPSHOT_BASE_URL='' npx next start -H 127.0.0.1 -p 48798)
```

```sh
(cd ../priors-after && SNAPSHOT_BASE_URL='' npx next start -H 127.0.0.1 -p 48799)
```

Run the checks sequentially from the modified worktree.

```sh
cd ../priors-after
export BEFORE=http://127.0.0.1:48798
export BASE=http://127.0.0.1:48799
DATE=2026-12-10 node scripts/verify/snapshot-performance.mjs
RUNS=5 OUT=/tmp/priors-paired.json node scripts/verify/performance.mjs
node scripts/verify/smoke.mjs
```

## Browser samples

All times in milliseconds. Round 5 in the first table is the replacement.

| Round | Route | Build | TTFB | FCP | Landmark | Blocking | Snapshot end |
|---:|---|---|---:|---:|---:|---:|---:|
| 1 | / | before | 74 | 940 | 2704 | 1963 | 764 |
| 1 | / | after | 115 | 612 | 2163 | 1739 | 516 |
| 1 | /builder | before | 111 | 1200 | 3480 | 2244 | 1012 |
| 1 | /builder | after | 199 | 740 | 2547 | 1863 | 568 |
| 1 | /benchmarks | before | 471 | 1040 | 674 | 472 | n/a |
| 1 | /benchmarks | after | 293 | 812 | 496 | 312 | n/a |
| 1 | /explore | before | 104 | 580 | 310 | 190 | n/a |
| 1 | /explore | after | 125 | 680 | 394 | 203 | n/a |
| 2 | / | after | 102 | 656 | 2801 | 2269 | 578 |
| 2 | / | before | 130 | 588 | 2671 | 1669 | 1042 |
| 2 | /builder | after | 44 | 460 | 2443 | 2121 | 228 |
| 2 | /builder | before | 60 | 604 | 2803 | 2140 | 934 |
| 2 | /benchmarks | after | 325 | 692 | 522 | 171 | n/a |
| 2 | /benchmarks | before | 503 | 936 | 732 | 343 | n/a |
| 2 | /explore | after | 44 | 440 | 242 | 154 | n/a |
| 2 | /explore | before | 74 | 536 | 255 | 354 | n/a |
| 3 | / | before | 111 | 980 | 2813 | 2375 | 761 |
| 3 | / | after | 52 | 428 | 2291 | 1726 | 390 |
| 3 | /builder | before | 119 | 1080 | 2939 | 2086 | 1007 |
| 3 | /builder | after | 139 | 696 | 2430 | 1995 | 587 |
| 3 | /benchmarks | before | 611 | 1052 | 1011 | 256 | n/a |
| 3 | /benchmarks | after | 274 | 728 | 686 | 364 | n/a |
| 3 | /explore | before | 107 | 640 | 336 | 235 | n/a |
| 3 | /explore | after | 92 | 584 | 376 | 288 | n/a |
| 4 | / | after | 61 | 528 | 2561 | 2226 | 397 |
| 4 | / | before | 110 | 1168 | 3021 | 1957 | 963 |
| 4 | /builder | after | 105 | 632 | 2841 | 2719 | 331 |
| 4 | /builder | before | 127 | 1388 | 3141 | 1722 | 1025 |
| 4 | /benchmarks | after | 199 | 620 | 429 | 277 | n/a |
| 4 | /benchmarks | before | 548 | 1012 | 808 | 391 | n/a |
| 4 | /explore | after | 60 | 540 | 303 | 101 | n/a |
| 4 | /explore | before | 91 | 556 | 327 | 227 | n/a |
| 5 | / | before | 92 | 1084 | 2969 | 2056 | 728 |
| 5 | / | after | 57 | 800 | 2811 | 2343 | 263 |
| 5 | /builder | before | 62 | 1304 | 3728 | 2948 | 855 |
| 5 | /builder | after | 103 | 592 | 2176 | 1808 | 351 |
| 5 | /benchmarks | before | 545 | 904 | 867 | 204 | n/a |
| 5 | /benchmarks | after | 283 | 792 | 594 | 252 | n/a |
| 5 | /explore | before | 67 | 408 | 408 | 145 | n/a |
| 5 | /explore | after | 87 | 552 | 333 | 169 | n/a |

### Excluded original round 5

| Round | Route | Build | TTFB | FCP | Landmark | Blocking | Snapshot end |
|---:|---|---|---:|---:|---:|---:|---:|
| 5 | / | before | 82 | 1024 | 2672 | 1741 | 951 |
| 5 | / | after | 56 | 580 | 2034 | 1972 | 365 |
| 5 | /builder | before | 7035 | 7480 | 11407 | 1967 | 9760 |
| 5 | /builder | after | 93 | 616 | 2202 | 1916 | 473 |
| 5 | /benchmarks | before | 593 | 964 | 814 | 213 | n/a |
| 5 | /benchmarks | after | 249 | 616 | 475 | 180 | n/a |
| 5 | /explore | before | 293 | 732 | 556 | 134 | n/a |
| 5 | /explore | after | 118 | 644 | 465 | 196 | n/a |
