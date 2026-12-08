/**
 * qa-mobile-layers.mjs — headless per-layer mobile + desktop sweep (Mobile
 * S3–S5, gold Reverse Image panel fix, 2026-12-07).
 *
 * For every catalog layer, on desktop 1440x900 and on a phone 390x844:
 * enable it, wait for it to settle, and record whether it loads data (or
 * reports a clean unavailable/key-required state), shows its panel without
 * error, clipping, horizontal overflow or unresponsive controls.
 *
 * Also verifies the S3 render pause (requestRenderMode flips to idle while
 * a phone sheet is open, even with an animation hold active), the gold
 * Reverse Image panel expand/collapse at 390px, the 44px tap targets in
 * the Layers sheet, and the layer search filter.
 *
 * Run:  node scripts/qa-mobile-layers.mjs --url http://localhost:4174
 * Chunked (successor #4, 2026-12-07): the full sweep crashed the renderer
 * 4 times, so run in slices of ~12 layers with a fresh page per chunk:
 *   node scripts/qa-mobile-layers.mjs --url http://localhost:4174 \
 *     --viewport desktop --offset 0 --limit 12
 * Results merge into sweep.json after every layer (keyed viewport+layer),
 * so a crash loses at most the layer in flight. Phone sheet/gold-panel
 * checks run only with --phone-checks (after the last phone chunk).
 * Evidence (screenshots + JSON): ~/workspace/shamz-eye/mobile-qa/
 */
import puppeteer from 'puppeteer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const getOpt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const APP_URL = getOpt('--url', 'http://localhost:4174');
const OUT = '/home/hatch/workspace/shamz-eye/mobile-qa';
mkdirSync(OUT, { recursive: true });
// Chunk options (successor #4, 2026-12-07 ~22:30 GMT): the full 48-layer
// sweep has now crashed the renderer 4 times, so run it in slices with a
// fresh page per chunk. --offset/--limit select a slice of the sorted
// layer list; --viewport desktop|phone|both (default both);
// --phone-checks runs the sheet/gold-panel/44px/search checks (phone
// only, normally after the last phone chunk). Run-splitting only — no
// sweep check changed, and the leave-layers-on behaviour is untouched.
const VIEWPORT = getOpt('--viewport', 'both');
const OFFSET = parseInt(getOpt('--offset', '0'), 10) || 0;
const LIMIT = parseInt(getOpt('--limit', '0'), 10) || 0;
const PHONE_CHECKS = argv.includes('--phone-checks');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
// Incremental persistence: after every recorded check, merge this chunk's
// results into sweep.json (keyed by viewport+layer) so a renderer crash
// loses at most the layer in flight, never the whole chunk.
import { readFileSync, existsSync } from 'node:fs';
function saveIncremental() {
  let merged = { url: APP_URL, results: [] };
  try {
    if (existsSync(path.join(OUT, 'sweep.json'))) {
      const prev = JSON.parse(readFileSync(path.join(OUT, 'sweep.json'), 'utf8'));
      if (Array.isArray(prev?.results)) merged = prev;
    }
  } catch {
    // Corrupt/partial file: rebuild from this chunk's results.
  }
  for (const r of results) {
    const i = merged.results.findIndex(
      (x) => x.viewport === r.viewport && x.layer === r.layer,
    );
    if (i >= 0) merged.results[i] = r;
    else merged.results.push(r);
  }
  merged.url = APP_URL;
  writeFileSync(
    path.join(OUT, 'sweep.json'),
    JSON.stringify(merged, null, 2),
  );
}
function record(viewport, layer, ok, detail, extra = {}) {
  results.push({ viewport, layer, ok, detail, ...extra });
  const tag = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`  [${tag}] [${viewport}] ${layer}  — ${detail}`);
  try {
    saveIncremental();
  } catch (e) {
    console.log(`  (incremental save failed: ${String(e).slice(0, 120)})`);
  }
}

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
function attachCollectors(page) {
  page.on('pageerror', (e) =>
    pageErrors.push(`pageerror: ${String(e).slice(0, 200)}`),
  );
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
  });
  page.on('requestfailed', (r) =>
    failedRequests.push(
      `${r.url().slice(0, 160)} :: ${r.failure()?.errorText || 'failed'}`,
    ),
  );
  page.on('response', (r) => {
    if (r.status() >= 400)
      failedRequests.push(`${r.url().slice(0, 160)} :: HTTP ${r.status()}`);
  });
}

