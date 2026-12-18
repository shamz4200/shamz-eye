// OSINT Company Emails (Hunter.io) — Shamz Eye layer provider.
// Three actions on one key (free plan: 50 credits/month):
//   domain   — Domain Search: employee emails at a company domain
//              (1 credit per search that finds something; a search that
//              finds nothing is free).
//   finder   — Email Finder: first/last name + domain -> the person's
//              most likely email + confidence score (1 credit).
//   verifier — Email Verifier: deliverability of one address (0.5 credit).
// Synchronous POST, one call, ~2-5s (like Holehe — no job queue).
// The API key comes from process.env.HUNTER_API_KEY (the fork's .env,
// never committed, never logged). The key is sent only to
// api.hunter.io in the X-API-KEY header; it never appears in any
// response, error, or log. Inputs are validated strictly and sent
// only as query parameters — no user-controlled URLs, no SSRF.
// The Verifier may answer 202 (still checking, up to ~20s): the
// provider retries the same GET once after 5s before giving up.
const DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const NAME_RE = /^[A-Za-z][A-Za-z'’\- ]{0,63}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
const HUNTER_API = 'https://api.hunter.io/v2';
const TIMEOUT_MS = 30000;
const VERIFIER_RETRY_DELAY_MS = 5000;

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

function hunterErrorStatus(status) {
  if (status === 401 || status === 403) return 503;
  if (status === 429) return 429;
  return 502;
}

function mapHunterError(status) {
  if (status === 401 || status === 403) return 'hunter_unavailable';
  if (status === 429) return 'hunter_rate_limited';
  return 'hunter_error';
}

function mapEmailSources(sources) {
  return Array.isArray(sources)
    ? sources
        .filter((source) => source && typeof source === 'object')
        .map((source) => ({
          domain: typeof source.domain === 'string' ? source.domain : '',
          uri: typeof source.uri === 'string' ? source.uri : '',
        }))
        .filter((source) => source.domain || source.uri)
    : [];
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
      const action =
        typeof payload?.action === 'string' ? payload.action : 'domain';
      if (action !== 'domain' && action !== 'finder' && action !== 'verifier') {
        return json(400, { error: 'invalid_action' });
      }
      const domain =
        typeof payload?.domain === 'string'
          ? payload.domain.trim().toLowerCase()
          : '';
      if (action !== 'verifier' && !DOMAIN_RE.test(domain)) {
        return json(400, { error: 'invalid_domain' });
      }
      let firstName = '';
      let lastName = '';
      let email = '';
      if (action === 'finder') {
        firstName =
          typeof payload?.firstName === 'string'
            ? payload.firstName.trim()
            : '';
        lastName =
          typeof payload?.lastName === 'string'
            ? payload.lastName.trim()
            : '';
        if (!NAME_RE.test(firstName) || !NAME_RE.test(lastName)) {
          return json(400, { error: 'invalid_name' });
        }
      }
      if (action === 'verifier') {
        email =
          typeof payload?.email === 'string'
            ? payload.email.trim().toLowerCase()
            : '';
        if (!EMAIL_RE.test(email)) {
          return json(400, { error: 'invalid_email' });
        }
      }
      const apiKey = process.env.HUNTER_API_KEY;
      if (!apiKey) return json(503, { error: 'hunter_unavailable' });
      const started = Date.now();
      const credits = async () => {
        // The account endpoint is free (costs no credits) and reports the
        // searches quota, so the panel can show what is left this month.
        // Best effort: a failure here just leaves creditsRemaining null.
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
            return Math.max(0, searches.available - searches.used);
          }
        } catch {
          // Leave creditsRemaining null.
        }
        return null;
      };
      const creditsUsedOf = (response) => {
        const header = response.headers.get('x-credits-used');
        const used = header === null ? null : Number(header);
        return Number.isFinite(used) ? used : null;
      };
      if (action === 'finder') {
        let search;
        try {
          search = await fetchJson(
            `${HUNTER_API}/email-finder?domain=${encodeURIComponent(domain)}` +
              `&first_name=${encodeURIComponent(firstName)}` +
              `&last_name=${encodeURIComponent(lastName)}`,
            apiKey,
            TIMEOUT_MS,
          );
        } catch {
          return json(503, { error: 'hunter_unavailable' });
        }
        const { response, payload: data } = search;
        if (!response.ok) {
          // Finder answers 404 when it cannot find the person — that is
          // a result (not found), not an error.
          if (response.status === 404) {
            return json(200, {
              action: 'finder',
              firstName,
              lastName,
              domain,
              found: false,
              email: null,
              score: null,
              position: '',
              company: '',
              sources: [],
              creditsUsed: creditsUsedOf(response),
              creditsRemaining: await credits(),
              durationMs: Date.now() - started,
            });
          }
          return json(hunterErrorStatus(response.status), {
            error: mapHunterError(response.status),
          });
        }
        if (!data || typeof data.data !== 'object' || data.data === null) {
          return json(502, { error: 'hunter_error' });
        }
        const found = data.data;
        return json(200, {
          action: 'finder',
          firstName,
          lastName,
          domain,
          found: typeof found.email === 'string' && found.email.length > 0,
          email: typeof found.email === 'string' ? found.email : null,
          score: typeof found.score === 'number' ? found.score : null,
          position:
            typeof found.position === 'string' ? found.position : '',
          company:
            typeof found.company === 'string' ? found.company : '',
          sources: mapEmailSources(found.sources),
          creditsUsed: creditsUsedOf(response),
          creditsRemaining: await credits(),
          durationMs: Date.now() - started,
        });
      }
      if (action === 'verifier') {
        let search;
        try {
          search = await fetchJson(
            `${HUNTER_API}/email-verifier?email=${encodeURIComponent(email)}`,
            apiKey,
            TIMEOUT_MS,
          );
        } catch {
          return json(503, { error: 'hunter_unavailable' });
        }
        // 202 means Hunter is still checking (up to ~20s): one retry
        // after a short wait, then report it as pending.
        if (search.response.status === 202) {
          await new Promise((resolve) =>
            setTimeout(resolve, VERIFIER_RETRY_DELAY_MS),
          );
          try {
            search = await fetchJson(
              `${HUNTER_API}/email-verifier?email=${encodeURIComponent(email)}`,
              apiKey,
              TIMEOUT_MS,
            );
          } catch {
            return json(503, { error: 'hunter_unavailable' });
          }
          if (search.response.status === 202) {
            return json(503, { error: 'hunter_verification_pending' });
          }
        }
        const { response, payload: data } = search;
        if (!response.ok) {
          return json(hunterErrorStatus(response.status), {
            error: mapHunterError(response.status),
          });
        }
        if (!data || typeof data.data !== 'object' || data.data === null) {
          return json(502, { error: 'hunter_error' });
        }
        const verdict = data.data;
        const check = (key) =>
          typeof verdict[key] === 'boolean' ? verdict[key] : null;
        return json(200, {
          action: 'verifier',
          email,
          status: typeof verdict.status === 'string' ? verdict.status : 'unknown',
          score: typeof verdict.score === 'number' ? verdict.score : null,
          checks: {
            regexp: check('regexp'),
            gibberish: check('gibberish'),
            disposable: check('disposable'),
            webmail: check('webmail'),
            mxRecords: check('mx_records'),
            smtpServer: check('smtp_server'),
            smtpCheck: check('smtp_check'),
            acceptAll: check('accept_all'),
            block: check('block'),
          },
          sources: mapEmailSources(verdict.sources),
          creditsUsed: creditsUsedOf(response),
          creditsRemaining: await credits(),
          durationMs: Date.now() - started,
        });
      }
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
        return json(hunterErrorStatus(response.status), {
          error: mapHunterError(response.status),
        });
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
            sources: mapEmailSources(email.sources),
          }))
        : [];
      return json(200, {
        action: 'domain',
        domain,
        total: typeof data.meta?.results === 'number'
          ? data.meta.results
          : emails.length,
        emails,
        creditsUsed: creditsUsedOf(response),
        creditsRemaining: await credits(),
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
