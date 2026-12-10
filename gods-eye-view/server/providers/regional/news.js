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
async function fetchRegionalNews(place) {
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
  try {
    const payload = await fetchRegionalJson(
      `https://api.gdeltproject.org/api/v2/doc/doc?${params}`,
      {
        headers: { 'User-Agent': 'GodsEyeView/0.1' },
        timeoutMs: 12_000,
      },
    );
    const articles = normalizeRegionalArticles(payload, 5);
    return {
      status: articles.length ? 'ready' : 'empty',
      query,
      articles,
      source: 'GDELT Project',
    };
  } catch {
    return { status: 'unavailable', query, articles: [], source: null };
  }
}

export { fetchRegionalNews };
