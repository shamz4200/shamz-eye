// Mobile layout guards (S3–S5, 2026-12-07): one phone layout, no clipped
// panels, 44px tap targets.
//
// - responsive.css ≤720px/≤520px rules that position the same chrome
//   mobile-shell.css owns must be scoped under `body:not(.mobile-shell)`;
//   unscoped copies would fight the sheet layout.
// - Borrowed OSINT panels in the sheet must never shrink below content
//   height (flex:none) — the flex shrink is what clipped the gold Reverse
//   Image panel's file chooser.
// - Row controls in the phone sheet are 44px tap targets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = (name) => readFileSync(join(here, name), 'utf8');

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** Top-level rules of one @media block, as { selector, body } pairs. */
function mediaRules(source, mediaQuery) {
  const start = source.indexOf(mediaQuery);
  assert.notEqual(start, -1, `missing ${mediaQuery}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let close = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  assert.notEqual(close, -1, `unbalanced ${mediaQuery}`);
  const inner = source.slice(open + 1, close);
  const rules = [];
  const re = /((?:\s|\/\*[\s\S]*?\*\/)*)([^{}]+?)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(inner))) {
    const selector = norm(m[2]);
    // Skip the comment-only captures (a leading comment with no selector).
    if (selector) rules.push({ selector, body: m[3] });
  }
  return rules;
}

/** Split a selector list on top-level commas. */
function splitTopCommas(selector) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of selector) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const SCOPED_PREFIX = 'body:not(.mobile-shell) ';

// Rail/sheet/panel/title/hud rules that must never apply unscoped at phone
// width while the shell is active.
const MUST_BE_SCOPED = [
  '#pp-toggles',
  '.pp-toggle-group',
  '#clean-view-toggle',
  '#control-panel',
  '#title-bar',
  '#top-center-actions',
  '#title-bar h1',
  '#title-bar .title-logo',
  '#title-bar .frame-rate-readout',
  "#title-bar:has(.frame-rate-readout:not([hidden])) .subtitle",
  '#title-bar h1 > span:last-child',
  '#title-bar .subtitle',
  '#location-bar',
  '#gev-voice-control',
  '#gev-voice-detail',
  '.hud-top-left',
  '.hud-bottom-left',
  '.hud-top-right',
  '.hud-bottom-right',
  '.hud-left-edge',
  '.hud-right-edge',
  '.hud-top-bar',
  '.hud-bottom-bar',
  "#intel-hud[data-variant='operator'] .hud-top-bar",
  '#data-panel',
  '#data-panel.collapsed',
  '#cctv-panel',
  '#cctv-panel.collapsed',
  '#scene-panel',
  '#scene-panel.collapsed',
  '#left-panel-stack',
  '#right-context-rail',
  '#right-context-rail > #pp-toggles',
  '#right-context-rail #pp-toggles.collapsed .pp-header-row',
  '#right-context-rail #cctv-panel',
  '#right-context-rail #cctv-panel.collapsed',
  '#right-context-rail #street-level-panel',
  '#right-context-rail #street-level-panel.collapsed',
  '#right-context-rail #recent-imagery-panel',
  '#right-context-rail #recent-imagery-panel.collapsed',
  '#right-context-rail #radio-panel',
  '#right-context-rail #radio-panel.collapsed',
  '#right-context-rail #global-context-panel',
  '#right-context-rail #global-context-panel.collapsed',
  '#left-panel-stack > #data-panel',
  '#left-panel-stack > #cctv-panel',
  '#left-panel-stack > #street-level-panel',
  '#left-panel-stack > #global-context-panel',
  '#left-panel-stack > #scene-panel',
  '#left-panel-stack > #data-panel.collapsed',
  '#left-panel-stack > #cctv-panel.collapsed',
  '#left-panel-stack > #street-level-panel.collapsed',
  '#left-panel-stack > #global-context-panel.collapsed',
  '#left-panel-stack > #scene-panel.collapsed',
];

// Component caps with no shell counterpart stay unscoped on purpose.
const KEEP_UNSCOPED = [
  '#cctv-frame',
  '.cctv-frame-wrap',
  '.context-radio-mini',
  '#scene-runtime',
  '.button-grid',
  '#style-indicator',
  '#left-panel-stack .panel-glow',
  '#right-context-rail .panel-glow',
];

test('S5: responsive.css phone rules that own the sheet layout are scoped under body:not(.mobile-shell)', () => {
  const source = css('responsive.css');
  const rules = [
    ...mediaRules(source, '@media (max-width: 720px)'),
    ...mediaRules(source, '@media (max-width: 520px)'),
  ];
  const seen = new Set();
  for (const { selector } of rules) {
    for (const part of splitTopCommas(selector)) {
      if (part.startsWith(SCOPED_PREFIX)) {
        seen.add(part.slice(SCOPED_PREFIX.length));
      } else if (MUST_BE_SCOPED.includes(part)) {
        assert.fail(`unscoped phone rule fights the sheet layout: ${part}`);
      }
    }
  }
  for (const target of MUST_BE_SCOPED) {
    assert.ok(
      seen.has(target),
      `expected a scoped phone rule for ${target} (did the rule get deleted instead of scoped?)`,
    );
  }
});

test('S5: component caps stay unscoped (they have no shell counterpart)', () => {
  const source = css('responsive.css');
  const rules = [
    ...mediaRules(source, '@media (max-width: 720px)'),
    ...mediaRules(source, '@media (max-width: 520px)'),
  ];
  const parts = rules.flatMap(({ selector }) => splitTopCommas(selector));
  for (const target of KEEP_UNSCOPED) {
    assert.ok(
      parts.includes(target),
      `expected the unscoped component rule to survive: ${target}`,
    );
    assert.ok(
      !parts.includes(`${SCOPED_PREFIX}${target}`),
      `component rule must not be scoped: ${target}`,
    );
  }
});

/** Declarations of the rule whose selector list is exactly `selector`. */
function ruleBody(source, selector) {
  const want = norm(selector);
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(source))) {
    const sel = norm(m[1].split(/\*\/|\}/).pop());
    if (sel === want) return m[2];
  }
  return null;
}

function declaration(block, prop) {
  // Strip comments first: a comment may name the property (the flex rule's
  // own comment says "flex:none"), which would shadow the declaration.
  const clean = block?.replace(/\/\*[\s\S]*?\*\//g, '');
  const m = clean?.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`));
  return m ? m[1].replace(/\s+/g, ' ').trim() : undefined;
}

