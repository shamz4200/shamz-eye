import { greatCircleMeters } from '../geoDistance.js';

const MAX_ARTICLES = 5;

function cleanText(value, maxLength = 180) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function safeHttpUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** Normalize a Nominatim reverse-geocode response into cockpit-sized place context. */
export function normalizeRegionalPlace(payload) {
  const address = payload?.address || {};
  const locality = cleanText(
    address.city ||
      address.town ||
      address.village ||
      address.municipality ||
      address.hamlet ||
      address.county,
    90,
  );
  const region = cleanText(
    address.state || address.region || address.county,
    90,
  );
  const country = cleanText(address.country, 90);
  const label =
    [locality, region]
      .filter(
        (value, index, values) => value && values.indexOf(value) === index,
      )
      .join(', ') ||
    country ||
    cleanText(payload?.display_name, 120);
  if (!label) return null;
  return {
    label,
    locality: locality || null,
    region: region || null,
    country: country || null,
    countryCode: cleanText(address.country_code, 4).toUpperCase() || null,
  };
}

/** Normalize and deduplicate GDELT ArticleList output without trusting article HTML. */
export function normalizeRegionalArticles(payload, limit = MAX_ARTICLES) {
  const rows = Array.isArray(payload?.articles) ? payload.articles : [];
  const seen = new Set();
  const articles = [];
  for (const row of rows) {
    const url = safeHttpUrl(row?.url || row?.url_mobile);
    const title = cleanText(row?.title, 180);
    if (!url || !title) continue;
    const signature = `${title.toLowerCase()}|${new URL(url).hostname}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    const rawDate = cleanText(row?.seendate, 32);
    const compactDate = /^(\d{8})T(\d{6})Z$/.exec(rawDate);
    const candidateDate = compactDate
      ? `${compactDate[1].slice(0, 4)}-${compactDate[1].slice(4, 6)}-${compactDate[1].slice(6, 8)}T${compactDate[2].slice(0, 2)}:${compactDate[2].slice(2, 4)}:${compactDate[2].slice(4, 6)}Z`
      : rawDate;
    const parsedMs = Date.parse(candidateDate);
    const validDate =
      Number.isFinite(parsedMs) &&
      (!compactDate ||
        new Date(parsedMs).toISOString().slice(0, 19) ===
          candidateDate.slice(0, 19));
    const publishedAt = validDate
      ? compactDate
        ? candidateDate
        : new Date(parsedMs).toISOString()
      : null;
    articles.push({
      title,
      url,
      domain: cleanText(
        row?.domain || new URL(url).hostname.replace(/^www\./, ''),
        80,
      ),
      publishedAt,
      sourceCountry: cleanText(row?.sourcecountry, 60) || null,
    });
    if (articles.length >= Math.max(1, Math.min(MAX_ARTICLES, limit))) break;
  }
  return articles;
}

/** A reported number, or null when the observation is missing or not numeric. */
function observedNumber(value) {
  if (
    value == null ||
    typeof value === 'boolean' ||
    (typeof value === 'string' && !value.trim())
  )
    return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

/** Normalize Open-Meteo current conditions into a small source-stamped record. */
export function normalizeRegionalWeather(payload) {
  const current = payload?.current;
  if (!current || observedNumber(current.temperature_2m) == null) return null;
  const numberOrNull = observedNumber;
  // Open-Meteo reports zone-naive timestamps ("2026-08-17T00:15") that are UTC,
  // but JS parses zoneless date-times as LOCAL — pin them to UTC explicitly.
  const observedAt = openMeteoTimeIso(current.time);
  return {
    observedAt,
    temperatureC: numberOrNull(current.temperature_2m),
    apparentTemperatureC: numberOrNull(current.apparent_temperature),
    precipitationMm: numberOrNull(current.precipitation),
    cloudCoverPct: numberOrNull(current.cloud_cover),
    windKph: numberOrNull(current.wind_speed_10m),
    windDirectionDeg: numberOrNull(current.wind_direction_10m),
    visibilityM: numberOrNull(current.visibility),
    weatherCode: numberOrNull(current.weather_code),
    forecast: normalizeRegionalForecast(payload, observedAt),
  };
}

/**
 * An Open-Meteo timestamp as an ISO string in UTC, or null when it is not a
 * time. Zone-naive values ("2026-12-10T02:00") are UTC by contract and are
 * pinned with a Z so JS does not read them as host-local.
 */
function openMeteoTimeIso(value) {
  if (typeof value !== 'string') return null;
  const pinned = /(?:[zZ]|[+-]\d\d:?\d\d)$/.test(value)
    ? value
    : `${value}Z`;
  return Number.isNaN(Date.parse(pinned))
    ? null
    : new Date(pinned).toISOString();
}

const FORECAST_HOURLY_COUNT = 12;

const FORECAST_DAILY_COUNT = 7;

/**
 * Normalize the Open-Meteo hourly + daily forecast that rides with the
 * current conditions into the cockpit Local Info forecast: the next 12 hours
 * from the observation hour, and a 7-day outlook. Returns null when either
 * series is missing or unusable, so current conditions still display.
 */
export function normalizeRegionalForecast(payload, observedAt) {
  const hourly = payload?.hourly;
  const daily = payload?.daily;
  if (!hourly || !daily) return null;
  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const temperatures = Array.isArray(hourly.temperature_2m)
    ? hourly.temperature_2m
    : [];
  const codes = Array.isArray(hourly.weather_code)
    ? hourly.weather_code
    : [];
  const probabilities = Array.isArray(hourly.precipitation_probability)
    ? hourly.precipitation_probability
    : [];
  // Start at the hour the observation falls in, so the first row is "now".
  let startIndex = 0;
  const observedMs = observedAt ? Date.parse(observedAt) : Number.NaN;
  if (Number.isFinite(observedMs)) {
    const hourStartMs = Math.floor(observedMs / 3_600_000) * 3_600_000;
    const found = times.findIndex((time) => {
      const iso = openMeteoTimeIso(time);
      return iso !== null && Date.parse(iso) >= hourStartMs;
    });
    startIndex = found === -1 ? 0 : found;
  }
  const hourlyForecast = [];
  for (
    let index = startIndex;
    index < times.length && hourlyForecast.length < FORECAST_HOURLY_COUNT;
    index += 1
  ) {
    const time = openMeteoTimeIso(times[index]);
    const temperatureC = observedNumber(temperatures[index]);
    if (time === null || temperatureC == null) continue;
    hourlyForecast.push({
      time,
      temperatureC,
      weatherCode: observedNumber(codes[index]),
      precipitationProbabilityPct: observedNumber(probabilities[index]),
    });
  }
  const dates = Array.isArray(daily.time) ? daily.time : [];
  const dailyCodes = Array.isArray(daily.weather_code)
    ? daily.weather_code
    : [];
  const maxTemperatures = Array.isArray(daily.temperature_2m_max)
    ? daily.temperature_2m_max
    : [];
  const minTemperatures = Array.isArray(daily.temperature_2m_min)
    ? daily.temperature_2m_min
    : [];
  const dailyProbabilities = Array.isArray(daily.precipitation_probability_max)
    ? daily.precipitation_probability_max
    : [];
  const dailyForecast = [];
  for (
    let index = 0;
    index < dates.length && dailyForecast.length < FORECAST_DAILY_COUNT;
    index += 1
  ) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(dates[index] || ''))
      ? String(dates[index])
      : null;
    const temperatureMaxC = observedNumber(maxTemperatures[index]);
    const temperatureMinC = observedNumber(minTemperatures[index]);
    if (date === null || temperatureMaxC == null || temperatureMinC == null)
      continue;
    dailyForecast.push({
      date,
      weatherCode: observedNumber(dailyCodes[index]),
      temperatureMaxC,
      temperatureMinC,
      precipitationProbabilityMaxPct: observedNumber(
        dailyProbabilities[index],
      ),
    });
  }
  if (!hourlyForecast.length || !dailyForecast.length) return null;
  return { hourly: hourlyForecast, daily: dailyForecast };
}

/** Translate the WMO weather code used by Open-Meteo into concise cockpit copy. */
export function weatherCodeLabel(code) {
  const value = observedNumber(code);
  if (value == null) return 'CONDITIONS UNKNOWN';
  if (value === 0) return 'CLEAR';
  if ([1, 2].includes(value)) return 'PARTLY CLOUDY';
  if (value === 3) return 'OVERCAST';
  if ([45, 48].includes(value)) return 'FOG';
  if (value >= 51 && value <= 57) return 'DRIZZLE';
  if (value >= 61 && value <= 67) return 'RAIN';
  if (value >= 71 && value <= 77) return 'SNOW';
  if (value >= 80 && value <= 82) return 'RAIN SHOWERS';
  if (value >= 85 && value <= 86) return 'SNOW SHOWERS';
  if (value >= 95) return 'THUNDERSTORM';
  return 'MIXED CONDITIONS';
}

/** Great-circle distance used to avoid refetching a regional brief every animation frame. */
export function regionalDistanceM(from, to) {
  return greatCircleMeters(
    { lat: from?.latitude, lon: from?.longitude },
    { lat: to?.latitude, lon: to?.longitude },
  );
}
