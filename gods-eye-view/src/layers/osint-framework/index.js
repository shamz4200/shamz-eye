import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the OSINT Framework index panel (33 categories, ~1400 tools). */
export function createOsintFrameworkLayer({ source } = {}) {
  if (typeof source?.getTree !== 'function')
    throw new TypeError('OSINT Framework requires a tree source');
  let _panel = null;
  let _body = null;
  let _input = null;
  let _tree = null;
  let _open = new Set();
  let _query = '';
  let _request = null;
  let _lastError = null;
  let _enabled = false;

  function matches(node, query) {
    const name = String(node.name ?? '').toLowerCase();
    if (name.includes(query)) return true;
    return (node.children ?? []).some((child) => matches(child, query));
  }

  function renderNode(node, depth) {
    const kids = node.children ?? [];
    const isLeaf = kids.length === 0;
    const indent = depth * 12;
    if (isLeaf) {
      if (node.url) {
        return `<div style="margin-left:${indent}px;color:#cccccc">• <a href="${esc(node.url)}" target="_blank" rel="noopener" style="color:#e8c15a">${esc(node.name)}</a>${node.type ? ` <span style="color:#888888">[${esc(node.type)}]</span>` : ''}</div>`;
      }
      return `<div style="margin-left:${indent}px;color:#cccccc">• ${esc(node.name)}</div>`;
    }
    const open = _open.has(node.name) || _query !== '';
    const arrow = open ? '▾' : '▸';
    let html = `<div style="margin-left:${indent}px;color:#ffffff;cursor:pointer" data-category="${esc(node.name)}">${arrow} ${esc(node.name)} <span style="color:#888888">(${kids.length})</span></div>`;
    if (open) {
      for (const child of kids) {
        if (_query === '' || matches(child, _query)) {
          html += renderNode(child, depth + 1);
        }
      }
    }
    return html;
  }

  function render() {
    if (!_body) return;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('OSINT Framework')}</div>`;
    lines += `<div style="margin-top:6px"><a href="https://osintframework.com/" target="_blank" rel="noopener" style="color:#e8c15a">${t('Open the full framework')}</a></div>`;
    if (!_tree) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Loading the framework…')}</div>`;
    } else {
      const categories = _tree.children ?? [];
      const visible = _query === ''
        ? categories
        : categories.filter((cat) => matches(cat, _query));
      if (visible.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No matching tools')}</div>`;
      } else {
        for (const cat of visible) {
          lines += renderNode(cat, 0);
        }
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
    for (const el of _body.querySelectorAll('[data-category]')) {
      el.addEventListener('click', () => {
        const name = el.getAttribute('data-category');
        if (_open.has(name)) _open.delete(name);
        else _open.add(name);
        render();
      });
    }
  }

  async function load() {
    if (_tree || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    render();
    try {
      const payload = await source.getTree({ signal: request.signal });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _tree = payload.tree;
      render();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintFramework] Load error:', e);
      _lastError = e?.message || t('Framework unavailable');
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'osint-framework',
    name: 'OSINT Framework',
    icon: '◎',
    source: 'OSINT Framework · local',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT Framework layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-framework-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:1280px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('OSINT Framework');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _input = document.createElement('input');
      _input.type = 'text';
      _input.placeholder = t('Search the framework…');
      _input.setAttribute('aria-label', t('Search the framework…'));
      _input.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _input.addEventListener('input', () => {
        _query = _input.value.trim().toLowerCase();
        render();
      });
      _body = document.createElement('div');
      _panel.append(header, _input, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 3);
      bindOsintPanelLayout();
      _open = new Set();
      _query = '';
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintFramework] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      void load();
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      // Alive means enabled — not "tree loaded yet". The panel is opened
      // in order to GET the tree; returning false here would make the
      // lifecycle reject the enable (see lifecycle.js). The panel renders
      // its own "Loading…" state until load() delivers the tree.
      return true;
    },

    destroy() {
      _request?.abort();
      _request = null;
      _tree = null;
      _panel?.remove();
      _panel = null;
      _body = null;
      _input = null;
      _enabled = false;
    },
  };

  return layer;
}
