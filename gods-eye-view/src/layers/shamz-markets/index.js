import { t } from '../../i18n/index.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const money = (value) =>
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

// Sub-dollar coins need more decimals to read at all (DOGE $0.05 at 2dp
// hides the price); $1+ coins stay at 2dp, exactly as before.
const moneyFor = (value) => {
  const digits = value >= 1 ? 2 : value >= 0.01 ? 4 : 6;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
};

/** Own the SHAMZ markets panel and its refresh lifecycle. */
export function createShamzMarketsLayer({ source } = {}) {
  if (typeof source?.getSnapshot !== 'function')
    throw new TypeError('SHAMZ markets require a snapshot source');
  let _panel = null;
  let _body = null;
  let _request = null;
  let _snapshot = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    const snapshot = _snapshot;
    if (!snapshot) {
      _body.innerHTML = `<div style="color:#e8c15a">${t('SHAMZ markets feed unavailable — retrying…')}</div>`;
      return;
    }
    const bySymbol = new Map(
      snapshot.assets.map((asset) => [asset.symbol, asset]),
    );
    const btc = bySymbol.get('BTC');
    const sol = bySymbol.get('SOL');
    const eth = bySymbol.get('ETH');
    const xrp = bySymbol.get('XRP');
    const doge = bySymbol.get('DOGE');
    const levels = snapshot.levels ?? {};
    const btcLevels = levels.btc ?? {};
    const solLevels = levels.sol ?? {};
    const badge = snapshot.stale
      ? `<span style="color:#ffb020">${t('STALE')}</span>`
      : `<span style="color:#7dd87d">${t('LIVE')}</span>`;
    // One coin row: symbol, gold price, 24h change chip, Kraken tag.
    // Missing change (no open in the feed) shows no chip, never a guess.
    // Callers pass t('BTC') etc. literally so the i18n scanner sees them.
    const coinRow = (label, asset) => {
      const change =
        asset && Number.isFinite(asset.change24hPct)
          ? `<span style="color:${asset.change24hPct >= 0 ? '#7dd87d' : '#ff7070'}">${t('24h {change}', { change: `${asset.change24hPct >= 0 ? '+' : ''}${asset.change24hPct.toFixed(2)}%` })}</span> `
          : '';
      return (
        `<div style="margin-top:8px"><span style="color:#ffffff">${label}</span> ` +
        `<span style="color:#e8c15a;font-weight:bold">$${asset ? moneyFor(asset.price) : '—'}</span> ` +
        change +
        `<span style="color:#888888">${t('OBSERVED · Kraken')}</span></div>`
      );
    };
    const vsFloor =
      btc && Number.isFinite(btcLevels.floor)
        ? btc.price - btcLevels.floor
        : null;
    _body.innerHTML =
      `<div style="display:flex;justify-content:space-between;align-items:center">` +
      `<span style="color:#e8c15a;font-weight:bold">${t('◆ SHAMZ MARKETS')}</span><span>${badge}</span></div>` +
      coinRow(t('BTC'), btc) +
      (Number.isFinite(btcLevels.floor)
        ? `<div style="color:#cccccc">` +
          (vsFloor === null
            ? t('Floor {floor}', { floor: `$${money(btcLevels.floor)}` })
            : vsFloor >= 0
              ? t('Floor {floor} · {delta} above', {
                  floor: `$${money(btcLevels.floor)}`,
                  delta: `+$${money(vsFloor)}`,
                })
              : t('Floor {floor} · {delta} below', {
                  floor: `$${money(btcLevels.floor)}`,
                  delta: `-$${money(Math.abs(vsFloor))}`,
                })) +
          (btcLevels.floorStatus ? ` · ${esc(btcLevels.floorStatus)}` : '') +
          `</div>`
        : '') +
      (Number.isFinite(btcLevels.lastClose)
        ? `<div style="color:#888888">${t('Last close {price}', { price: `$${money(btcLevels.lastClose)}` })}</div>`
        : '') +
      coinRow(t('SOL'), sol) +
      (solLevels.setup
        ? `<div style="color:#cccccc">${esc(solLevels.setup)}` +
          (Number.isFinite(solLevels.entryRef)
            ? ` · ${t('entry ref {price}', { price: `$${money(solLevels.entryRef)}` })}`
            : '') +
          (Number.isFinite(solLevels.stop)
            ? ` · ${t('stop {price}', { price: `$${money(solLevels.stop)}` })}`
            : '') +
          `</div>`
        : '') +
      (Number.isFinite(solLevels.tp1) || Number.isFinite(solLevels.tp2)
        ? `<div style="color:#cccccc">` +
          (Number.isFinite(solLevels.tp1)
            ? t('TP1 {price} {status} ·', {
                price: `$${money(solLevels.tp1)}`,
                status: esc(solLevels.tp1Status ?? ''),
              }) + ' '
            : '') +
          (Number.isFinite(solLevels.tp2)
            ? t('TP2 {price}', { price: `$${money(solLevels.tp2)}` })
            : '') +
          (Number.isFinite(solLevels.trackingR)
            ? ` · ${t('tracking +{r}R', { r: solLevels.trackingR })}`
            : '') +
          `</div>`
        : '') +
      (Number.isFinite(solLevels.lastClose)
        ? `<div style="color:#888888">${t('Last close {price}', { price: `$${money(solLevels.lastClose)}` })}</div>`
        : '') +
      // New coins carry no levels: there is no levels source for them,
      // so the panel says so instead of inventing any.
      coinRow(t('ETH'), eth) +
      coinRow(t('XRP'), xrp) +
      coinRow(t('DOGE'), doge) +
      `<div style="color:#888888">${t('ETH · XRP · DOGE — prices only, no levels recorded')}</div>` +
      `<div style="margin-top:8px;color:#888888;font-size:11px">${t('Levels as of {label} ·', { label: esc(levels.asOfLabel ?? 'recorded scan') })} ` +
      `${t('Prices live, levels are recorded calls, not live signals.')}</div>`;
  }

  const layer = {
    id: 'shamz-markets',
    name: 'SHAMZ Markets',
    icon: '◆',
    source: 'Kraken · LIVE',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('SHAMZ markets layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'shamz-markets-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:16px;width:300px;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('◆ SHAMZ MARKETS');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _body = document.createElement('div');
      _panel.append(header, _body);
      document.body.append(_panel);
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:ShamzMarkets] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      void layer.update();
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      _request?.abort();
      const request = new AbortController();
      _request = request;
      try {
        const snapshot = await source.getSnapshot({ signal: request.signal });
        if (request.signal.aborted || _request !== request || !_enabled)
          return false;
        if (!snapshot) throw new Error('Malformed SHAMZ markets response');
        _snapshot = snapshot;
        _count = snapshot.assets?.length ?? 0;
        _lastUpdate = Date.now();
        _lastError = null;
        render();
        console.log(`[Data:ShamzMarkets] Updated: ${_count} assets`);
        return true;
      } catch (e) {
        if (request.signal.aborted || _request !== request || !_enabled)
          return false;
        console.warn('[Data:ShamzMarkets] Fetch error:', e);
        _lastError = e?.message || t('SHAMZ markets unavailable');
        if (_snapshot) {
          _snapshot = { ..._snapshot, stale: true };
          render();
        } else {
          render();
        }
        return false;
      } finally {
        if (_request === request) _request = null;
      }
    },

    destroy() {
      _request?.abort();
      _request = null;
      _enabled = false;
      _panel?.remove();
      _panel = null;
      _body = null;
      _snapshot = null;
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
    },

    getStats() {
      return {
        count: _count,
        lastUpdate: _lastUpdate,
        error: _lastError,
      };
    },
  };
  return layer;
}
