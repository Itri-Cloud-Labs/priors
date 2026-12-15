// Production build, warm server, cold browser. See docs/operations.md.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const base = process.env.BASE ?? "http://127.0.0.1:48798";
const targets = process.env.BEFORE ? [{ label: "before", url: process.env.BEFORE }, { label: "after", url: base }] : [{ label: "current", url: base }];
const runs = Number(process.env.RUNS ?? 5);
if (!Number.isInteger(runs) || runs < 1) throw Error("RUNS must be a positive integer");
const routes = ["/", "/builder", "/benchmarks", "/explore"];
const browser = await chromium.launch();
const samples = [];
try {
  // Alternate which build is first to reduce bias from host load and browser warm-up.
  for (let i = 0; i <= runs; i++) for (const route of routes) for (const { label, url } of i % 2 ? targets : [...targets].reverse()) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const landmark = route === "/" || route === "/builder" ? ".ranking-list [data-k]" : "h1";
    await page.addInitScript(selector => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return;
        window.landmark = performance.now();
        observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
      window.blocking = 0;
      new PerformanceObserver(list => {
        for (const task of list.getEntries()) window.blocking += task.duration - 50;
      }).observe({ type: "longtask", buffered: true });
    }, landmark);
    const response = await page.goto(url + route, { waitUntil: "commit" });
    if (!response.ok()) throw Error(route + " HTTP " + response.status());
    await page.locator(landmark).first().waitFor({ state: "attached" });
    const landmarkMs = await page.evaluate(() => window.landmark);
    await page.waitForLoadState("load");
    await page.waitForTimeout(1500);
    const metrics = await page.evaluate(() => {
      const [nav] = performance.getEntriesByType("navigation");
      const resources = performance.getEntriesByType("resource").map(r => ({
        path: r.name.replace(location.origin, ""), bytes: r.encodedBodySize, end: Math.round(r.responseEnd)
      })).sort((a,b) => b.bytes - a.bytes);
      const fcp = performance.getEntriesByName("first-contentful-paint")[0];
      if (!fcp) throw Error("No contentful paint");
      const snapshot = resources.find(r => r.path === "/api/snapshot?view=core&packed=2");
      return { ttfbMs: Math.round(nav.responseStart), fcpMs: Math.round(fcp.startTime),
        blockingMs: Math.round(window.blocking), snapshotMs: snapshot?.end ?? 0, snapshotKiB: Math.round((snapshot?.bytes ?? 0) / 1024),
        fontsKiB: Math.round(resources.filter(r => r.path.endsWith(".woff2")).reduce((n,r) => n+r.bytes,0)/1024),
        htmlKiB: Math.round(nav.encodedBodySize / 1024),
        jsKiB: Math.round(resources.filter(r => /\.js($|\?)/.test(r.path)).reduce((n,r) => n+r.bytes,0)/1024),
        totalKiB: Math.round(resources.reduce((n,r) => n+r.bytes,nav.encodedBodySize)/1024), resources };
    });
    if (errors.length) throw Error(errors.join("\n"));
    if (!landmarkMs || (landmark !== "h1" && !metrics.snapshotKiB)) throw Error("Missing measurements for " + route);
    if (i) samples.push({ label, round: i, route, landmarkMs: Math.round(landmarkMs), ...metrics });
    await page.close();
  }
} finally { await browser.close(); }
const medians = routes.flatMap(route => targets.map(({ label }) => {
  const rows = samples.filter(s => s.route === route && s.label === label);
  const keys = Object.keys(rows[0]).filter(k => k !== "round" && typeof rows[0][k] === "number");
  return { route, label, ...Object.fromEntries(keys.map(k => {
    const a = rows.map(r => r[k]).sort((a,b) => a-b);
    return [k, (a[Math.floor((runs-1)/2)] + a[Math.floor(runs/2)])/2];
  })) };
}));
console.table(medians);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ targets, runs, chromium: browser.version(), medians, samples }, null, 2));
