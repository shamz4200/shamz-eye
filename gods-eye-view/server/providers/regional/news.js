import { fetchRegionalJson } from './http.js';
import { normalizeRegionalArticles } from '../../../src/data/regionalModel.js';

// Regional headlines come from the GDELT Project DOC 2.0 API only.
//
// GDELT's Terms of Use (https://www.gdeltproject.org/about.html#termsofuse,
// verified live 2026-12-10) release its datasets "for unlimited and
// unrestricted use for any academic, commercial, or governmental use of any
// kind without fee", with a citation and a link to the GDELT Project
// required — so it is safe to display in the app. The previous primary,
// Google News RSS, is NOT: its feed states it is "made available solely for
// the purpose of rendering Google News results within a personal feed reader
// for personal, non-commercial use" and that any other use "is expressly
// prohibited", so it was removed entirely rather than kept as a fallback.
// Article links still point at the original publishers and retain
// publisher terms; GDELT is only the index.
//
// GDELT failure mode, diagnosed 2026-12-10 (see
// cockpit-tabs-build/NOTES.md §11): the DOC API throttles shared egress
// IPs with intermittent HTTP 429 ("Please limit requests to one every 5
// seconds...") AND answers slowly — a live 200 took 17.0 s and 429s took
// 12.3–13.6 s from this VM. The old 12 s timeout therefore aborted even
// responses GDELT would have delivered, and one 429 killed the refresh.
// So each attempt gets a 30 s timeout and a 429/timeout is retried twice
// with 6 s then 12 s backoff (at or above GDELT's 5 s spacing). Our own
// volume is tiny (5-minute server cache + in-flight coalescing in
// briefing.js), so the retries stay well inside the limit. Failures are
// logged server-side only; the client still sees just 'unavailable'.
const GDELT_TIMEOUT_MS = 30_000;
const GDELT_MAX_ATTEMPTS = 3;
const GDELT_RETRY_DELAYS_MS = [6_000, 12_000];

function isGdeltRetryable(error) {
  if (!error) return false;
  if (error.name === 'AbortError') return true;
  return /429/.test(error.message || '');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchRegionalNews(
  place,
  { fetchJson = fetchRegionalJson, wait = sleep } = {},
) {
  const query = place?.locality || place?.region || place?.country;
  if (!query)
    return { status: 'unavailable', query: null, articles: [], source: null };
  const params = new URLSearchParams({
    query: `"${String(query).replace(/["\\]/g, ' ').trim()}"`,
    mode: 'artlist',
    format: 'json',
    maxrecords: '5',
    sort: 'datedesc',
    timespan: '48h',
  });
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?${params}`;
  for (let attempt = 1; attempt <= GDELT_MAX_ATTEMPTS; attempt += 1) {
    try {
      const payload = await fetchJson(url, {
        headers: { 'User-Agent': 'GodsEyeView/0.1' },
        timeoutMs: GDELT_TIMEOUT_MS,
      });
      const articles = normalizeRegionalArticles(payload, 5);
      return {
        status: articles.length ? 'ready' : 'empty',
        query,
        articles,
        source: 'GDELT Project',
      };
    } catch (error) {
      console.warn(
        `[regional-news] GDELT attempt ${attempt}/${GDELT_MAX_ATTEMPTS} failed for "${query}":`,
        error?.message || String(error),
      );
      if (attempt >= GDELT_MAX_ATTEMPTS || !isGdeltRetryable(error)) break;
      await wait(GDELT_RETRY_DELAYS_MS[attempt - 1]);
    }
  }
  return { status: 'unavailable', query, articles: [], source: null };
}

export { fetchRegionalNews };