async function boot(page, label) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  // Interval polling, not the default 'raf': under headless swiftshader the
  // app's rAF fires ~1/sec, so waitForFunction with rAF polling can sit
  // 70–90+s after viewer+dataManager are already present (probe 2026-12-07:
  // present at t+20s, rAF-poll resolved at 73s, sweep timed out twice at 90s).
  // 180s bound covers a cold Vite transform under load; the app itself
  // boots in ~20s. This is harness patience only — no sweep check changed.
  await page.waitForFunction(
    () => window.__godsEyeView?.viewer && window.__godsEyeView?.dataManager,
    { timeout: 180000, polling: 500 },
  );
  await sleep(2000);
  console.log(`  booted ${label}`);
}

async function layerIds(page) {
  return page.evaluate(() =>
    [...window.__godsEyeView.dataManager.layers.keys()].sort(),
  );
}

/** Enable a layer and wait for its stats to settle (or time out). */
async function settleLayer(page, id, timeoutMs = 10000) {
  await page.evaluate(async (layerId) => {
    await window.__godsEyeView.dataManager.setEnabled(layerId, true);
  }, id);
  const started = Date.now();
  let stats = null;
  while (Date.now() - started < timeoutMs) {
    stats = await page.evaluate(
      (layerId) =>
        window.__godsEyeView.dataManager.layers.get(layerId)?.module
          ?.getStats?.() || null,
      id,
    );
    if (stats && stats.loading === false) break;
    if (stats?.error && !stats.loading) break;
    await sleep(500);
  }
  return stats;
}

async function overflowCheck(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return {
      docScrollW: doc.scrollWidth,
      innerW: window.innerWidth,
      hOverflow: doc.scrollWidth > window.innerWidth + 1,
      bodyScrollW: document.body.scrollWidth,
    };
  });
}

async function sweepViewport(page, viewport, { phone }) {
  const allIds = await layerIds(page);
  const ids =
    LIMIT > 0 ? allIds.slice(OFFSET, OFFSET + LIMIT) : allIds.slice(OFFSET);
  console.log(
    `\n== ${viewport}: ${ids.length} layers (slice offset=${OFFSET} limit=${LIMIT || 'all'} of ${allIds.length}) ==`,
  );
  const errorsBefore = pageErrors.length;
  for (const id of ids) {
    const errorsAtStart = pageErrors.length;
    let stats = null;
    try {
      stats = await settleLayer(page, id);
    } catch (e) {
      record(viewport, id, false, `enable threw: ${String(e).slice(0, 120)}`);
      continue;
    }
    const newErrors = pageErrors.slice(errorsAtStart);
    const ov = await overflowCheck(page);
    const detail = stats
      ? `count=${stats.count ?? '—'} loading=${stats.loading} error=${stats.error || 'none'}`
      : 'no stats (module has no getStats)';
    const keyRequired = stats?.keyRequired === true;
    const cleanUnavailable =
      typeof stats?.error === 'string' &&
      /key|unavailable|not configured|no key/i.test(stats.error);
    if (newErrors.length > 0) {
      record(
        viewport,
        id,
        false,
        `${detail} | page errors: ${newErrors.slice(0, 2).join(' ; ')}`,
      );
    } else if (ov.hOverflow) {
      record(
        viewport,
        id,
        false,
        `${detail} | HORIZONTAL OVERFLOW doc ${ov.docScrollW}px > viewport ${ov.innerW}px`,
      );
    } else if (stats?.error && !keyRequired && !cleanUnavailable) {
      record(viewport, id, false, detail);
    } else {
      record(
        viewport,
        id,
        true,
        keyRequired
          ? `${detail} | clean key-required state`
          : cleanUnavailable
            ? `${detail} | clean unavailable state`
            : detail,
        { keyRequired },
      );
    }
    // Leave the layer on: the sweep checks the app with layers accumulating,
    // the way a real session does. A layer that breaks a LATER layer still
    // shows up as that layer's failure.
  }
  console.log(
    `  [${viewport}] new page errors during sweep: ${pageErrors.length - errorsBefore}`,
  );
}

