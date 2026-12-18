import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRegionalArticles,
  normalizeRegionalPlace,
  normalizeRegionalWeather,
  regionalDistanceM,
  weatherCodeLabel,
} from './regionalBrief.js';

test('normalizes a regional place with stable locality fallback', () => {
  assert.deepEqual(normalizeRegionalPlace({ address: {
    town: 'Davis', state: 'California', country: 'United States', country_code: 'us',
  } }), {
    label: 'Davis, California', locality: 'Davis', region: 'California',
    country: 'United States', countryCode: 'US',
  });
  assert.equal(normalizeRegionalPlace({ address: {} }), null);
});

test('normalizes, deduplicates, and rejects unsafe regional-news rows', () => {
  const articles = normalizeRegionalArticles({ articles: [
    { title: 'Regional update', url: 'https://news.example/one', domain: 'news.example', seendate: '20260722T081500Z' },
    { title: 'Regional   update', url: 'https://news.example/two' },
    { title: 'Unsafe', url: 'javascript:alert(1)' },
    { title: 'Second story', url: 'https://other.example/story', seendate: '2026-07-22T07:00:00Z' },
  ] });
  assert.equal(articles.length, 2);
  assert.equal(articles[0].publishedAt, '2026-07-22T08:15:00Z');
  assert.equal(articles[1].domain, 'other.example');
});

test('normalizes weather values and labels WMO conditions', () => {
  const weather = normalizeRegionalWeather({ current: {
    time: '2026-07-22T08:15:00Z', temperature_2m: 21.4, apparent_temperature: 20.8,
    precipitation: 0, cloud_cover: 42, wind_speed_10m: 18.2, wind_direction_10m: 270,
    visibility: 18000, weather_code: 2,
  } });
  assert.equal(weather.temperatureC, 21.4);
  assert.equal(weather.visibilityM, 18000);
  assert.equal(weatherCodeLabel(weather.weatherCode), 'PARTLY CLOUDY');
  assert.equal(normalizeRegionalWeather({ current: {} }), null);
});

test('zone-naive Open-Meteo timestamps are pinned to UTC, zoned ones pass through', () => {
  // Open-Meteo's default payload carries no zone designator; JS would parse it
  // as host-local time, skewing observedAt by the UTC offset.
  const naive = normalizeRegionalWeather({ current: { time: '2026-08-17T00:15', temperature_2m: 20 } });
  assert.equal(naive.observedAt, '2026-08-17T00:15:00.000Z');
  const zoned = normalizeRegionalWeather({ current: { time: '2026-08-17T00:15:00+02:00', temperature_2m: 20 } });
  assert.equal(zoned.observedAt, '2026-08-16T22:15:00.000Z');
  const invalid = normalizeRegionalWeather({ current: { time: 'not-a-time', temperature_2m: 20 } });
  assert.equal(invalid.observedAt, null);
});

test('normalizes the Open-Meteo forecast: 12 hours from the observation hour, 7 days', () => {
  const hours = Array.from(
    { length: 24 },
    (_, index) => `2026-07-22T${String(index).padStart(2, '0')}:00`,
  );
  const days = Array.from(
    { length: 10 },
    (_, index) => `2026-07-${String(22 + index).padStart(2, '0')}`,
  );
  const weather = normalizeRegionalWeather({
    current: {
      time: '2026-07-22T08:15:00Z', temperature_2m: 21.4, weather_code: 2,
    },
    hourly: {
      time: hours,
      temperature_2m: hours.map((_, index) => 18 + index * 0.5),
      weather_code: hours.map(() => 2),
      precipitation_probability: hours.map((_, index) => index * 3),
    },
    daily: {
      time: days,
      weather_code: days.map(() => 3),
      temperature_2m_max: days.map((_, index) => 24 - index),
      temperature_2m_min: days.map((_, index) => 14 - index),
      precipitation_probability_max: days.map(() => 40),
    },
  });
  assert.equal(weather.temperatureC, 21.4);
  // Sliced to the next 12 hours starting at the observation hour, and the
  // zone-naive hourly stamps are pinned to UTC like observedAt.
  assert.equal(weather.forecast.hourly.length, 12);
  assert.equal(weather.forecast.hourly[0].time, '2026-07-22T08:00:00.000Z');
  assert.equal(weather.forecast.hourly[11].time, '2026-07-22T19:00:00.000Z');
  assert.equal(weather.forecast.hourly[0].temperatureC, 22);
  assert.equal(weather.forecast.hourly[0].weatherCode, 2);
  assert.equal(weather.forecast.hourly[0].precipitationProbabilityPct, 24);
  // Sliced to the first 7 days.
  assert.equal(weather.forecast.daily.length, 7);
  assert.equal(weather.forecast.daily[0].date, '2026-07-22');
  assert.equal(weather.forecast.daily[6].date, '2026-07-28');
  assert.equal(weather.forecast.daily[0].temperatureMaxC, 24);
  assert.equal(weather.forecast.daily[0].temperatureMinC, 14);
  assert.equal(weather.forecast.daily[0].precipitationProbabilityMaxPct, 40);
});

test('a missing or unusable forecast series leaves current conditions intact', () => {
  const base = {
    current: {
      time: '2026-07-22T08:15:00Z', temperature_2m: 21.4, weather_code: 2,
    },
  };
  assert.equal(normalizeRegionalWeather(base).forecast, null);
  assert.equal(
    normalizeRegionalWeather({
      ...base,
      hourly: { time: [] },
      daily: { time: [] },
    }).forecast,
    null,
  );
  // Daily highs missing: the daily series is unusable, so no forecast, but
  // the current temperature still normalizes.
  const noMax = normalizeRegionalWeather({
    ...base,
    hourly: {
      time: ['2026-07-22T08:00'], temperature_2m: [21],
      weather_code: [2], precipitation_probability: [10],
    },
    daily: {
      time: ['2026-07-22'], weather_code: [3],
      temperature_2m_min: [14], precipitation_probability_max: [40],
    },
  });
  assert.equal(noMax.forecast, null);
  assert.equal(noMax.temperatureC, 21.4);
});

test('regional distance handles nearby movement and missing positions', () => {
  const distance = regionalDistanceM(
    { latitude: 38.5, longitude: -121.7 },
    { latitude: 38.6, longitude: -121.7 },
  );
  assert.ok(distance > 11000 && distance < 11200);
  assert.equal(regionalDistanceM(null, null), Infinity);
});
