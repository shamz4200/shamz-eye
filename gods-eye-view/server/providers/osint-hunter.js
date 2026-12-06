// OSINT Company Emails (Hunter.io) — Shamz Eye layer provider.
// Finds employee email addresses at a company domain via Hunter's
// Domain Search API (free plan: 50 credits/month, 1 credit per
// search that finds something; a search that finds nothing is free).
// Synchronous POST, one call, ~2-5s (like Holehe — no job queue).
// The API key comes from process.env.HUNTER_API_KEY (the fork's .env,
// never committed, never logged). The key is sent only to
// api.hunter.io in the X-API-KEY header; it never appears in any
// response, error, or log. The domain is validated strictly and sent
// only as a query parameter — no user-controlled URLs, no SSRF.
const DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HUNTER_API = 'https://api.hunter.io/v2';
const TIMEOUT_MS = 30000;

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function fetchJson(url, apiKey, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { 'X-API-KEY': apiKey, Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await response.text();
    return { response, payload: safeJson(text) };
  } finally {
    clearTimeout(timer);
  }
}

export function osintHunterProxy() {
  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1024) return json(413, { error: 'payload_too_large' });
        chunks.push(chunk);
      }
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(400, { error: 'invalid_json' });
      }
      const domain =
        typeof payload?.domain === 'string'
          ? payload.domain.trim().toLowerCase()
          : '';
      if (!DOMAIN_RE.test(domain)) {
        return json(400, { error: 'invalid_domain' });
      }
      const apiKey = process.env.HUNTER_API_KEY;
      if (!apiKey) return json(503, { error: 'hunter_unavailable' });
      const started = Date.now();
      let search;
      try {
        search = await fetchJson(
          `${HUNTER_API}/domain-search?domain=${encodeURIComponent(domain)}`,
          apiKey,
          TIMEOUT_MS,
        );
      } catch {
        return json(503, { error: 'hunter_unavailable' });
      }
      const { response, payload: data } = search;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return json(503, { error: 'hunter_unavailable' });
        }
        if (response.status === 429) {
          return json(429, { error: 'hunter_rate_limited' });
        }
        return json(502, { error: 'hunter_error' });
      }
      if (!data || typeof data.data !== 'object' || data.data === null) {
        return json(502, { error: 'hunter_error' });
      }
      const emails = Array.isArray(data.data.emails)
        ? data.data.emails.map((email) => ({
            value: typeof email.value === 'string' ? email.value : '',
            firstName:
              typeof email.first_name === 'string' ? email.first_name : '',
            lastName:
              typeof email.last_name === 'string' ? email.last_name : '',
            position:
              typeof email.position === 'string' ? email.position : '',
            confidence:
              typeof email.confidence === 'number' ? email.confidence : null,
            sources: Array.isArray(email.sources)
              ? email.sources
                  .filter(
                    (source) =>
                      source && typeof source === 'object',
                  )
                  .map((source) => ({
                    domain:
                      typeof source.domain === 'string' ? source.domain : '',
                    uri: typeof source.uri === 'string' ? source.uri : '',
                  }))
                  .filter((source) => source.domain || source.uri)
              : [],
          }))
        : [];
      const creditsUsedHeader = response.headers.get('x-credits-used');
      const creditsUsed =
        creditsUsedHeader === null ? null : Number(creditsUsedHeader);
      // The account endpoint is free (costs no credits) and reports the
      // searches quota, so the panel can show what is left this month.
      // Best effort: a failure here just leaves creditsRemaining null.
      let creditsRemaining = null;
      try {
        const account = await fetchJson(
          `${HUNTER_API}/account`,
          apiKey,
          TIMEOUT_MS,
        );
        const searches = account.payload?.data?.requests?.searches;
        if (
          account.response.ok &&
          searches &&
          typeof searches.used === 'number' &&
          typeof searches.available === 'number'
        ) {
          creditsRemaining = Math.max(
            0,
            searches.available - searches.used,
          );
        }
      } catch {
        // Leave creditsRemaining null.
      }
      return json(200, {
        domain,
        total: typeof data.meta?.results === 'number'
          ? data.meta.results
          : emails.length,
        emails,
        creditsUsed: Number.isFinite(creditsUsed) ? creditsUsed : null,
        creditsRemaining,
        durationMs: Date.now() - started,
      });
    } catch {
      return json(503, { error: 'hunter_unavailable' });
    }
  }

  return {
    name: 'osint-hunter',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/hunter', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/hunter', handler);
    },
  };
}
