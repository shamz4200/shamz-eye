/**
 * qa-phone-checks-targeted.mjs — targeted phone UI checks (gold Reverse
 * Image panel, 44px targets, layer search) WITHOUT the S3/flights enable.
 *
 * Why this exists (2026-12-08 ~00:59 GMT): the sweep script's phoneChecks
 * enables flights for its S3 check, and the 9,149-feature flights load
 * blocks the page's main thread under headless swiftshader, so the very
 * next evaluate (re-opening the sheet) times out at the 180s protocol
 * timeout — twice in a row, at the identical step. The gold panel, 44px
 * and search checks never ran. This script runs the identical
 * assertions (copied from qa-mobile-layers.mjs phoneChecks) but skips
 * the S3/flights enable, so the page stays responsive.
 *
 * Run:  node scripts/qa-phone-checks-targeted.mjs --url http://localhost:4174
 * Results: ~/workspace/shamz-eye/mobile-qa/phone-checks-targeted.json
 *          + phone-gold-collapsed.png, phone-gold-expanded.png,
 *            phone-layers-sheet.png (same names as the sweep uses).
 * Does NOT touch sweep.json (the sweep merges there; this is a separate
 * evidence file so the two writers never race).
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(check, ok, detail) {
  results.push({ check, ok, detail });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] [phone] ${check} — ${detail}`);
}

async function main() {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
    defaultViewport: { width: 1440, height: 900 },
  });
  try {
    const phone = await browser.newPage();
    await phone.setViewport({
      width: 390,
      height: 844,
      isMobile: true,
      hasTouch: true,
    });
    await phone.goto(APP_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    await phone.waitForFunction(
      () => window.__godsEyeView?.viewer && window.__godsEyeView?.dataManager,
      { timeout: 180000, polling: 500 },
    );
    await sleep(2000);
    console.log('  booted phone 390x844');

    // Open the Layers sheet from the tab bar.
    await phone.evaluate(() => {
      document
        .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(1200);
    const sheet = await phone.evaluate(() => {
      const body = document.body;
      const stack = document.getElementById('left-panel-stack');
      return {
        sheet: body.getAttribute('data-mobile-sheet'),
        stackVisible: !!stack && getComputedStyle(stack).display !== 'none',
      };
    });
    record(
      'layers-sheet-opens',
      sheet.sheet === 'layers' && sheet.stackVisible,
      JSON.stringify(sheet),
    );

    // Gold Reverse Image panel: enable it, check collapsed-then-expanded.
    // (Identical assertions to qa-mobile-layers.mjs phoneChecks; the S3
    // flights enable that precedes them there is deliberately skipped.)
    await phone.evaluate(async () => {
      await window.__godsEyeView.dataManager.setEnabled(
        'osint-reverse-image',
        true,
      );
    });
    await sleep(1500);
    const goldCollapsed = await phone.evaluate(() => {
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
      'gold-panel-collapsed',
      !goldCollapsed.missing &&
        goldCollapsed.inSheet &&
        goldCollapsed.headerTag === 'BUTTON' &&
        goldCollapsed.expanded === 'false' &&
        goldCollapsed.contentHidden,
      JSON.stringify(goldCollapsed),
    );
    await phone.screenshot({
      path: path.join(OUT, 'phone-gold-collapsed.png'),
    });
    // Expand it and check the file chooser is fully visible (not clipped).
    await phone.evaluate(() => {
      document
        .querySelector('#osint-reverse-image-panel > button')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(800);
    const goldExpanded = await phone.evaluate(() => {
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
      'gold-panel-expanded',
      goldExpanded.expanded === 'true' &&
        goldExpanded.fileVisible &&
        goldExpanded.urlVisible &&
        goldExpanded.runVisible,
      JSON.stringify(goldExpanded),
    );
    await phone.screenshot({
      path: path.join(OUT, 'phone-gold-expanded.png'),
    });

    // 44px tap targets: every visible toggle button in the sheet.
    const targets = await phone.evaluate(() => {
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
      'S4-44px-toggles',
      targets.checked > 0 && targets.small.length === 0,
      `checked ${targets.checked} visible toggles; below 44px: ${JSON.stringify(targets.small)}`,
    );

    // Layer search: type a query and check the list filters.
    const search = await phone.evaluate(() => {
      const input = document.getElementById('data-layer-search');
      if (!input) return { missing: true };
      input.value = 'sat';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return { typed: true };
    });
    await sleep(500);
    const filtered = await phone.evaluate(() => {
      const rows = [
        ...document.querySelectorAll('#data-toggles .data-toggle-row'),
      ].map((r) => r.dataset.layerId);
      return { rows, hasSatellites: rows.includes('satellites') };
    });
    record(
      'S4-layer-search',
      !search.missing &&
        filtered.hasSatellites &&
        filtered.rows.length > 0 &&
        filtered.rows.length < 20,
      `query "sat" → ${filtered.rows.length} rows: ${filtered.rows.slice(0, 8).join(', ')}`,
    );
    await phone.evaluate(() => {
      const input = document.getElementById('data-layer-search');
      if (input) {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await phone.screenshot({ path: path.join(OUT, 'phone-layers-sheet.png') });

    await phone.close();
  } catch (e) {
    console.error('Harness error:', e);
    record('harness', false, String(e).slice(0, 200));
  } finally {
    await browser.close();
  }
  writeFileSync(
    path.join(OUT, 'phone-checks-targeted.json'),
    JSON.stringify({ url: APP_URL, results }, null, 2),
  );
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n  TARGETED PHONE CHECKS: ${results.length} checks, ${pass} pass, ${results.length - pass} fail`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main();