test('borrowed OSINT panels in the sheet never shrink below content height', () => {
  const source = css('mobile-shell.css');
  const body = ruleBody(
    source,
    `body.mobile-shell[data-mobile-sheet='layers'] #left-panel-stack > :is( #osint-exiftool-panel, #osint-sherlock-panel, #osint-holehe-panel, #osint-framework-panel, #osint-webcams-panel, #osint-hunter-panel, #osint-worldmonitor-panel, #osint-maigret-panel, #osint-amass-panel, #osint-subfinder-panel, #osint-theharvester-panel, #osint-voter-records-panel, #osint-spiderfoot-panel, #osint-reverse-image-panel, #shamz-markets-panel )`,
  );
  assert.ok(body, 'borrowed-panel rule missing from mobile-shell.css');
  assert.equal(declaration(body, 'flex'), 'none !important');
});

test('S4: row controls in the phone sheet are 44px tap targets', () => {
  const source = css('mobile-shell.css');
  const toggle = ruleBody(
    source,
    "body.mobile-shell #left-panel-stack .data-toggle-btn",
  );
  assert.ok(toggle, 'phone toggle-button rule missing');
  assert.equal(declaration(toggle, 'min-height'), '44px');
  assert.equal(declaration(toggle, 'min-width'), '44px');
  const reverseImage = ruleBody(
    source,
    'body.mobile-shell #osint-reverse-image-panel button, body.mobile-shell #osint-reverse-image-panel input',
  );
  assert.ok(reverseImage, 'phone reverse-image control rule missing');
  assert.equal(declaration(reverseImage, 'min-height'), '44px');
});
