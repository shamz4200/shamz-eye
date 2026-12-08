#!/usr/bin/env node
/**
 * verify-headless.mjs — Lightning builder #7 (2026-12-08 ~06:35 GMT).
 * Focused headless check of the WWLLN source switch on fork :4174,
 * desktop (1440x900) + phone (390x844).
 *
 * The live WWLLN manifest is unavailable on the dev VM (plain-HTTP fetch
 * fails through the egress proxy — see NOTES.md §6/§7), so the WWLLN
 * manifest/tile/image responses are MOCKED at the network layer with
 * data produced by the REAL provider code (server/providers/wwlln.js:
 * parseWwllnKml + renderWwllnPng on a synthetic KML in the published
 * format). That proves the UI path end-to-end except the upstream KMZ
 * fetch, which builder #1 already proved on live data (22,983 strikes)
 * and the fixture tests prove on every run. The nowCOAST path is NOT
 * mocked — it exercises the live manifest as a control.
 *
 * Run: node verify-headless.mjs [--url http://localhost:4174]
 * Evidence: lightning-build/verify-headless/{results.json,*.png}
 */
import puppeteer from 'puppeteer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWwllnKml, renderWwllnPng } from '../server/providers/wwlln.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const OUT = '/home/hatch/workspace/shamz-eye/lightning-build/verify-headless';
mkdirSync(OUT, { recursive: true });
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const rawUrl = arg('--url', 'http://localhost:4174');
const only = arg('--only', '');
const APP_URL = rawUrl.includes('welcome=')
  ? rawUrl
  : `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}welcome=0`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(check, ok, detail) {
  results.push({ check, ok, detail });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${check} — ${detail}`);
}

// --- Mock data from the REAL provider code -------------------------------
// Synthetic KML in the published WWLLN format: one strike per 10-min band,
// spread across the globe, times ending at the latest 10-min boundary.
const now = Date.now();
const latestMs = Math.floor(now / 600_000) * 600_000;
const fmt = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
};
const spots = [
  [113.516, -1.013, 0],
  [-55.78, -2.4711, 1],
  [-78.6018, 0.2774, 2],
  [139.69, 35.68, 3],
  [-0.12, 51.5, 4],
  [151.2, -33.86, 5],
];
const placemarks = spots
  .map(([lon, lat, band], i) => {
    const t = latestMs - (5 - band) * 600_000 - 60_000;
    return `<Placemark>
<name>${fmt(t)}</name>
<description><![CDATA[<ul>
<li>Lat: ${lat.toFixed(4)}</li>
<li>Lon: ${lon.toFixed(4)}</li>
<li>Residual: 7.3000 us</li>
<li>Stroke detected at 6 WWLLN stations</li>
</ul>
]]></description>
<styleUrl>#r${6 - band}</styleUrl>
<Point>
<coordinates>${lon},${lat},10000</coordinates>
</Point>
</Placemark>`;
  })
  .join('\n');
const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <Folder>
    <name>WWLLN Data</name>
${placemarks}
  </Folder>
</Document>
</kml>`;
const parsed = parseWwllnKml(kml, now);
const png = renderWwllnPng({
  strikes: parsed.strikes,
  untilMs: latestMs,
  bbox: [-180, -90, 180, 90],
  width: 1024,
  height: 512,
});
writeFileSync(path.join(OUT, 'mock-wwlln-image.png'), png);
console.log(
  `mock: ${parsed.strikes.length} strikes parsed, PNG ${png.length} B, bands ${JSON.stringify(parsed.strikes.map((s) => s.band))}`,
);

const iso = (ms) => new Date(ms).toISOString();
const times = [50, 40, 30, 20, 10, 0].map((m) => iso(latestMs - m * 60_000));
const mockManifest = {
  schemaVersion: 1,
  product: 'lightning',
  sourceKey: 'wwlln',
  title: 'Worldwide lightning strikes',
  coverage: 'Global · individual WWLLN strokes, 1-hour window ending ~6 h ago',
  description:
    'Individual lightning strokes located by the World Wide Lightning Location Network, coloured by age in 10-minute bands. About 30% detection efficiency for strong strokes; not a live strike count or a safety warning.',
  source: 'WWLLN, University of Washington',
  attribution: 'WWLLN (wwlln.net), University of Washington',
  bounds: { west: -180, south: -90, east: 180, north: 90 },
  times,
  latest: times[5],
  time: times[5],
  observedAt: times[5],
  fetchedAt: Date.now(),
  stale: false,
  unavailable: false,
  reason: null,
  tileSize: 256,
  maxLevel: 6,
  tilingScheme: 'geographic',
  tileTemplate: `/api/weather/tile?product=lightning&time=${encodeURIComponent(times[5])}&source=wwlln&z={z}&x={x}&y={y}`,
  imageUrl: `/api/weather/image?product=lightning&time=${encodeURIComponent(times[5])}&source=wwlln`,
  imageSize: { width: 4096, height: 2048 },
};

async function runViewport(browser, name, viewport, mobile) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  const consoleErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));
  const failedReqs = [];
  page.on('requestfailed', (r) => failedReqs.push(`${r.url().slice(0, 120)} :: ${r.failure()?.errorText}`));
  // Puppeteer has no page.route (that is Playwright): intercept and
  // answer ONLY the WWLLN manifest/tile/image, continue everything else.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/api/weather/manifest') && u.includes('source=wwlln')) {
      return req.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockManifest),
      });
    }
    if (
      u.includes('source=wwlln') &&
      (u.includes('/api/weather/tile') || u.includes('/api/weather/image'))
    ) {
      return req.respond({ status: 200, contentType: 'image/png', body: png });
    }
    return req.continue();
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => !!window.__godsEyeView?.viewer, { timeout: 120_000, polling: 500 });
  await sleep(6000);
  record(`${name}: app boots`, true, 'viewer present');

  // Open the Data Layers panel.
  if (mobile) {
    await page.evaluate(() => {
      document
        .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(1500);
  } else {
    await page.evaluate(() => {
      document.querySelector('#data-panel')?.classList.remove('collapsed');
    });
    await sleep(800);
  }

  const rowPresent = await page.evaluate(
    () => !!document.querySelector('[data-layer-id="weather-lightning"]'),
  );
  record(`${name}: lightning row present`, rowPresent, 'data-layer-id=weather-lightning');

  // Enable the lightning layer from its real row button.
  const enabled = await page.evaluate(() => {
    const btn = document.querySelector('[data-layer-id="weather-lightning"] .data-toggle-btn');
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    return true;
  });
  record(`${name}: enable lightning via row button`, enabled, 'clicked .data-toggle-btn');
  await sleep(4000);

  // Source chips must exist once the layer is on. Weather layers are
  // readout rows (index.js:705): their chips live in the weather-panel
  // rail card, NOT inside [data-layer-id="weather-lightning"].
  const waitForChips = async (timeoutMs = 60000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const found = await page.evaluate(() =>
        [...document.querySelectorAll('[data-chip-id^="source-"]')].map((el) => ({
          id: el.dataset.chipId,
          active: el.classList.contains('active') || el.getAttribute('aria-pressed'),
          label: el.textContent,
        })),
      );
      if (found.some((c) => c.id === 'source-wwlln')) return found;
      await sleep(1000);
    }
    return page.evaluate(() =>
      [...document.querySelectorAll('[data-chip-id^="source-"]')].map((el) => ({
        id: el.dataset.chipId,
        active: el.classList.contains('active') || el.getAttribute('aria-pressed'),
        label: el.textContent,
      })),
    );
  };
  const chips = await waitForChips();
  const chipIds = chips.map((c) => c.id);
  record(
    `${name}: source chips present`,
    chipIds.includes('source-nowcoast') && chipIds.includes('source-wwlln'),
    JSON.stringify(chips),
  );

  // Switch to Worldwide (WWLLN) — the mocked manifest serves.
  const switched = await page.evaluate(() => {
    const btn = document.querySelector('[data-chip-id="source-wwlln"]');
    if (!btn || btn.disabled) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    return true;
  });
  record(`${name}: switch to Worldwide (WWLLN)`, switched, 'clicked source-wwlln chip');
  // Poll for the mocked WWLLN frame (manifest + image load can take a while).
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const d = await page.evaluate(() => {
      const entry = window.__godsEyeView.dataManager.layers.get('weather-lightning');
      return entry?.module?.getDiagnostics?.() ?? {};
    });
    if (d.time && !d.loading) break;
  }

  const after = await page.evaluate(() => {
    const dm = window.__godsEyeView.dataManager;
    const entry = dm.layers.get('weather-lightning');
    const row = document.querySelector('[data-layer-id="weather-lightning"]');
    const summary = entry?.module?.getRowControls?.()?.summary;
    return {
      params: entry?.module?.getParams?.() ?? null,
      statsSource: entry?.module?.getStats?.()?.source ?? null,
      diag: entry?.module?.getDiagnostics?.() ?? null,
      summaryLabel: summary?.label ?? null,
      summaryCoverage: summary?.coverage ?? null,
      rowText: row ? row.textContent.slice(0, 200) : null,
    };
  });
  record(
    `${name}: layer params source=wwlln`,
    after.params?.source === 'wwlln',
    `params=${JSON.stringify(after.params)}`,
  );
  record(
    `${name}: stats source WWLLN`,
    after.statsSource === 'WWLLN',
    `stats.source=${after.statsSource}`,
  );
  record(
    `${name}: summary label/coverage worldwide`,
    after.summaryLabel === 'Lightning strikes · Worldwide' &&
      /Worldwide/.test(after.summaryCoverage ?? ''),
    `label=${after.summaryLabel} coverage=${after.summaryCoverage}`,
  );
  const diag = after.diag || {};
  record(
    `${name}: WWLLN frame loaded (mock)`,
    Boolean(diag.time) && !diag.loading && !diag.error,
    `diag.time=${diag.time} loading=${diag.loading} loadedTiles=${diag.loadedTiles} error=${diag.error ?? diag.error}`,
  );
  const renders = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const scene = window.__godsEyeView.viewer.scene;
        let n = 0;
        const off = scene.postRender.addEventListener(() => {
          n += 1;
        });
        setTimeout(() => {
          off();
          resolve(n);
        }, 2000);
      }),
  );
  record(`${name}: scene still rendering`, renders > 0, `postRender/2s=${renders}`);
  await page.screenshot({ path: path.join(OUT, `${name}-wwlln.png`) });

  // Control: switch back to nowCOAST — LIVE manifest, not mocked.
  const back = await page.evaluate(() => {
    const btn = document.querySelector('[data-chip-id="source-nowcoast"]');
    if (!btn || btn.disabled) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    return true;
  });
  // Wait for the live nowCOAST frame (poll: the first tile load can be slow).
  let ctrl = null;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    ctrl = await page.evaluate(() => {
      const entry = window.__godsEyeView.dataManager.layers.get('weather-lightning');
      return {
        params: entry?.module?.getParams?.() ?? null,
        diag: entry?.module?.getDiagnostics?.() ?? null,
        statsSource: entry?.module?.getStats?.()?.source ?? null,
      };
    });
    if (ctrl?.diag?.time && !ctrl.diag.error) break;
  }
  record(
    `${name}: control nowCOAST live frame loads`,
    back && ctrl.params?.source === 'nowcoast' && Boolean(ctrl.diag?.time) && !ctrl.diag?.error,
    `params=${JSON.stringify(ctrl.params)} diag.time=${ctrl.diag?.time} error=${ctrl.diag?.error} stats.source=${ctrl.statsSource}`,
  );
  await page.screenshot({ path: path.join(OUT, `${name}-nowcoast.png`) });

  const wwllnErrors = consoleErrors.filter((e) => /wwlln|lightning/i.test(e));
  record(
    `${name}: no console errors from lightning/WWLLN code`,
    wwllnErrors.length === 0,
    wwllnErrors.length ? wwllnErrors.slice(0, 3).join(' | ') : `all console errors: ${consoleErrors.length}`,
  );
  const byHost = {};
  for (const r of failedReqs) {
    const u = r.split(' :: ')[0];
    const host = (u.split('/')[2] || 'local') + (u.split('/')[3] || '').slice(0, 30);
    byHost[host] = (byHost[host] || 0) + 1;
  }
  console.log(`  [info] ${name}: failed requests by host: ${JSON.stringify(byHost)}`);
  const failedWwlln = failedReqs.filter((r) => r.includes('wwlln'));
  record(
    `${name}: no failed WWLLN requests`,
    failedWwlln.length === 0,
    failedWwlln.length ? failedWwlln.join(' | ') : `all failed requests: ${failedReqs.length}`,
  );
  await page.close();
}

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1440, height: 900 },
});
try {
  if (!only || only === 'desktop')
    await runViewport(browser, 'desktop', { width: 1440, height: 900 }, false);
  if (!only || only === 'phone')
    await runViewport(browser, 'phone', { width: 390, height: 844, isMobile: true, hasTouch: true }, true);
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ appUrl: APP_URL, mockLatest: times[5], results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('FAILURES:');
  for (const f of failed) console.log(`  - ${f.check}: ${f.detail}`);
  process.exitCode = 1;
}