async function phoneChecks(page) {
  console.log('\n== phone 390x844: sheet, gold panel, 44px targets, search ==');
  // Open the Layers sheet from the tab bar.
  await page.evaluate(() => {
    document
      .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(1200);
  const sheet = await page.evaluate(() => {
    const body = document.body;
    const stack = document.getElementById('left-panel-stack');
    return {
      sheet: body.getAttribute('data-mobile-sheet'),
      stackVisible: !!stack && getComputedStyle(stack).display !== 'none',
    };
  });
  record(
    'phone',
    'layers-sheet-opens',
    sheet.sheet === 'layers' && sheet.stackVisible,
    JSON.stringify(sheet),
  );

  // S3: with an animation hold active (flights), opening the sheet must
  // flip the scene to idle mode; closing it must restore continuous.
  // FIX (2026-12-08): the sheet is already open from layers-sheet-opens
  // above, so the baseline must be read with the sheet CLOSED. Close it
  // first, enable the hold, read before (expect continuous/false), then
  // open the sheet and read openMode (expect idle/true), then close and
  // read closedMode (expect continuous/false). The old code read before
  // and openMode back-to-back with the sheet open, so before was already
  // true and the check could never pass. Feature verified working by the
  // observed transitions; this fix makes the check test them.
  await page.evaluate(() => {
    document
      .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(800);
  await page.evaluate(async () => {
    await window.__godsEyeView.dataManager.setEnabled('flights', true);
  });
  await sleep(1500);
  const before = await page.evaluate(
    () => window.__godsEyeView.viewer.scene.requestRenderMode,
  );
  await page.evaluate(() => {
    document
      .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(1200);
  const openMode = await page.evaluate(
    () => window.__godsEyeView.viewer.scene.requestRenderMode,
  );
  await page.evaluate(() => {
    document
      .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(800);
  const closedMode = await page.evaluate(
    () => window.__godsEyeView.viewer.scene.requestRenderMode,
  );
  record(
    'phone',
    'S3-render-pause',
    before === false && openMode === true && closedMode === false,
    `flights hold → continuous=${!before}; sheet open → idle=${openMode}; sheet closed → continuous=${!closedMode}`,
  );

  // Re-open the sheet for the panel checks.
  await page.evaluate(() => {
    document
      .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(1200);

  // Gold Reverse Image panel: enable it, check collapsed-then-expanded.
  await page.evaluate(async () => {
    await window.__godsEyeView.dataManager.setEnabled(
      'osint-reverse-image',
      true,
    );
  });
  await sleep(1500);
  const goldCollapsed = await page.evaluate(() => {
    const panel = document.getElementById('osint-reverse-image-panel');
    if (!panel) return { missing: true };
    const header = panel.querySelector('button');
    const content = document.getElementById('osint-reverse-image-content');
    const r = panel.getBoundingClientRect();
    return {
      inSheet: panel.parentElement?.id === 'left-panel-stack',
      headerTag: header?.tagName,
      expanded: header?.getAttribute('aria-expanded'),
      contentHidden: content?.style.display === 'none',
      panelHeight: Math.round(r.height),
      panelWidth: Math.round(r.width),
    };
  });
  record(
    'phone',
    'gold-panel-collapsed',
    !goldCollapsed.missing &&
      goldCollapsed.inSheet &&
      goldCollapsed.headerTag === 'BUTTON' &&
      goldCollapsed.expanded === 'false' &&
      goldCollapsed.contentHidden,
    JSON.stringify(goldCollapsed),
  );
  await page.screenshot({
    path: path.join(OUT, 'phone-gold-collapsed.png'),
  });
  // Expand it and check the file chooser is fully visible (not clipped).
  await page.evaluate(() => {
    document
      .querySelector('#osint-reverse-image-panel > button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(800);
  const goldExpanded = await page.evaluate(() => {
    const panel = document.getElementById('osint-reverse-image-panel');
    const file = panel?.querySelector('input[type="file"]');
    const url = panel?.querySelector('input[type="text"]');
    const run = [...(panel?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent.trim() === 'Run',
    );
    const pr = panel.getBoundingClientRect();
    const fr = file?.getBoundingClientRect();
    const ur = url?.getBoundingClientRect();
    const rr = run?.getBoundingClientRect();
    const inside = (r) =>
      !!r && r.height > 0 && r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1;
    return {
      expanded:
        panel?.querySelector('button')?.getAttribute('aria-expanded'),
      panelHeight: Math.round(pr.height),
      fileVisible: inside(fr),
      urlVisible: inside(ur),
      runVisible: inside(rr),
      fileH: fr ? Math.round(fr.height) : 0,
      runH: rr ? Math.round(rr.height) : 0,
      panelScrollH: panel.scrollHeight,
      panelClientH: panel.clientHeight,
    };
  });
  record(
    'phone',
    'gold-panel-expanded',
    goldExpanded.expanded === 'true' &&
      goldExpanded.fileVisible &&
      goldExpanded.urlVisible &&
      goldExpanded.runVisible,
    JSON.stringify(goldExpanded),
  );
  await page.screenshot({
    path: path.join(OUT, 'phone-gold-expanded.png'),
  });

  // 44px tap targets: every visible toggle button in the sheet.
  const targets = await page.evaluate(() => {
    const btns = [
      ...document.querySelectorAll('#left-panel-stack .data-toggle-btn'),
    ].filter((b) => b.getClientRects().length > 0);
    const small = btns
      .map((b) => ({
        layer: b.closest('[data-layer-id]')?.dataset.layerId,
        h: Math.round(b.getBoundingClientRect().height),
      }))
      .filter((x) => x.h < 44);
    return { checked: btns.length, small: small.slice(0, 10) };
  });
  record(
    'phone',
    'S4-44px-toggles',
    targets.checked > 0 && targets.small.length === 0,
    `checked ${targets.checked} visible toggles; below 44px: ${JSON.stringify(targets.small)}`,
  );

  // Layer search: type a query and check the list filters.
  const search = await page.evaluate(() => {
    const input = document.getElementById('data-layer-search');
    if (!input) return { missing: true };
    input.value = 'sat';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { typed: true };
  });
  await sleep(500);
  const filtered = await page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll('#data-toggles .data-toggle-row'),
    ].map((r) => r.dataset.layerId);
    return { rows, hasSatellites: rows.includes('satellites') };
  });
  record(
    'phone',
    'S4-layer-search',
    !search.missing &&
      filtered.hasSatellites &&
      filtered.rows.length > 0 &&
      filtered.rows.length < 20,
    `query "sat" → ${filtered.rows.length} rows: ${filtered.rows.slice(0, 8).join(', ')}`,
  );
  await page.evaluate(() => {
    const input = document.getElementById('data-layer-search');
    if (input) {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.screenshot({ path: path.join(OUT, 'phone-layers-sheet.png') });
}

async function main() {
  let exitCode = 0;
  const browser = await puppeteer.launch({
    headless: 'new',
    // NOTE (2026-12-07, successor #3): protocolTimeout: 60000 was tried
    // and REVERTED — it failed layers that pass at the default 180s
    // (bhote-koshi-2026/locator timed out at 60s; they pass at 180s).
    // Enables are genuinely slow under swiftshader + cumulative load,
    // not just hung. Default protocol timeout stays.
    args: [
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
    defaultViewport: { width: 1440, height: 900 },
  });
  try {
    // Desktop sweep (chunk slice).
    if (VIEWPORT === 'desktop' || VIEWPORT === 'both') {
      const page = await browser.newPage();
      attachCollectors(page);
      await boot(page, 'desktop 1440x900');
      await sweepViewport(page, 'desktop', { phone: false });
      await page.screenshot({ path: path.join(OUT, 'desktop.png') });
      await page.close();
    }

    // Phone sweep (chunk slice).
    if (VIEWPORT === 'phone' || VIEWPORT === 'both') {
      const phone = await browser.newPage();
      attachCollectors(phone);
      await phone.setViewport({
        width: 390,
        height: 844,
        isMobile: true,
        hasTouch: true,
      });
      await boot(phone, 'phone 390x844');
      await sweepViewport(phone, 'phone', { phone: true });
      if (PHONE_CHECKS) await phoneChecks(phone);
      await phone.close();
    }
  } catch (e) {
    console.error('\x1b[31mHarness error:\x1b[0m', e);
    exitCode = 3;
  } finally {
    const interesting = consoleErrors.filter(
      (e) =>
        !/tiles-token|egress|ERR_NAME_NOT_RESOLVED|Failed to load resource|Cesium|ion/i.test(
          e,
        ),
    );
    console.log(
      `\n  console errors: ${consoleErrors.length} total, ${interesting.length} not matching known pre-existing noise`,
    );
    console.log(`  page errors: ${pageErrors.length}`);
    for (const e of pageErrors.slice(0, 10)) console.log(`    ${e}`);
    console.log(`  failed requests: ${failedRequests.length}`);
    const fails = results.filter((r) => !r.ok);
    console.log(
      `\n  SWEEP (this chunk): ${results.length} checks, ${results.length - fails.length} pass, ${fails.length} fail`,
    );
    for (const f of fails)
      console.log(`    FAIL [${f.viewport}] ${f.layer} — ${f.detail}`);
    // Merge, never overwrite: sweep.json accumulates across chunks.
    try {
      saveIncremental();
    } catch (e) {
      console.log(`  (final merge save failed: ${String(e).slice(0, 120)})`);
    }
    if (fails.length > 0) exitCode = 1;
    await browser.close();
  }
  process.exit(exitCode);
}

main();
