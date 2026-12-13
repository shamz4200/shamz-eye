// Public webcams — Shamz Eye layer provider (The Follower, tool 5).
// Serves the curated list of public EarthCam cameras from
// ~/workspace/shamz-eye/osint/webcams.json. Every URL in that file
// was verified returning HTTP 200 on 2026-12-05. These are cameras
// anyone can watch on their public pages — no face matching, no
// private or unsecured cameras (Insecam-style sources are never used).
//
// Windy regions (added 2026-12-06, CCTV rolling programme step 1;
// extended worldwide 2026-12-06 — $shamz: "camera access for the
// entire world"):
// GET /api/osint/webcams/windy?region=london|reading|birmingham|...
// proxies the Windy Webcams API v3 server-side. The key lives in the
// server env (WINDY_API_KEY) and never leaves the server: it is sent
// only as the x-windy-api-key header to api.windy.com, never in a
// response, error, or log. Free-tier image URLs are tokenised and
// expire after 10 minutes, so the provider never caches a Windy
// response — every request re-calls the API and returns fresh URLs
// with a fetchedAt stamp. Attribution "Webcams provided by windy.com"
// is required by Windy's terms and is rendered by the panel, not the
// provider.
//
// Paging (added 2026-12-06, load-more): `offset` (default 0) pages
// through a region 50 at a time — `limit=50&offset=N` to Windy.
// offset must be a non-negative integer no greater than
// WINDY_MAX_OFFSET; anything else is 400 `invalid_offset`. The
// response carries `nextOffset` (null when there is no further page),
// so the client never has to guess the page size. The region total
// bounds what can actually be shown: offset >= total returns an
// empty page with nextOffset null.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIST_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/webcams.json',
);

// Server-side region table — the only regions the endpoint serves.
// Lat/lon/radius are constants here, never client-controlled, so the
// endpoint cannot be turned into an open proxy (no SSRF).
//
// Reading is back at 50 km (2026-12-06): the 10 km radius made the
// region empty (0 cameras — verified live; the nearest Windy camera
// is 15.1 km out at White Waltham) and $shamz's order is comprehensive,
// not narrower. At 50 km the circle covers Reading and its real
// neighbours (White Waltham, Maidenhead, Basingstoke) and reaches
// west London at the far edge — every row is labelled with its city
// so the user can see where each camera is. The full 79-camera list
// is in ~/workspace/shamz-eye/reading-cameras-all.md.
// Every region is radius 50 km: the same honest circle everywhere.
export const WINDY_REGIONS = Object.freeze({
  london: Object.freeze({ lat: 51.5074, lon: -0.1278, radius: 50 }),
  reading: Object.freeze({ lat: 51.4543, lon: -0.9781, radius: 50 }),
  birmingham: Object.freeze({ lat: 52.4862, lon: -1.8904, radius: 50 }),
  manchester: Object.freeze({ lat: 53.4808, lon: -2.2426, radius: 50 }),
  // UK expansion (2026-12-11, CCTV rolling programme): the next
  // 16 UK cities, same fixed 50 km circle on the city centre.
  leeds: Object.freeze({ lat: 53.8008, lon: -1.5491, radius: 50 }),
  liverpool: Object.freeze({ lat: 53.4084, lon: -2.9916, radius: 50 }),
  sheffield: Object.freeze({ lat: 53.3811, lon: -1.4701, radius: 50 }),
  newcastle: Object.freeze({ lat: 54.9783, lon: -1.6178, radius: 50 }),
  nottingham: Object.freeze({ lat: 52.9548, lon: -1.1581, radius: 50 }),
  leicester: Object.freeze({ lat: 52.6348, lon: -1.1291, radius: 50 }),
  bristol: Object.freeze({ lat: 51.4545, lon: -2.5879, radius: 50 }),
  cardiff: Object.freeze({ lat: 51.4816, lon: -3.1791, radius: 50 }),
  edinburgh: Object.freeze({ lat: 55.9533, lon: -3.1883, radius: 50 }),
  glasgow: Object.freeze({ lat: 55.8642, lon: -4.2518, radius: 50 }),
  aberdeen: Object.freeze({ lat: 57.1497, lon: -2.0943, radius: 50 }),
  belfast: Object.freeze({ lat: 54.5973, lon: -5.9301, radius: 50 }),
  southampton: Object.freeze({ lat: 50.904, lon: -1.4044, radius: 50 }),
  brighton: Object.freeze({ lat: 50.8225, lon: -0.1372, radius: 50 }),
  oxford: Object.freeze({ lat: 51.752, lon: -1.2577, radius: 50 }),
  cambridge: Object.freeze({ lat: 52.2053, lon: 0.1218, radius: 50 }),
  // UK completion (2026-12-11, CCTV rolling programme): the
  // remaining 9 UK cities, same fixed 50 km circle.
  york: Object.freeze({ lat: 53.959, lon: -1.0815, radius: 50 }),
  exeter: Object.freeze({ lat: 50.7184, lon: -3.5339, radius: 50 }),
  plymouth: Object.freeze({ lat: 50.3755, lon: -4.1427, radius: 50 }),
  swansea: Object.freeze({ lat: 51.6214, lon: -3.9436, radius: 50 }),
  norwich: Object.freeze({ lat: 52.6309, lon: 1.2974, radius: 50 }),
  coventry: Object.freeze({ lat: 52.4068, lon: -1.5197, radius: 50 }),
  inverness: Object.freeze({ lat: 57.4778, lon: -4.2247, radius: 50 }),
  dundee: Object.freeze({ lat: 56.462, lon: -2.9707, radius: 50 }),
  derry: Object.freeze({ lat: 54.9966, lon: -7.3086, radius: 50 }),
  paris: Object.freeze({ lat: 48.8566, lon: 2.3522, radius: 50 }),
  berlin: Object.freeze({ lat: 52.52, lon: 13.405, radius: 50 }),
  amsterdam: Object.freeze({ lat: 52.3676, lon: 4.9041, radius: 50 }),
  newyork: Object.freeze({ lat: 40.7128, lon: -74.006, radius: 50 }),
  losangeles: Object.freeze({ lat: 34.0522, lon: -118.2437, radius: 50 }),
  toronto: Object.freeze({ lat: 43.6532, lon: -79.3832, radius: 50 }),
  tokyo: Object.freeze({ lat: 35.6762, lon: 139.6503, radius: 50 }),
  sydney: Object.freeze({ lat: -33.8688, lon: 151.2093, radius: 50 }),
  singapore: Object.freeze({ lat: 1.3521, lon: 103.8198, radius: 50 }),
  dubai: Object.freeze({ lat: 25.2048, lon: 55.2708, radius: 50 }),
  // Worldwide expansion (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  madrid: Object.freeze({ lat: 40.4168, lon: -3.7038, radius: 50 }),
  rome: Object.freeze({ lat: 41.9028, lon: 12.4964, radius: 50 }),
  dublin: Object.freeze({ lat: 53.3498, lon: -6.2603, radius: 50 }),
  vienna: Object.freeze({ lat: 48.2082, lon: 16.3738, radius: 50 }),
  prague: Object.freeze({ lat: 50.0755, lon: 14.4378, radius: 50 }),
  warsaw: Object.freeze({ lat: 52.2297, lon: 21.0122, radius: 50 }),
  chicago: Object.freeze({ lat: 41.8781, lon: -87.6298, radius: 50 }),
  miami: Object.freeze({ lat: 25.7617, lon: -80.1918, radius: 50 }),
  mexicocity: Object.freeze({ lat: 19.4326, lon: -99.1332, radius: 50 }),
  saopaulo: Object.freeze({ lat: -23.5505, lon: -46.6333, radius: 50 }),
  seoul: Object.freeze({ lat: 37.5665, lon: 126.978, radius: 50 }),
  hongkong: Object.freeze({ lat: 22.3193, lon: 114.1694, radius: 50 }),
  bangkok: Object.freeze({ lat: 13.7563, lon: 100.5018, radius: 50 }),
  melbourne: Object.freeze({ lat: -37.8136, lon: 144.9631, radius: 50 }),
  cairo: Object.freeze({ lat: 30.0444, lon: 31.2357, radius: 50 }),
  capetown: Object.freeze({ lat: -33.9249, lon: 18.4241, radius: 50 }),
  // Worldwide batch 3 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  lisbon: Object.freeze({ lat: 38.7223, lon: -9.1393, radius: 50 }),
  stockholm: Object.freeze({ lat: 59.3293, lon: 18.0686, radius: 50 }),
  copenhagen: Object.freeze({ lat: 55.6761, lon: 12.5683, radius: 50 }),
  athens: Object.freeze({ lat: 37.9838, lon: 23.7275, radius: 50 }),
  sanfrancisco: Object.freeze({ lat: 37.7749, lon: -122.4194, radius: 50 }),
  vancouver: Object.freeze({ lat: 49.2827, lon: -123.1207, radius: 50 }),
  buenosaires: Object.freeze({ lat: -34.6037, lon: -58.3816, radius: 50 }),
  lima: Object.freeze({ lat: -12.0464, lon: -77.0428, radius: 50 }),
  osaka: Object.freeze({ lat: 34.6937, lon: 135.5023, radius: 50 }),
  mumbai: Object.freeze({ lat: 19.076, lon: 72.8777, radius: 50 }),
  delhi: Object.freeze({ lat: 28.7041, lon: 77.1025, radius: 50 }),
  auckland: Object.freeze({ lat: -36.8485, lon: 174.7633, radius: 50 }),
  istanbul: Object.freeze({ lat: 41.0082, lon: 28.9784, radius: 50 }),
  johannesburg: Object.freeze({ lat: -26.2041, lon: 28.0473, radius: 50 }),
  nairobi: Object.freeze({ lat: -1.2921, lon: 36.8219, radius: 50 }),
  riyadh: Object.freeze({ lat: 24.7136, lon: 46.6753, radius: 50 }),
  // Worldwide batch 4 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  brussels: Object.freeze({ lat: 50.8503, lon: 4.3517, radius: 50 }),
  zurich: Object.freeze({ lat: 47.3769, lon: 8.5417, radius: 50 }),
  oslo: Object.freeze({ lat: 59.9139, lon: 10.7522, radius: 50 }),
  helsinki: Object.freeze({ lat: 60.1699, lon: 24.9384, radius: 50 }),
  montreal: Object.freeze({ lat: 45.5019, lon: -73.5674, radius: 50 }),
  bogota: Object.freeze({ lat: 4.711, lon: -74.0721, radius: 50 }),
  santiago: Object.freeze({ lat: -33.4489, lon: -70.6693, radius: 50 }),
  atlanta: Object.freeze({ lat: 33.749, lon: -84.388, radius: 50 }),
  perth: Object.freeze({ lat: -31.9505, lon: 115.8605, radius: 50 }),
  brisbane: Object.freeze({ lat: -27.4698, lon: 153.0251, radius: 50 }),
  kualalumpur: Object.freeze({ lat: 3.139, lon: 101.6869, radius: 50 }),
  jakarta: Object.freeze({ lat: -6.2088, lon: 106.8456, radius: 50 }),
  doha: Object.freeze({ lat: 25.2854, lon: 51.531, radius: 50 }),
  kuwaitcity: Object.freeze({ lat: 29.3759, lon: 47.9774, radius: 50 }),
  accra: Object.freeze({ lat: 5.6037, lon: -0.187, radius: 50 }),
  casablanca: Object.freeze({ lat: 33.5731, lon: -7.5898, radius: 50 }),
  // Worldwide batch 5 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  barcelona: Object.freeze({ lat: 41.3874, lon: 2.1686, radius: 50 }),
  munich: Object.freeze({ lat: 48.1351, lon: 11.582, radius: 50 }),
  milan: Object.freeze({ lat: 45.4642, lon: 9.19, radius: 50 }),
  hamburg: Object.freeze({ lat: 53.5511, lon: 9.9937, radius: 50 }),
  houston: Object.freeze({ lat: 29.7604, lon: -95.3698, radius: 50 }),
  seattle: Object.freeze({ lat: 47.6062, lon: -122.3321, radius: 50 }),
  boston: Object.freeze({ lat: 42.3601, lon: -71.0589, radius: 50 }),
  denver: Object.freeze({ lat: 39.7392, lon: -104.9903, radius: 50 }),
  adelaide: Object.freeze({ lat: -34.9285, lon: 138.6007, radius: 50 }),
  hanoi: Object.freeze({ lat: 21.0278, lon: 105.8342, radius: 50 }),
  manila: Object.freeze({ lat: 14.5995, lon: 120.9842, radius: 50 }),
  taipei: Object.freeze({ lat: 25.033, lon: 121.5654, radius: 50 }),
  algiers: Object.freeze({ lat: 36.7538, lon: 3.0588, radius: 50 }),
  tunis: Object.freeze({ lat: 36.8065, lon: 10.1815, radius: 50 }),
  dakar: Object.freeze({ lat: 14.7167, lon: -17.4677, radius: 50 }),
  luanda: Object.freeze({ lat: -8.8383, lon: 13.2344, radius: 50 }),
  // Worldwide batch 6 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  budapest: Object.freeze({ lat: 47.4979, lon: 19.0402, radius: 50 }),
  bucharest: Object.freeze({ lat: 44.4268, lon: 26.1025, radius: 50 }),
  sofia: Object.freeze({ lat: 42.6977, lon: 23.3219, radius: 50 }),
  reykjavik: Object.freeze({ lat: 64.1466, lon: -21.9426, radius: 50 }),
  dallas: Object.freeze({ lat: 32.7767, lon: -96.797, radius: 50 }),
  phoenix: Object.freeze({ lat: 33.4484, lon: -112.074, radius: 50 }),
  lasvegas: Object.freeze({ lat: 36.1699, lon: -115.1398, radius: 50 }),
  riodejaneiro: Object.freeze({ lat: -22.9068, lon: -43.1729, radius: 50 }),
  beijing: Object.freeze({ lat: 39.9042, lon: 116.4074, radius: 50 }),
  shanghai: Object.freeze({ lat: 31.2304, lon: 121.4737, radius: 50 }),
  bangalore: Object.freeze({ lat: 12.9716, lon: 77.5946, radius: 50 }),
  karachi: Object.freeze({ lat: 24.8608, lon: 67.0011, radius: 50 }),
  lagos: Object.freeze({ lat: 6.5244, lon: 3.3792, radius: 50 }),
  addisababa: Object.freeze({ lat: 8.9806, lon: 38.7578, radius: 50 }),
  muscat: Object.freeze({ lat: 23.588, lon: 58.3829, radius: 50 }),
  beirut: Object.freeze({ lat: 33.8938, lon: 35.5016, radius: 50 }),
  // Worldwide batch 7 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  zagreb: Object.freeze({ lat: 45.815, lon: 15.9819, radius: 50 }),
  belgrade: Object.freeze({ lat: 44.8176, lon: 20.4633, radius: 50 }),
  bratislava: Object.freeze({ lat: 48.1486, lon: 17.1077, radius: 50 }),
  riga: Object.freeze({ lat: 56.9496, lon: 24.1052, radius: 50 }),
  washington: Object.freeze({ lat: 38.9072, lon: -77.0369, radius: 50 }),
  sandiego: Object.freeze({ lat: 32.7157, lon: -117.1611, radius: 50 }),
  calgary: Object.freeze({ lat: 51.0447, lon: -114.0719, radius: 50 }),
  panamacity: Object.freeze({ lat: 8.9824, lon: -79.5199, radius: 50 }),
  chennai: Object.freeze({ lat: 13.0827, lon: 80.2707, radius: 50 }),
  hyderabad: Object.freeze({ lat: 17.385, lon: 78.4867, radius: 50 }),
  guangzhou: Object.freeze({ lat: 23.1291, lon: 113.2644, radius: 50 }),
  christchurch: Object.freeze({ lat: -43.5321, lon: 172.6362, radius: 50 }),
  amman: Object.freeze({ lat: 31.9454, lon: 35.9284, radius: 50 }),
  ankara: Object.freeze({ lat: 39.9334, lon: 32.8597, radius: 50 }),
  daressalaam: Object.freeze({ lat: -6.7924, lon: 39.2083, radius: 50 }),
  maputo: Object.freeze({ lat: -25.9692, lon: 32.5732, radius: 50 }),
  // Worldwide batch 8 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  vilnius: Object.freeze({ lat: 54.6872, lon: 25.2797, radius: 50 }),
  ljubljana: Object.freeze({ lat: 46.0569, lon: 14.5058, radius: 50 }),
  naples: Object.freeze({ lat: 40.8518, lon: 14.2681, radius: 50 }),
  porto: Object.freeze({ lat: 41.1579, lon: -8.6291, radius: 50 }),
  ottawa: Object.freeze({ lat: 45.4215, lon: -75.6972, radius: 50 }),
  nashville: Object.freeze({ lat: 36.1627, lon: -86.7816, radius: 50 }),
  guadalajara: Object.freeze({ lat: 20.6597, lon: -103.3496, radius: 50 }),
  montevideo: Object.freeze({ lat: -34.9011, lon: -56.1645, radius: 50 }),
  shenzhen: Object.freeze({ lat: 22.5431, lon: 114.0579, radius: 50 }),
  kolkata: Object.freeze({ lat: 22.5726, lon: 88.3639, radius: 50 }),
  nagoya: Object.freeze({ lat: 35.1815, lon: 136.9066, radius: 50 }),
  wellington: Object.freeze({ lat: -41.2866, lon: 174.7756, radius: 50 }),
  jeddah: Object.freeze({ lat: 21.4858, lon: 39.1925, radius: 50 }),
  kampala: Object.freeze({ lat: 0.3476, lon: 32.5825, radius: 50 }),
  lusaka: Object.freeze({ lat: -15.3875, lon: 28.3228, radius: 50 }),
  harare: Object.freeze({ lat: -17.8252, lon: 31.0335, radius: 50 }),
  // Worldwide batch 9 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  sarajevo: Object.freeze({ lat: 43.8563, lon: 18.4131, radius: 50 }),
  skopje: Object.freeze({ lat: 41.9981, lon: 21.4254, radius: 50 }),
  tirana: Object.freeze({ lat: 41.3275, lon: 19.8187, radius: 50 }),
  valletta: Object.freeze({ lat: 35.8989, lon: 14.5146, radius: 50 }),
  portland: Object.freeze({ lat: 45.5152, lon: -122.6784, radius: 50 }),
  edmonton: Object.freeze({ lat: 53.5461, lon: -113.4938, radius: 50 }),
  havana: Object.freeze({ lat: 23.1136, lon: -82.3666, radius: 50 }),
  quito: Object.freeze({ lat: -0.1807, lon: -78.4678, radius: 50 }),
  ahmedabad: Object.freeze({ lat: 23.0225, lon: 72.5714, radius: 50 }),
  pune: Object.freeze({ lat: 18.5204, lon: 73.8567, radius: 50 }),
  canberra: Object.freeze({ lat: -35.2809, lon: 149.13, radius: 50 }),
  kathmandu: Object.freeze({ lat: 27.7103, lon: 85.3222, radius: 50 }),
  manama: Object.freeze({ lat: 26.2285, lon: 50.586, radius: 50 }),
  abidjan: Object.freeze({ lat: 5.3599, lon: -4.0083, radius: 50 }),
  kigali: Object.freeze({ lat: -1.9403, lon: 29.8739, radius: 50 }),
  windhoek: Object.freeze({ lat: -22.5609, lon: 17.0658, radius: 50 }),
  // Worldwide batch 10 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  podgorica: Object.freeze({ lat: 42.4304, lon: 19.2594, radius: 50 }),
  chisinau: Object.freeze({ lat: 47.0105, lon: 28.8638, radius: 50 }),
  krakow: Object.freeze({ lat: 50.0647, lon: 19.945, radius: 50 }),
  valencia: Object.freeze({ lat: 39.4699, lon: -0.3763, radius: 50 }),
  minneapolis: Object.freeze({ lat: 44.9778, lon: -93.265, radius: 50 }),
  detroit: Object.freeze({ lat: 42.3314, lon: -83.0458, radius: 50 }),
  winnipeg: Object.freeze({ lat: 49.8951, lon: -97.1384, radius: 50 }),
  medellin: Object.freeze({ lat: 6.2442, lon: -75.5812, radius: 50 }),
  colombo: Object.freeze({ lat: 6.9271, lon: 79.8612, radius: 50 }),
  dhaka: Object.freeze({ lat: 23.8103, lon: 90.4125, radius: 50 }),
  kyoto: Object.freeze({ lat: 35.0116, lon: 135.7681, radius: 50 }),
  busan: Object.freeze({ lat: 35.1796, lon: 129.0756, radius: 50 }),
  marrakech: Object.freeze({ lat: 31.6295, lon: -7.9811, radius: 50 }),
  alexandria: Object.freeze({ lat: 31.2001, lon: 29.9187, radius: 50 }),
  kinshasa: Object.freeze({ lat: -4.4419, lon: 15.2663, radius: 50 }),
  telaviv: Object.freeze({ lat: 32.0853, lon: 34.7818, radius: 50 }),
  // Worldwide batch 11 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  seville: Object.freeze({ lat: 37.3891, lon: -5.9845, radius: 50 }),
  lyon: Object.freeze({ lat: 45.764, lon: 4.8357, radius: 50 }),
  turin: Object.freeze({ lat: 45.0703, lon: 7.6869, radius: 50 }),
  gdansk: Object.freeze({ lat: 54.352, lon: 18.6466, radius: 50 }),
  charlotte: Object.freeze({ lat: 35.2271, lon: -80.8431, radius: 50 }),
  kansascity: Object.freeze({ lat: 39.0997, lon: -94.5786, radius: 50 }),
  sanjose: Object.freeze({ lat: 9.9281, lon: -84.0907, radius: 50 }),
  asuncion: Object.freeze({ lat: -25.2637, lon: -57.5759, radius: 50 }),
  fukuoka: Object.freeze({ lat: 33.5902, lon: 130.4017, radius: 50 }),
  surabaya: Object.freeze({ lat: -7.2575, lon: 112.7521, radius: 50 }),
  yangon: Object.freeze({ lat: 16.8409, lon: 96.1735, radius: 50 }),
  lahore: Object.freeze({ lat: 31.5497, lon: 74.3436, radius: 50 }),
  durban: Object.freeze({ lat: -29.8587, lon: 31.0218, radius: 50 }),
  mombasa: Object.freeze({ lat: -4.0435, lon: 39.6682, radius: 50 }),
  khartoum: Object.freeze({ lat: 15.5007, lon: 32.5599, radius: 50 }),
  basra: Object.freeze({ lat: 30.5085, lon: 47.7804, radius: 50 }),
  // Worldwide batch 12 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  bologna: Object.freeze({ lat: 44.4949, lon: 11.3426, radius: 50 }),
  marseille: Object.freeze({ lat: 43.2965, lon: 5.3698, radius: 50 }),
  cologne: Object.freeze({ lat: 50.9375, lon: 6.9603, radius: 50 }),
  wroclaw: Object.freeze({ lat: 51.1079, lon: 17.0385, radius: 50 }),
  baltimore: Object.freeze({ lat: 39.2904, lon: -76.6122, radius: 50 }),
  stlouis: Object.freeze({ lat: 38.627, lon: -90.1994, radius: 50 }),
  santodomingo: Object.freeze({ lat: 18.4861, lon: -69.9312, radius: 50 }),
  lapaz: Object.freeze({ lat: -16.4897, lon: -68.1193, radius: 50 }),
  sapporo: Object.freeze({ lat: 43.0618, lon: 141.3545, radius: 50 }),
  bandung: Object.freeze({ lat: -6.9175, lon: 107.6191, radius: 50 }),
  cebu: Object.freeze({ lat: 10.3157, lon: 123.8854, radius: 50 }),
  islamabad: Object.freeze({ lat: 33.7294, lon: 73.0931, radius: 50 }),
  pretoria: Object.freeze({ lat: -25.7479, lon: 28.2293, radius: 50 }),
  tripoli: Object.freeze({ lat: 32.8966, lon: 13.1938, radius: 50 }),
  abudhabi: Object.freeze({ lat: 24.4539, lon: 54.3773, radius: 50 }),
  antananarivo: Object.freeze({ lat: -18.8792, lon: 47.5079, radius: 50 }),
  // Worldwide batch 13 (2026-12-11, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  florence: Object.freeze({ lat: 43.7696, lon: 11.2558, radius: 50 }),
  nice: Object.freeze({ lat: 43.695, lon: 7.2712, radius: 50 }),
  stuttgart: Object.freeze({ lat: 48.7758, lon: 9.1829, radius: 50 }),
  genoa: Object.freeze({ lat: 44.4056, lon: 8.9463, radius: 50 }),
  sacramento: Object.freeze({ lat: 38.5816, lon: -121.4944, radius: 50 }),
  guatemalacity: Object.freeze({ lat: 14.6349, lon: -90.5069, radius: 50 }),
  sansalvador: Object.freeze({ lat: 13.6929, lon: -89.2182, radius: 50 }),
  caracas: Object.freeze({ lat: 10.4806, lon: -66.9036, radius: 50 }),
  hochiminhcity: Object.freeze({ lat: 10.8231, lon: 106.6297, radius: 50 }),
  chiangmai: Object.freeze({ lat: 18.7883, lon: 98.9853, radius: 50 }),
  jaipur: Object.freeze({ lat: 26.9124, lon: 75.7873, radius: 50 }),
  goldcoast: Object.freeze({ lat: -28.0167, lon: 153.4, radius: 50 }),
  gaborone: Object.freeze({ lat: -24.6282, lon: 25.9231, radius: 50 }),
  lilongwe: Object.freeze({ lat: -13.9626, lon: 33.7741, radius: 50 }),
  sharjah: Object.freeze({ lat: 25.3463, lon: 55.4209, radius: 50 }),
  rabat: Object.freeze({ lat: 34.0209, lon: -6.8416, radius: 50 }),
  // Worldwide batch 14 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  bordeaux: Object.freeze({ lat: 44.8378, lon: -0.5792, radius: 50 }),
  dortmund: Object.freeze({ lat: 51.5136, lon: 7.4653, radius: 50 }),
  leipzig: Object.freeze({ lat: 51.3397, lon: 12.3731, radius: 50 }),
  nantes: Object.freeze({ lat: 47.2184, lon: -1.5536, radius: 50 }),
  elpaso: Object.freeze({ lat: 31.7619, lon: -106.485, radius: 50 }),
  tucson: Object.freeze({ lat: 32.2217, lon: -110.9265, radius: 50 }),
  albuquerque: Object.freeze({ lat: 35.0844, lon: -106.6504, radius: 50 }),
  tulsa: Object.freeze({ lat: 36.154, lon: -95.9928, radius: 50 }),
  danang: Object.freeze({ lat: 16.0544, lon: 108.2022, radius: 50 }),
  yogyakarta: Object.freeze({ lat: -7.7956, lon: 110.3695, radius: 50 }),
  lucknow: Object.freeze({ lat: 26.8467, lon: 80.9462, radius: 50 }),
  davao: Object.freeze({ lat: 7.1907, lon: 125.4553, radius: 50 }),
  fez: Object.freeze({ lat: 34.0181, lon: -5.0078, radius: 50 }),
  blantyre: Object.freeze({ lat: -15.7861, lon: 35.0058, radius: 50 }),
  bulawayo: Object.freeze({ lat: -20.1325, lon: 28.6265, radius: 50 }),
  kisumu: Object.freeze({ lat: -0.0917, lon: 34.768, radius: 50 }),
  // Worldwide batch 15 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  toulouse: Object.freeze({ lat: 43.6047, lon: 1.4442, radius: 50 }),
  thessaloniki: Object.freeze({ lat: 40.6401, lon: 22.9444, radius: 50 }),
  gothenburg: Object.freeze({ lat: 57.7089, lon: 11.9746, radius: 50 }),
  palermo: Object.freeze({ lat: 38.1157, lon: 13.3615, radius: 50 }),
  orlando: Object.freeze({ lat: 28.5383, lon: -81.3792, radius: 50 }),
  pittsburgh: Object.freeze({ lat: 40.4406, lon: -79.9959, radius: 50 }),
  cincinnati: Object.freeze({ lat: 39.1031, lon: -84.512, radius: 50 }),
  fresno: Object.freeze({ lat: 36.7378, lon: -119.7871, radius: 50 }),
  hobart: Object.freeze({ lat: -42.8821, lon: 147.3272, radius: 50 }),
  darwin: Object.freeze({ lat: -12.4634, lon: 130.8456, radius: 50 }),
  chengdu: Object.freeze({ lat: 30.5728, lon: 104.0668, radius: 50 }),
  nagpur: Object.freeze({ lat: 21.1458, lon: 79.0882, radius: 50 }),
  bamako: Object.freeze({ lat: 12.6392, lon: -8.0029, radius: 50 }),
  ouagadougou: Object.freeze({ lat: 12.3714, lon: -1.5197, radius: 50 }),
  mogadishu: Object.freeze({ lat: 2.0469, lon: 45.3182, radius: 50 }),
  djibouti: Object.freeze({ lat: 11.5721, lon: 43.1456, radius: 50 }),
  // Worldwide batch 16 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  bergen: Object.freeze({ lat: 60.393, lon: 5.3232, radius: 50 }),
  dresden: Object.freeze({ lat: 51.0504, lon: 13.7373, radius: 50 }),
  zaragoza: Object.freeze({ lat: 41.6488, lon: -0.8891, radius: 50 }),
  bilbao: Object.freeze({ lat: 43.263, lon: -2.935, radius: 50 }),
  columbus: Object.freeze({ lat: 39.9612, lon: -82.9988, radius: 50 }),
  memphis: Object.freeze({ lat: 35.1495, lon: -90.049, radius: 50 }),
  milwaukee: Object.freeze({ lat: 43.0389, lon: -87.9065, radius: 50 }),
  monterrey: Object.freeze({ lat: 25.6866, lon: -100.3161, radius: 50 }),
  wuhan: Object.freeze({ lat: 30.5928, lon: 114.3055, radius: 50 }),
  nanjing: Object.freeze({ lat: 32.0603, lon: 118.7969, radius: 50 }),
  tianjin: Object.freeze({ lat: 39.3434, lon: 117.3616, radius: 50 }),
  hangzhou: Object.freeze({ lat: 30.2741, lon: 120.1551, radius: 50 }),
  oran: Object.freeze({ lat: 35.6969, lon: -0.6331, radius: 50 }),
  abuja: Object.freeze({ lat: 9.0765, lon: 7.3986, radius: 50 }),
  kano: Object.freeze({ lat: 12.0022, lon: 8.592, radius: 50 }),
  kumasi: Object.freeze({ lat: 6.6885, lon: -1.6244, radius: 50 }),
  // Worldwide batch 17 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  salzburg: Object.freeze({ lat: 47.8095, lon: 13.055, radius: 50 }),
  innsbruck: Object.freeze({ lat: 47.2692, lon: 11.4041, radius: 50 }),
  graz: Object.freeze({ lat: 47.0707, lon: 15.4395, radius: 50 }),
  alicante: Object.freeze({ lat: 38.3452, lon: -0.4815, radius: 50 }),
  louisville: Object.freeze({ lat: 38.2527, lon: -85.7585, radius: 50 }),
  richmond: Object.freeze({ lat: 37.5407, lon: -77.436, radius: 50 }),
  oklahomacity: Object.freeze({ lat: 35.4676, lon: -97.5164, radius: 50 }),
  saltlakecity: Object.freeze({ lat: 40.7608, lon: -111.891, radius: 50 }),
  xian: Object.freeze({ lat: 34.3416, lon: 108.9398, radius: 50 }),
  suzhou: Object.freeze({ lat: 31.2989, lon: 120.5853, radius: 50 }),
  changsha: Object.freeze({ lat: 28.2282, lon: 112.9388, radius: 50 }),
  zhengzhou: Object.freeze({ lat: 34.7472, lon: 113.6254, radius: 50 }),
  douala: Object.freeze({ lat: 4.0511, lon: 9.7679, radius: 50 }),
  yaounde: Object.freeze({ lat: 3.848, lon: 11.5021, radius: 50 }),
  baghdad: Object.freeze({ lat: 33.3152, lon: 44.3661, radius: 50 }),
  kabul: Object.freeze({ lat: 34.5553, lon: 69.2075, radius: 50 }),
  // Worldwide batch 18 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  malaga: Object.freeze({ lat: 36.7213, lon: -4.4214, radius: 50 }),
  verona: Object.freeze({ lat: 45.4384, lon: 10.9916, radius: 50 }),
  hanover: Object.freeze({ lat: 52.3759, lon: 9.732, radius: 50 }),
  malmo: Object.freeze({ lat: 55.605, lon: 13.0038, radius: 50 }),
  omaha: Object.freeze({ lat: 41.2565, lon: -95.9345, radius: 50 }),
  wichita: Object.freeze({ lat: 37.6872, lon: -97.3301, radius: 50 }),
  curitiba: Object.freeze({ lat: -25.4284, lon: -49.2733, radius: 50 }),
  recife: Object.freeze({ lat: -8.0476, lon: -34.877, radius: 50 }),
  chongqing: Object.freeze({ lat: 29.563, lon: 106.5516, radius: 50 }),
  kunming: Object.freeze({ lat: 24.8801, lon: 102.8329, radius: 50 }),
  surat: Object.freeze({ lat: 21.1702, lon: 72.8311, radius: 50 }),
  indore: Object.freeze({ lat: 22.7196, lon: 75.8577, radius: 50 }),
  tehran: Object.freeze({ lat: 35.6892, lon: 51.389, radius: 50 }),
  baku: Object.freeze({ lat: 40.4093, lon: 49.8671, radius: 50 }),
  tashkent: Object.freeze({ lat: 41.2995, lon: 69.2401, radius: 50 }),
  niamey: Object.freeze({ lat: 13.5126, lon: 2.1128, radius: 50 }),
  // Worldwide batch 19 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  granada: Object.freeze({ lat: 37.1773, lon: -3.5986, radius: 50 }),
  trieste: Object.freeze({ lat: 45.6495, lon: 13.7768, radius: 50 }),
  essen: Object.freeze({ lat: 51.4556, lon: 7.0116, radius: 50 }),
  aarhus: Object.freeze({ lat: 56.1629, lon: 10.2039, radius: 50 }),
  raleigh: Object.freeze({ lat: 35.7796, lon: -78.6382, radius: 50 }),
  cleveland: Object.freeze({ lat: 41.4993, lon: -81.6944, radius: 50 }),
  fortaleza: Object.freeze({ lat: -3.7319, lon: -38.5267, radius: 50 }),
  salvador: Object.freeze({ lat: -12.9777, lon: -38.5016, radius: 50 }),
  bhopal: Object.freeze({ lat: 23.2599, lon: 77.4126, radius: 50 }),
  patna: Object.freeze({ lat: 25.5941, lon: 85.1376, radius: 50 }),
  dalian: Object.freeze({ lat: 38.914, lon: 121.6147, radius: 50 }),
  qingdao: Object.freeze({ lat: 36.0671, lon: 120.3826, radius: 50 }),
  almaty: Object.freeze({ lat: 43.222, lon: 76.8512, radius: 50 }),
  tbilisi: Object.freeze({ lat: 41.7151, lon: 44.8271, radius: 50 }),
  yerevan: Object.freeze({ lat: 40.1792, lon: 44.4991, radius: 50 }),
  nouakchott: Object.freeze({ lat: 18.0858, lon: -15.9785, radius: 50 }),
  // Worldwide batch 20 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  strasbourg: Object.freeze({ lat: 48.5734, lon: 7.7521, radius: 50 }),
  catania: Object.freeze({ lat: 37.5079, lon: 15.083, radius: 50 }),
  murcia: Object.freeze({ lat: 37.9922, lon: -1.1307, radius: 50 }),
  ostrava: Object.freeze({ lat: 49.8209, lon: 18.2625, radius: 50 }),
  jacksonville: Object.freeze({ lat: 30.3322, lon: -81.6557, radius: 50 }),
  sanantonio: Object.freeze({ lat: 29.4241, lon: -98.4936, radius: 50 }),
  indianapolis: Object.freeze({ lat: 39.7684, lon: -86.1581, radius: 50 }),
  belohorizonte: Object.freeze({ lat: -19.9167, lon: -43.9345, radius: 50 }),
  kanpur: Object.freeze({ lat: 26.4499, lon: 80.3319, radius: 50 }),
  shenyang: Object.freeze({ lat: 41.8057, lon: 123.4315, radius: 50 }),
  harbin: Object.freeze({ lat: 45.8038, lon: 126.5349, radius: 50 }),
  kaohsiung: Object.freeze({ lat: 22.6273, lon: 120.3014, radius: 50 }),
  bishkek: Object.freeze({ lat: 42.8746, lon: 74.5698, radius: 50 }),
  dushanbe: Object.freeze({ lat: 38.5598, lon: 68.787, radius: 50 }),
  ashgabat: Object.freeze({ lat: 37.9601, lon: 58.3261, radius: 50 }),
  conakry: Object.freeze({ lat: 9.6412, lon: -13.5784, radius: 50 }),
  // Worldwide batch 21 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  brno: Object.freeze({ lat: 49.1951, lon: 16.6068, radius: 50 }),
  padua: Object.freeze({ lat: 45.4064, lon: 11.8768, radius: 50 }),
  bari: Object.freeze({ lat: 41.1171, lon: 16.8719, radius: 50 }),
  vigo: Object.freeze({ lat: 42.2406, lon: -8.7207, radius: 50 }),
  portoalegre: Object.freeze({ lat: -30.0346, lon: -51.2177, radius: 50 }),
  manaus: Object.freeze({ lat: -3.119, lon: -60.0217, radius: 50 }),
  mendoza: Object.freeze({ lat: -32.8908, lon: -68.8272, radius: 50 }),
  cali: Object.freeze({ lat: 3.4516, lon: -76.532, radius: 50 }),
  xiamen: Object.freeze({ lat: 24.4798, lon: 118.0894, radius: 50 }),
  fuzhou: Object.freeze({ lat: 26.0745, lon: 119.2965, radius: 50 }),
  kochi: Object.freeze({ lat: 9.9312, lon: 76.2673, radius: 50 }),
  nanchang: Object.freeze({ lat: 28.682, lon: 115.858, radius: 50 }),
  lome: Object.freeze({ lat: 6.1375, lon: 1.2221, radius: 50 }),
  cotonou: Object.freeze({ lat: 6.3703, lon: 2.3912, radius: 50 }),
  libreville: Object.freeze({ lat: 0.4162, lon: 9.4673, radius: 50 }),
  brazzaville: Object.freeze({ lat: -4.2634, lon: 15.2429, radius: 50 }),
  // Worldwide batch 22 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  poznan: Object.freeze({ lat: 52.4064, lon: 16.9252, radius: 50 }),
  timisoara: Object.freeze({ lat: 45.7489, lon: 21.2087, radius: 50 }),
  debrecen: Object.freeze({ lat: 47.5316, lon: 21.6273, radius: 50 }),
  plovdiv: Object.freeze({ lat: 42.1354, lon: 24.7453, radius: 50 }),
  cordoba: Object.freeze({ lat: -31.4201, lon: -64.1888, radius: 50 }),
  guayaquil: Object.freeze({ lat: -2.1962, lon: -79.8862, radius: 50 }),
  barranquilla: Object.freeze({ lat: 10.9639, lon: -74.7964, radius: 50 }),
  brasilia: Object.freeze({ lat: -15.7939, lon: -47.8828, radius: 50 }),
  coimbatore: Object.freeze({ lat: 11.0168, lon: 76.9558, radius: 50 }),
  vadodara: Object.freeze({ lat: 22.3072, lon: 73.1812, radius: 50 }),
  shijiazhuang: Object.freeze({ lat: 38.0428, lon: 114.5149, radius: 50 }),
  taiyuan: Object.freeze({ lat: 37.8706, lon: 112.5489, radius: 50 }),
  lubumbashi: Object.freeze({ lat: -11.6647, lon: 27.4794, radius: 50 }),
  ndola: Object.freeze({ lat: -12.9587, lon: 28.6366, radius: 50 }),
  mwanza: Object.freeze({ lat: -2.5164, lon: 32.9175, radius: 50 }),
  portharcourt: Object.freeze({ lat: 5.0159, lon: 6.9728, radius: 50 }),
  // Worldwide batch 23 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  varna: Object.freeze({ lat: 43.2141, lon: 27.9147, radius: 50 }),
  kosice: Object.freeze({ lat: 48.7164, lon: 21.2611, radius: 50 }),
  szeged: Object.freeze({ lat: 46.253, lon: 20.1414, radius: 50 }),
  oulu: Object.freeze({ lat: 65.0121, lon: 25.4651, radius: 50 }),
  santacruz: Object.freeze({ lat: -17.7833, lon: -63.1821, radius: 50 }),
  arequipa: Object.freeze({ lat: -16.409, lon: -71.5375, radius: 50 }),
  trujillo: Object.freeze({ lat: -8.1091, lon: -79.0215, radius: 50 }),
  cartagena: Object.freeze({ lat: 10.391, lon: -75.4794, radius: 50 }),
  makassar: Object.freeze({ lat: -5.1477, lon: 119.4327, radius: 50 }),
  palembang: Object.freeze({ lat: -2.9909, lon: 104.7566, radius: 50 }),
  semarang: Object.freeze({ lat: -6.9667, lon: 110.4167, radius: 50 }),
  sendai: Object.freeze({ lat: 38.2682, lon: 140.8694, radius: 50 }),
  juba: Object.freeze({ lat: 4.8594, lon: 31.5713, radius: 50 }),
  bangui: Object.freeze({ lat: 4.3947, lon: 18.5582, radius: 50 }),
  arusha: Object.freeze({ lat: -3.3869, lon: 36.683, radius: 50 }),
  dodoma: Object.freeze({ lat: -6.163, lon: 35.7516, radius: 50 }),
  // Worldwide batch 24 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  clujnapoca: Object.freeze({ lat: 46.7712, lon: 23.6236, radius: 50 }),
  split: Object.freeze({ lat: 43.5081, lon: 16.4402, radius: 50 }),
  tampere: Object.freeze({ lat: 61.4978, lon: 23.761, radius: 50 }),
  trondheim: Object.freeze({ lat: 63.4305, lon: 10.3951, radius: 50 }),
  puebla: Object.freeze({ lat: 19.0414, lon: -98.2063, radius: 50 }),
  tijuana: Object.freeze({ lat: 32.5149, lon: -117.0382, radius: 50 }),
  kingston: Object.freeze({ lat: 17.9712, lon: -76.7936, radius: 50 }),
  rosario: Object.freeze({ lat: -32.9442, lon: -60.6505, radius: 50 }),
  medan: Object.freeze({ lat: 3.5952, lon: 98.6722, radius: 50 }),
  denpasar: Object.freeze({ lat: -8.6705, lon: 115.2126, radius: 50 }),
  phuket: Object.freeze({ lat: 7.8804, lon: 98.3923, radius: 50 }),
  mandalay: Object.freeze({ lat: 21.9588, lon: 96.0891, radius: 50 }),
  nakuru: Object.freeze({ lat: -0.3031, lon: 36.08, radius: 50 }),
  eldoret: Object.freeze({ lat: 0.5143, lon: 35.2698, radius: 50 }),
  beira: Object.freeze({ lat: -19.8436, lon: 34.8389, radius: 50 }),
  toamasina: Object.freeze({ lat: -18.1492, lon: 49.4023, radius: 50 }),
  // Worldwide batch 25 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  iasi: Object.freeze({ lat: 47.1585, lon: 27.6014, radius: 50 }),
  constanta: Object.freeze({ lat: 44.1598, lon: 28.6348, radius: 50 }),
  burgas: Object.freeze({ lat: 42.5048, lon: 27.4626, radius: 50 }),
  maribor: Object.freeze({ lat: 46.5547, lon: 15.6459, radius: 50 }),
  merida: Object.freeze({ lat: 20.9674, lon: -89.5926, radius: 50 }),
  hermosillo: Object.freeze({ lat: 29.0729, lon: -110.9559, radius: 50 }),
  cancun: Object.freeze({ lat: 21.1619, lon: -86.8515, radius: 50 }),
  cusco: Object.freeze({ lat: -13.5319, lon: -71.9675, radius: 50 }),
  kuching: Object.freeze({ lat: 1.5497, lon: 110.3593, radius: 50 }),
  hue: Object.freeze({ lat: 16.4637, lon: 107.5909, radius: 50 }),
  siemreap: Object.freeze({ lat: 13.3633, lon: 103.8564, radius: 50 }),
  vientiane: Object.freeze({ lat: 17.9757, lon: 102.6331, radius: 50 }),
  mutare: Object.freeze({ lat: -18.9707, lon: 32.6709, radius: 50 }),
  victoriafalls: Object.freeze({ lat: -17.9243, lon: 25.8572, radius: 50 }),
  bloemfontein: Object.freeze({ lat: -29.0852, lon: 26.1596, radius: 50 }),
  kitwe: Object.freeze({ lat: -12.8024, lon: 28.2132, radius: 50 }),
  // Worldwide batch 26 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  tromso: Object.freeze({ lat: 69.6492, lon: 18.9553, radius: 50 }),
  stavanger: Object.freeze({ lat: 58.97, lon: 5.7331, radius: 50 }),
  odense: Object.freeze({ lat: 55.4038, lon: 10.4024, radius: 50 }),
  uppsala: Object.freeze({ lat: 59.8586, lon: 17.6389, radius: 50 }),
  bakersfield: Object.freeze({ lat: 35.3733, lon: -119.0187, radius: 50 }),
  riverside: Object.freeze({ lat: 33.9533, lon: -117.3962, radius: 50 }),
  stockton: Object.freeze({ lat: 37.9577, lon: -121.2908, radius: 50 }),
  lexington: Object.freeze({ lat: 38.0406, lon: -84.5037, radius: 50 }),
  thane: Object.freeze({ lat: 19.2183, lon: 72.9781, radius: 50 }),
  visakhapatnam: Object.freeze({ lat: 17.6868, lon: 83.2185, radius: 50 }),
  ludhiana: Object.freeze({ lat: 30.901, lon: 75.8573, radius: 50 }),
  agra: Object.freeze({ lat: 27.1767, lon: 78.0081, radius: 50 }),
  giza: Object.freeze({ lat: 30.0131, lon: 31.2089, radius: 50 }),
  portsaid: Object.freeze({ lat: 31.2653, lon: 32.3019, radius: 50 }),
  suez: Object.freeze({ lat: 29.9668, lon: 32.5498, radius: 50 }),
  luxor: Object.freeze({ lat: 25.6872, lon: 32.6396, radius: 50 }),
  // Worldwide batch 27 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  rijeka: Object.freeze({ lat: 45.3271, lon: 14.4422, radius: 50 }),
  osijek: Object.freeze({ lat: 45.555, lon: 18.6955, radius: 50 }),
  pristina: Object.freeze({ lat: 42.6629, lon: 21.1655, radius: 50 }),
  plzen: Object.freeze({ lat: 49.7384, lon: 13.3736, radius: 50 }),
  boise: Object.freeze({ lat: 43.615, lon: -116.2023, radius: 50 }),
  spokane: Object.freeze({ lat: 47.6588, lon: -117.426, radius: 50 }),
  reno: Object.freeze({ lat: 39.5296, lon: -119.8138, radius: 50 }),
  buffalo: Object.freeze({ lat: 42.8864, lon: -78.8784, radius: 50 }),
  ghaziabad: Object.freeze({ lat: 28.6692, lon: 77.4538, radius: 50 }),
  meerut: Object.freeze({ lat: 28.9845, lon: 77.7064, radius: 50 }),
  rajkot: Object.freeze({ lat: 22.3039, lon: 70.8022, radius: 50 }),
  nashik: Object.freeze({ lat: 19.9975, lon: 73.7898, radius: 50 }),
  aswan: Object.freeze({ lat: 24.0889, lon: 32.8998, radius: 50 }),
  ismailia: Object.freeze({ lat: 30.5965, lon: 32.2715, radius: 50 }),
  faiyum: Object.freeze({ lat: 29.3084, lon: 30.8428, radius: 50 }),
  zagazig: Object.freeze({ lat: 30.5877, lon: 31.502, radius: 50 }),
  // Worldwide batch 28 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  zadar: Object.freeze({ lat: 44.1194, lon: 15.2314, radius: 50 }),
  olomouc: Object.freeze({ lat: 49.5938, lon: 17.2509, radius: 50 }),
  liberec: Object.freeze({ lat: 50.7671, lon: 15.0562, radius: 50 }),
  banjaluka: Object.freeze({ lat: 44.7722, lon: 17.191, radius: 50 }),
  greensboro: Object.freeze({ lat: 36.0726, lon: -79.792, radius: 50 }),
  plano: Object.freeze({ lat: 33.0198, lon: -96.6989, radius: 50 }),
  lincoln: Object.freeze({ lat: 40.8136, lon: -96.7026, radius: 50 }),
  anchorage: Object.freeze({ lat: 61.2181, lon: -149.9003, radius: 50 }),
  aurangabad: Object.freeze({ lat: 19.8762, lon: 75.3433, radius: 50 }),
  jabalpur: Object.freeze({ lat: 23.1815, lon: 79.9864, radius: 50 }),
  gwalior: Object.freeze({ lat: 26.2183, lon: 78.1828, radius: 50 }),
  vijayawada: Object.freeze({ lat: 16.5062, lon: 80.648, radius: 50 }),
  tanta: Object.freeze({ lat: 30.7865, lon: 31.0004, radius: 50 }),
  mansoura: Object.freeze({ lat: 31.0409, lon: 31.3785, radius: 50 }),
  asyut: Object.freeze({ lat: 27.1783, lon: 31.1859, radius: 50 }),
  minya: Object.freeze({ lat: 28.1099, lon: 30.7503, radius: 50 }),
  // Worldwide batch 29 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  mostar: Object.freeze({ lat: 43.3438, lon: 17.8078, radius: 50 }),
  tuzla: Object.freeze({ lat: 44.5384, lon: 18.6671, radius: 50 }),
  hradeckralove: Object.freeze({ lat: 50.2092, lon: 15.8328, radius: 50 }),
  pardubice: Object.freeze({ lat: 50.0343, lon: 15.7812, radius: 50 }),
  batonrouge: Object.freeze({ lat: 30.4515, lon: -91.1546, radius: 50 }),
  littlerock: Object.freeze({ lat: 34.7465, lon: -92.2896, radius: 50 }),
  knoxville: Object.freeze({ lat: 35.9606, lon: -83.9207, radius: 50 }),
  desmoines: Object.freeze({ lat: 41.5868, lon: -93.625, radius: 50 }),
  varanasi: Object.freeze({ lat: 25.3176, lon: 82.9739, radius: 50 }),
  madurai: Object.freeze({ lat: 9.9252, lon: 78.1198, radius: 50 }),
  mysuru: Object.freeze({ lat: 12.2958, lon: 76.6394, radius: 50 }),
  guwahati: Object.freeze({ lat: 26.1445, lon: 91.7362, radius: 50 }),
  damietta: Object.freeze({ lat: 31.4175, lon: 31.8144, radius: 50 }),
  benisuef: Object.freeze({ lat: 29.0661, lon: 31.0994, radius: 50 }),
  sohag: Object.freeze({ lat: 26.557, lon: 31.6948, radius: 50 }),
  qena: Object.freeze({ lat: 26.1642, lon: 32.7267, radius: 50 }),
  // Worldwide batch 30 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  zenica: Object.freeze({ lat: 44.2034, lon: 17.9077, radius: 50 }),
  bihac: Object.freeze({ lat: 44.8169, lon: 15.8708, radius: 50 }),
  trebinje: Object.freeze({ lat: 42.7087, lon: 18.3436, radius: 50 }),
  jihlava: Object.freeze({ lat: 49.3984, lon: 15.5912, radius: 50 }),
  jackson: Object.freeze({ lat: 32.2988, lon: -90.1848, radius: 50 }),
  chattanooga: Object.freeze({ lat: 35.0456, lon: -85.3097, radius: 50 }),
  augusta: Object.freeze({ lat: 33.4735, lon: -81.9748, radius: 50 }),
  mobile: Object.freeze({ lat: 30.6954, lon: -88.0399, radius: 50 }),
  thiruvananthapuram: Object.freeze({ lat: 8.5241, lon: 76.9366, radius: 50 }),
  kozhikode: Object.freeze({ lat: 11.2588, lon: 75.7804, radius: 50 }),
  warangal: Object.freeze({ lat: 17.9689, lon: 79.5941, radius: 50 }),
  guntur: Object.freeze({ lat: 16.3067, lon: 80.4365, radius: 50 }),
  agadir: Object.freeze({ lat: 30.4278, lon: -9.5981, radius: 50 }),
  tangier: Object.freeze({ lat: 35.7595, lon: -5.834, radius: 50 }),
  meknes: Object.freeze({ lat: 33.8935, lon: -5.5473, radius: 50 }),
  oujda: Object.freeze({ lat: 34.6814, lon: -1.9086, radius: 50 }),
  // Worldwide batch 31 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pula: Object.freeze({ lat: 44.8666, lon: 13.8496, radius: 50 }),
  kotor: Object.freeze({ lat: 42.4247, lon: 18.7712, radius: 50 }),
  ohrid: Object.freeze({ lat: 41.1231, lon: 20.8016, radius: 50 }),
  banskabystrica: Object.freeze({ lat: 48.7395, lon: 19.1535, radius: 50 }),
  huntsville: Object.freeze({ lat: 34.7304, lon: -86.5861, radius: 50 }),
  montgomery: Object.freeze({ lat: 32.3792, lon: -86.3077, radius: 50 }),
  shreveport: Object.freeze({ lat: 32.5252, lon: -93.7502, radius: 50 }),
  corpuschristi: Object.freeze({ lat: 27.8006, lon: -97.3964, radius: 50 }),
  tiruchirappalli: Object.freeze({ lat: 10.7905, lon: 78.7047, radius: 50 }),
  tirunelveli: Object.freeze({ lat: 8.7139, lon: 77.7567, radius: 50 }),
  kollam: Object.freeze({ lat: 8.8932, lon: 76.6141, radius: 50 }),
  thrissur: Object.freeze({ lat: 10.5276, lon: 76.2144, radius: 50 }),
  kenitra: Object.freeze({ lat: 34.261, lon: -6.5802, radius: 50 }),
  tetouan: Object.freeze({ lat: 35.5785, lon: -5.3684, radius: 50 }),
  safi: Object.freeze({ lat: 32.2994, lon: -9.2372, radius: 50 }),
  eljadida: Object.freeze({ lat: 33.2316, lon: -8.5007, radius: 50 }),
  // Worldwide batch 32 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  sibenik: Object.freeze({ lat: 43.735, lon: 15.8952, radius: 50 }),
  budva: Object.freeze({ lat: 42.2864, lon: 18.84, radius: 50 }),
  bitola: Object.freeze({ lat: 41.0314, lon: 21.3347, radius: 50 }),
  zilina: Object.freeze({ lat: 49.2194, lon: 18.7408, radius: 50 }),
  lafayette: Object.freeze({ lat: 30.2241, lon: -92.0198, radius: 50 }),
  fortwayne: Object.freeze({ lat: 41.0793, lon: -85.1394, radius: 50 }),
  greenbay: Object.freeze({ lat: 44.5133, lon: -88.0133, radius: 50 }),
  amarillo: Object.freeze({ lat: 35.222, lon: -101.8313, radius: 50 }),
  salem: Object.freeze({ lat: 11.6643, lon: 78.146, radius: 50 }),
  nellore: Object.freeze({ lat: 14.4426, lon: 79.9865, radius: 50 }),
  kakinada: Object.freeze({ lat: 16.9891, lon: 82.2475, radius: 50 }),
  palakkad: Object.freeze({ lat: 10.7867, lon: 76.6548, radius: 50 }),
  mohammedia: Object.freeze({ lat: 33.6861, lon: -7.3829, radius: 50 }),
  khouribga: Object.freeze({ lat: 32.8811, lon: -6.9063, radius: 50 }),
  benimellal: Object.freeze({ lat: 32.3394, lon: -6.3608, radius: 50 }),
  nador: Object.freeze({ lat: 35.1688, lon: -2.9287, radius: 50 }),
  // Worldwide batch 33 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  presov: Object.freeze({ lat: 48.9984, lon: 21.2393, radius: 50 }),
  zvolen: Object.freeze({ lat: 48.5744, lon: 19.1255, radius: 50 }),
  trnava: Object.freeze({ lat: 48.3774, lon: 17.5883, radius: 50 }),
  karlovac: Object.freeze({ lat: 45.487, lon: 15.5478, radius: 50 }),
  brownsville: Object.freeze({ lat: 25.9017, lon: -97.4975, radius: 50 }),
  modesto: Object.freeze({ lat: 37.6391, lon: -120.9969, radius: 50 }),
  oxnard: Object.freeze({ lat: 34.1975, lon: -119.1771, radius: 50 }),
  fontana: Object.freeze({ lat: 34.0922, lon: -117.435, radius: 50 }),
  aligarh: Object.freeze({ lat: 27.4924, lon: 78.066, radius: 50 }),
  moradabad: Object.freeze({ lat: 28.8386, lon: 78.7733, radius: 50 }),
  saharanpur: Object.freeze({ lat: 29.968, lon: 77.5552, radius: 50 }),
  gorakhpur: Object.freeze({ lat: 26.7606, lon: 83.3732, radius: 50 }),
  laayoune: Object.freeze({ lat: 27.1253, lon: -13.1625, radius: 50 }),
  dakhla: Object.freeze({ lat: 23.6848, lon: -15.957, radius: 50 }),
  settat: Object.freeze({ lat: 33.001, lon: 7.6166, radius: 50 }),
  berrechid: Object.freeze({ lat: 33.2656, lon: -7.5874, radius: 50 }),
  // Worldwide batch 34 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  nitra: Object.freeze({ lat: 48.3069, lon: 18.0764, radius: 50 }),
  martin: Object.freeze({ lat: 49.0665, lon: 18.9214, radius: 50 }),
  varazdin: Object.freeze({ lat: 46.3044, lon: 16.3378, radius: 50 }),
  sibiu: Object.freeze({ lat: 45.7983, lon: 24.1256, radius: 50 }),
  morenovalley: Object.freeze({ lat: 33.9425, lon: -117.2297, radius: 50 }),
  huntingtonbeach: Object.freeze({ lat: 33.6595, lon: -117.9988, radius: 50 }),
  glendale: Object.freeze({ lat: 33.5387, lon: -112.186, radius: 50 }),
  aurora: Object.freeze({ lat: 39.7294, lon: -104.8319, radius: 50 }),
  bareilly: Object.freeze({ lat: 28.367, lon: 79.4304, radius: 50 }),
  bhiwandi: Object.freeze({ lat: 19.2813, lon: 73.0636, radius: 50 }),
  amravati: Object.freeze({ lat: 20.932, lon: 77.7523, radius: 50 }),
  jodhpur: Object.freeze({ lat: 26.2389, lon: 73.0243, radius: 50 }),
  taza: Object.freeze({ lat: 34.2133, lon: -4.01, radius: 50 }),
  larache: Object.freeze({ lat: 35.1932, lon: -6.1569, radius: 50 }),
  ksarelkebir: Object.freeze({ lat: 35.0012, lon: -5.9044, radius: 50 }),
  guelmim: Object.freeze({ lat: 28.9869, lon: -10.0574, radius: 50 }),
  // Worldwide batch 35 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  targumures: Object.freeze({ lat: 46.5456, lon: 24.5615, radius: 50 }),
  bacau: Object.freeze({ lat: 46.567, lon: 26.9146, radius: 50 }),
  oradea: Object.freeze({ lat: 47.0465, lon: 21.9189, radius: 50 }),
  arad: Object.freeze({ lat: 46.1866, lon: 21.3123, radius: 50 }),
  grandprairie: Object.freeze({ lat: 32.7459, lon: -96.9978, radius: 50 }),
  sunnyvale: Object.freeze({ lat: 37.3688, lon: -122.0363, radius: 50 }),
  escondido: Object.freeze({ lat: 33.1192, lon: -117.0864, radius: 50 }),
  santarosa: Object.freeze({ lat: 38.4405, lon: -122.7144, radius: 50 }),
  raipur: Object.freeze({ lat: 21.2514, lon: 81.6296, radius: 50 }),
  cuttack: Object.freeze({ lat: 20.4625, lon: 85.883, radius: 50 }),
  bhubaneswar: Object.freeze({ lat: 20.2961, lon: 85.8245, radius: 50 }),
  dehradun: Object.freeze({ lat: 30.3165, lon: 78.0322, radius: 50 }),
  errachidia: Object.freeze({ lat: 31.9314, lon: -4.4244, radius: 50 }),
  ouarzazate: Object.freeze({ lat: 30.9335, lon: -6.937, radius: 50 }),
  ifrane: Object.freeze({ lat: 33.5228, lon: -5.1106, radius: 50 }),
  essaouira: Object.freeze({ lat: 31.5085, lon: -9.7595, radius: 50 }),
  // Worldwide batch 36 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pitesti: Object.freeze({ lat: 44.8565, lon: 24.8692, radius: 50 }),
  galati: Object.freeze({ lat: 45.4353, lon: 28.008, radius: 50 }),
  ploiesti: Object.freeze({ lat: 44.9367, lon: 26.0129, radius: 50 }),
  craiova: Object.freeze({ lat: 44.3302, lon: 23.7949, radius: 50 }),
  visalia: Object.freeze({ lat: 36.3302, lon: -119.2921, radius: 50 }),
  salinas: Object.freeze({ lat: 36.6777, lon: -121.6555, radius: 50 }),
  hayward: Object.freeze({ lat: 37.6688, lon: -122.0808, radius: 50 }),
  concord: Object.freeze({ lat: 37.9779, lon: -122.0311, radius: 50 }),
  ranchi: Object.freeze({ lat: 23.3441, lon: 85.3096, radius: 50 }),
  jamshedpur: Object.freeze({ lat: 22.8046, lon: 86.2029, radius: 50 }),
  dhanbad: Object.freeze({ lat: 23.7957, lon: 86.4304, radius: 50 }),
  siliguri: Object.freeze({ lat: 26.7271, lon: 88.3953, radius: 50 }),
  blida: Object.freeze({ lat: 36.4203, lon: 2.8297, radius: 50 }),
  batna: Object.freeze({ lat: 35.5559, lon: 6.1741, radius: 50 }),
  setif: Object.freeze({ lat: 36.1911, lon: 5.4137, radius: 50 }),
  annaba: Object.freeze({ lat: 36.9, lon: 7.7667, radius: 50 }),
  // Worldwide batch 37 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  braila: Object.freeze({ lat: 45.2692, lon: 27.9575, radius: 50 }),
  buzau: Object.freeze({ lat: 45.15, lon: 26.8167, radius: 50 }),
  botosani: Object.freeze({ lat: 47.75, lon: 26.6667, radius: 50 }),
  satumare: Object.freeze({ lat: 47.7929, lon: 22.8857, radius: 50 }),
  roseville: Object.freeze({ lat: 38.7521, lon: -121.288, radius: 50 }),
  elkgrove: Object.freeze({ lat: 38.4088, lon: -121.3716, radius: 50 }),
  corona: Object.freeze({ lat: 33.8753, lon: -117.5664, radius: 50 }),
  lancaster: Object.freeze({ lat: 34.6868, lon: -118.1542, radius: 50 }),
  gaya: Object.freeze({ lat: 24.7914, lon: 85.0002, radius: 50 }),
  bhagalpur: Object.freeze({ lat: 25.2425, lon: 86.9842, radius: 50 }),
  muzaffarpur: Object.freeze({ lat: 26.1209, lon: 85.3647, radius: 50 }),
  bikaner: Object.freeze({ lat: 28.0229, lon: 73.3119, radius: 50 }),
  bejaia: Object.freeze({ lat: 36.75, lon: 5.0833, radius: 50 }),
  tlemcen: Object.freeze({ lat: 34.8828, lon: -1.3167, radius: 50 }),
  mostaganem: Object.freeze({ lat: 35.9333, lon: 0.0833, radius: 50 }),
  ouargla: Object.freeze({ lat: 31.95, lon: 5.3167, radius: 50 }),
  // Worldwide batch 38 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  suceava: Object.freeze({ lat: 47.6514, lon: 26.2556, radius: 50 }),
  vaslui: Object.freeze({ lat: 46.6407, lon: 27.7276, radius: 50 }),
  deva: Object.freeze({ lat: 45.8833, lon: 22.9167, radius: 50 }),
  hunedoara: Object.freeze({ lat: 45.75, lon: 22.9, radius: 50 }),
  palmdale: Object.freeze({ lat: 34.5794, lon: -118.1165, radius: 50 }),
  pomona: Object.freeze({ lat: 34.0551, lon: -117.75, radius: 50 }),
  torrance: Object.freeze({ lat: 33.8358, lon: -118.3406, radius: 50 }),
  pasadena: Object.freeze({ lat: 34.1478, lon: -118.1445, radius: 50 }),
  ujjain: Object.freeze({ lat: 23.1765, lon: 75.7885, radius: 50 }),
  solapur: Object.freeze({ lat: 17.6599, lon: 75.9064, radius: 50 }),
  belagavi: Object.freeze({ lat: 15.8497, lon: 74.4977, radius: 50 }),
  hubballi: Object.freeze({ lat: 15.3647, lon: 75.124, radius: 50 }),
  ghardaia: Object.freeze({ lat: 32.4833, lon: 3.6667, radius: 50 }),
  laghouat: Object.freeze({ lat: 33.8, lon: 2.8833, radius: 50 }),
  biskra: Object.freeze({ lat: 34.85, lon: 5.7333, radius: 50 }),
  chlef: Object.freeze({ lat: 36.1667, lon: 1.3333, radius: 50 }),
  // Worldwide batch 39 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  resita: Object.freeze({ lat: 45.3, lon: 21.8833, radius: 50 }),
  tulcea: Object.freeze({ lat: 45.1833, lon: 28.8, radius: 50 }),
  bistrita: Object.freeze({ lat: 47.1333, lon: 24.5, radius: 50 }),
  calarasi: Object.freeze({ lat: 44.2, lon: 27.3333, radius: 50 }),
  burbank: Object.freeze({ lat: 34.1808, lon: -118.309, radius: 50 }),
  inglewood: Object.freeze({ lat: 33.9617, lon: -118.3531, radius: 50 }),
  downey: Object.freeze({ lat: 33.94, lon: -118.1331, radius: 50 }),
  norwalk: Object.freeze({ lat: 33.9022, lon: -118.0817, radius: 50 }),
  amritsar: Object.freeze({ lat: 31.634, lon: 74.8723, radius: 50 }),
  prayagraj: Object.freeze({ lat: 25.4358, lon: 81.8463, radius: 50 }),
  srinagar: Object.freeze({ lat: 34.0837, lon: 74.7973, radius: 50 }),
  jalandhar: Object.freeze({ lat: 31.326, lon: 75.5762, radius: 50 }),
  tiaret: Object.freeze({ lat: 35.3711, lon: 1.3167, radius: 50 }),
  bechar: Object.freeze({ lat: 31.6167, lon: -2.2167, radius: 50 }),
  relizane: Object.freeze({ lat: 35.7333, lon: 0.55, radius: 50 }),
  mascara: Object.freeze({ lat: 35.4, lon: 0.1333, radius: 50 }),
  // Worldwide batch 40 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  giurgiu: Object.freeze({ lat: 43.9, lon: 25.9667, radius: 50 }),
  slobozia: Object.freeze({ lat: 44.5667, lon: 27.3667, radius: 50 }),
  zalau: Object.freeze({ lat: 47.1833, lon: 23.05, radius: 50 }),
  drobeta: Object.freeze({ lat: 44.6333, lon: 22.65, radius: 50 }),
  fullerton: Object.freeze({ lat: 33.8704, lon: -117.9242, radius: 50 }),
  orange: Object.freeze({ lat: 33.7879, lon: -117.8531, radius: 50 }),
  oceanside: Object.freeze({ lat: 33.1959, lon: -117.3795, radius: 50 }),
  whittier: Object.freeze({ lat: 33.9792, lon: -118.0328, radius: 50 }),
  kalyan: Object.freeze({ lat: 19.2437, lon: 73.1355, radius: 50 }),
  dombivli: Object.freeze({ lat: 19.2183, lon: 73.0867, radius: 50 }),
  vasai: Object.freeze({ lat: 19.3919, lon: 72.8397, radius: 50 }),
  ulhasnagar: Object.freeze({ lat: 19.2217, lon: 73.1645, radius: 50 }),
  skikda: Object.freeze({ lat: 36.8667, lon: 6.9, radius: 50 }),
  jijel: Object.freeze({ lat: 36.8167, lon: 5.7667, radius: 50 }),
  tebessa: Object.freeze({ lat: 35.4, lon: 8.1167, radius: 50 }),
  medea: Object.freeze({ lat: 36.2675, lon: 2.7539, radius: 50 }),
  // Worldwide batch 41 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  focsani: Object.freeze({ lat: 45.6967, lon: 27.1833, radius: 50 }),
  piatra: Object.freeze({ lat: 46.9333, lon: 26.3667, radius: 50 }),
  baia: Object.freeze({ lat: 47.6667, lon: 23.5833, radius: 50 }),
  alba: Object.freeze({ lat: 46.0667, lon: 23.5833, radius: 50 }),
  irvine: Object.freeze({ lat: 33.6846, lon: -117.8265, radius: 50 }),
  fremont: Object.freeze({ lat: 37.5485, lon: -121.9886, radius: 50 }),
  hialeah: Object.freeze({ lat: 25.8576, lon: -80.2781, radius: 50 }),
  garland: Object.freeze({ lat: 32.9126, lon: -96.6389, radius: 50 }),
  ambernath: Object.freeze({ lat: 19.1756, lon: 73.1883, radius: 50 }),
  badlapur: Object.freeze({ lat: 19.1667, lon: 73.2333, radius: 50 }),
  panvel: Object.freeze({ lat: 18.9894, lon: 73.1175, radius: 50 }),
  jamnagar: Object.freeze({ lat: 22.4707, lon: 70.0577, radius: 50 }),
  adrar: Object.freeze({ lat: 27.8742, lon: -0.2939, radius: 50 }),
  tamanrasset: Object.freeze({ lat: 22.785, lon: 5.5228, radius: 50 }),
  boumerdes: Object.freeze({ lat: 36.7667, lon: 3.4667, radius: 50 }),
  tipaza: Object.freeze({ lat: 36.5897, lon: 2.4472, radius: 50 }),
  // Worldwide batch 42 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  turda: Object.freeze({ lat: 46.5667, lon: 23.7833, radius: 50 }),
  lugoj: Object.freeze({ lat: 45.6886, lon: 21.9031, radius: 50 }),
  medias: Object.freeze({ lat: 46.1667, lon: 24.35, radius: 50 }),
  onesti: Object.freeze({ lat: 46.25, lon: 26.7667, radius: 50 }),
  vallejo: Object.freeze({ lat: 38.1041, lon: -122.2566, radius: 50 }),
  berkeley: Object.freeze({ lat: 37.8715, lon: -122.273, radius: 50 }),
  fairfield: Object.freeze({ lat: 38.2494, lon: -122.04, radius: 50 }),
  antioch: Object.freeze({ lat: 38.0049, lon: -121.8058, radius: 50 }),
  bhavnagar: Object.freeze({ lat: 21.7645, lon: 72.1519, radius: 50 }),
  durgapur: Object.freeze({ lat: 23.5204, lon: 87.3119, radius: 50 }),
  asansol: Object.freeze({ lat: 23.6739, lon: 86.9524, radius: 50 }),
  nanded: Object.freeze({ lat: 19.1383, lon: 77.321, radius: 50 }),
  djelfa: Object.freeze({ lat: 34.6667, lon: 3.25, radius: 50 }),
  msila: Object.freeze({ lat: 35.7058, lon: 4.5419, radius: 50 }),
  saida: Object.freeze({ lat: 34.83, lon: 0.15, radius: 50 }),
  guelma: Object.freeze({ lat: 36.4622, lon: 7.4261, radius: 50 }),
  // Worldwide batch 43 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  roman: Object.freeze({ lat: 46.9167, lon: 26.9167, radius: 50 }),
  mangalia: Object.freeze({ lat: 43.8167, lon: 28.5833, radius: 50 }),
  petrosani: Object.freeze({ lat: 45.4167, lon: 23.3667, radius: 50 }),
  slatina: Object.freeze({ lat: 44.4333, lon: 24.3667, radius: 50 }),
  milpitas: Object.freeze({ lat: 37.4323, lon: -121.8996, radius: 50 }),
  alameda: Object.freeze({ lat: 37.7652, lon: -122.2416, radius: 50 }),
  sanmateo: Object.freeze({ lat: 37.563, lon: -122.3255, radius: 50 }),
  dalycity: Object.freeze({ lat: 37.6879, lon: -122.4702, radius: 50 }),
  kolhapur: Object.freeze({ lat: 16.705, lon: 74.2433, radius: 50 }),
  sangli: Object.freeze({ lat: 16.8524, lon: 74.5815, radius: 50 }),
  akola: Object.freeze({ lat: 20.7002, lon: 77.0082, radius: 50 }),
  jalgaon: Object.freeze({ lat: 21.0077, lon: 75.5626, radius: 50 }),
  mila: Object.freeze({ lat: 36.45, lon: 6.2667, radius: 50 }),
  khenchela: Object.freeze({ lat: 35.4333, lon: 7.1333, radius: 50 }),
  tindouf: Object.freeze({ lat: 27.6742, lon: -8.1478, radius: 50 }),
  illizi: Object.freeze({ lat: 26.5, lon: 8.4667, radius: 50 }),
  // Worldwide batch 44 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  barlad: Object.freeze({ lat: 46.2333, lon: 27.6667, radius: 50 }),
  tecuci: Object.freeze({ lat: 45.85, lon: 27.4333, radius: 50 }),
  sighet: Object.freeze({ lat: 47.9333, lon: 23.8833, radius: 50 }),
  fagaras: Object.freeze({ lat: 45.85, lon: 24.9667, radius: 50 }),
  santaclara: Object.freeze({ lat: 37.3541, lon: -121.9552, radius: 50 }),
  sanleandro: Object.freeze({ lat: 37.7249, lon: -122.1561, radius: 50 }),
  redwoodcity: Object.freeze({ lat: 37.4852, lon: -122.2364, radius: 50 }),
  mountainview: Object.freeze({ lat: 37.3861, lon: -122.0839, radius: 50 }),
  latur: Object.freeze({ lat: 18.4088, lon: 76.5604, radius: 50 }),
  dhule: Object.freeze({ lat: 20.9042, lon: 74.7749, radius: 50 }),
  ahmednagar: Object.freeze({ lat: 19.0948, lon: 74.748, radius: 50 }),
  chandrapur: Object.freeze({ lat: 19.9615, lon: 79.2961, radius: 50 }),
  tiziouzou: Object.freeze({ lat: 36.7167, lon: 4.05, radius: 50 }),
  eloued: Object.freeze({ lat: 33.3667, lon: 6.8667, radius: 50 }),
  aintemouchent: Object.freeze({ lat: 35.3, lon: -1.1333, radius: 50 }),
  aindefla: Object.freeze({ lat: 36.2667, lon: 1.9667, radius: 50 }),
  // Worldwide batch 45 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  albaiulia: Object.freeze({ lat: 46.0667, lon: 23.5667, radius: 50 }),
  targoviste: Object.freeze({ lat: 44.9333, lon: 25.45, radius: 50 }),
  campina: Object.freeze({ lat: 45.1333, lon: 25.7333, radius: 50 }),
  medgidia: Object.freeze({ lat: 44.25, lon: 28.2667, radius: 50 }),
  paloalto: Object.freeze({ lat: 37.4419, lon: -122.143, radius: 50 }),
  cupertino: Object.freeze({ lat: 37.323, lon: -122.0322, radius: 50 }),
  losaltos: Object.freeze({ lat: 37.3852, lon: -122.1141, radius: 50 }),
  menlopark: Object.freeze({ lat: 37.4529, lon: -122.1817, radius: 50 }),
  parbhani: Object.freeze({ lat: 19.26, lon: 76.77, radius: 50 }),
  jalna: Object.freeze({ lat: 19.841, lon: 75.88, radius: 50 }),
  beed: Object.freeze({ lat: 18.9891, lon: 75.7601, radius: 50 }),
  yavatmal: Object.freeze({ lat: 20.3899, lon: 78.1307, radius: 50 }),
  bouira: Object.freeze({ lat: 36.3667, lon: 3.9, radius: 50 }),
  bordjbouarreridj: Object.freeze({ lat: 36.0667, lon: 4.7667, radius: 50 }),
  naama: Object.freeze({ lat: 33.2667, lon: -0.3167, radius: 50 }),
  elbayadh: Object.freeze({ lat: 33.6833, lon: 1.0167, radius: 50 }),
  // Worldwide batch 46 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pascani: Object.freeze({ lat: 47.25, lon: 26.7167, radius: 50 }),
  reghin: Object.freeze({ lat: 46.7833, lon: 24.7, radius: 50 }),
  sfantugheorghe: Object.freeze({ lat: 45.8667, lon: 25.7833, radius: 50 }),
  miercureaciuc: Object.freeze({ lat: 46.35, lon: 25.8, radius: 50 }),
  sanrafael: Object.freeze({ lat: 37.9735, lon: -122.5311, radius: 50 }),
  walnutcreek: Object.freeze({ lat: 37.9101, lon: -122.0652, radius: 50 }),
  novato: Object.freeze({ lat: 38.1074, lon: -122.5697, radius: 50 }),
  petaluma: Object.freeze({ lat: 38.2324, lon: -122.6367, radius: 50 }),
  wardha: Object.freeze({ lat: 20.7453, lon: 78.6022, radius: 50 }),
  gondia: Object.freeze({ lat: 21.4624, lon: 80.221, radius: 50 }),
  bhandara: Object.freeze({ lat: 21.1667, lon: 79.65, radius: 50 }),
  hingoli: Object.freeze({ lat: 19.7167, lon: 77.15, radius: 50 }),
  soukahras: Object.freeze({ lat: 36.2864, lon: 7.9511, radius: 50 }),
  eltarf: Object.freeze({ lat: 36.7667, lon: 8.3167, radius: 50 }),
  tissemsilt: Object.freeze({ lat: 35.6, lon: 1.8167, radius: 50 }),
  touggourt: Object.freeze({ lat: 33.1, lon: 6.0667, radius: 50 }),
  // Worldwide batch 47 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  targujiu: Object.freeze({ lat: 45.05, lon: 23.2833, radius: 50 }),
  ramnicuvalcea: Object.freeze({ lat: 45.1, lon: 24.3667, radius: 50 }),
  moinesti: Object.freeze({ lat: 46.4667, lon: 26.4833, radius: 50 }),
  comanesti: Object.freeze({ lat: 46.4167, lon: 26.4333, radius: 50 }),
  vacaville: Object.freeze({ lat: 38.3566, lon: -121.9877, radius: 50 }),
  gilroy: Object.freeze({ lat: 37.0058, lon: -121.5683, radius: 50 }),
  morganhill: Object.freeze({ lat: 37.1305, lon: -121.6544, radius: 50 }),
  benicia: Object.freeze({ lat: 38.0494, lon: -122.1586, radius: 50 }),
  washim: Object.freeze({ lat: 20.1167, lon: 77.1333, radius: 50 }),
  buldhana: Object.freeze({ lat: 20.5333, lon: 76.1833, radius: 50 }),
  gadchiroli: Object.freeze({ lat: 20.1833, lon: 80.0, radius: 50 }),
  osmanabad: Object.freeze({ lat: 18.1667, lon: 76.05, radius: 50 }),
  djanet: Object.freeze({ lat: 24.5544, lon: 9.4839, radius: 50 }),
  insalah: Object.freeze({ lat: 27.1933, lon: 2.4833, radius: 50 }),
  timimoun: Object.freeze({ lat: 29.2639, lon: 0.2306, radius: 50 }),
  bordjbadjimokhtar: Object.freeze({ lat: 21.3289, lon: 0.9556, radius: 50 }),
  // Worldwide batch 48 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  lupeni: Object.freeze({ lat: 45.3667, lon: 23.2167, radius: 50 }),
  sighisoara: Object.freeze({ lat: 46.2167, lon: 24.8, radius: 50 }),
  gheorgheni: Object.freeze({ lat: 46.7167, lon: 25.6, radius: 50 }),
  toplita: Object.freeze({ lat: 46.9167, lon: 25.35, radius: 50 }),
  halfmoonbay: Object.freeze({ lat: 37.4927, lon: -122.4693, radius: 50 }),
  pacifica: Object.freeze({ lat: 37.6138, lon: -122.4869, radius: 50 }),
  southsanfrancisco: Object.freeze({ lat: 37.6547, lon: -122.4077, radius: 50 }),
  sanbruno: Object.freeze({ lat: 37.6305, lon: -122.4111, radius: 50 }),
  satara: Object.freeze({ lat: 17.6805, lon: 74.0183, radius: 50 }),
  ratnagiri: Object.freeze({ lat: 16.9944, lon: 73.3, radius: 50 }),
  palghar: Object.freeze({ lat: 19.6967, lon: 72.7697, radius: 50 }),
  bhusawal: Object.freeze({ lat: 21.04, lon: 75.78, radius: 50 }),
  elmenia: Object.freeze({ lat: 30.5833, lon: 2.8833, radius: 50 }),
  bordjomardriss: Object.freeze({ lat: 28.1667, lon: 6.8167, radius: 50 }),
  inguezzam: Object.freeze({ lat: 19.5667, lon: 5.7667, radius: 50 }),
  reggane: Object.freeze({ lat: 26.7167, lon: 0.1667, radius: 50 }),
  // Worldwide batch 49 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  ludus: Object.freeze({ lat: 46.4833, lon: 24.1, radius: 50 }),
  tarnaveni: Object.freeze({ lat: 46.3333, lon: 24.2833, radius: 50 }),
  blaj: Object.freeze({ lat: 46.1667, lon: 23.9167, radius: 50 }),
  sebes: Object.freeze({ lat: 45.95, lon: 23.5667, radius: 50 }),
  millbrae: Object.freeze({ lat: 37.5985, lon: -122.3872, radius: 50 }),
  burlingame: Object.freeze({ lat: 37.5841, lon: -122.3661, radius: 50 }),
  belmont: Object.freeze({ lat: 37.5202, lon: -122.2758, radius: 50 }),
  sancarlos: Object.freeze({ lat: 37.5072, lon: -122.2605, radius: 50 }),
  ichalkaranji: Object.freeze({ lat: 16.6913, lon: 74.4603, radius: 50 }),
  miraj: Object.freeze({ lat: 16.8304, lon: 74.6455, radius: 50 }),
  barshi: Object.freeze({ lat: 18.2333, lon: 75.7, radius: 50 }),
  pandharpur: Object.freeze({ lat: 17.6775, lon: 75.3274, radius: 50 }),
  aoulef: Object.freeze({ lat: 26.9667, lon: 1.0833, radius: 50 }),
  timiaouine: Object.freeze({ lat: 20.4333, lon: 1.85, radius: 50 }),
  tinzaouatine: Object.freeze({ lat: 19.9333, lon: 2.9667, radius: 50 }),
  debdeb: Object.freeze({ lat: 29.6667, lon: 9.3833, radius: 50 }),
  // Worldwide batch 50 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  aiud: Object.freeze({ lat: 46.3167, lon: 23.7167, radius: 50 }),
  cugir: Object.freeze({ lat: 45.8333, lon: 23.3667, radius: 50 }),
  orastie: Object.freeze({ lat: 45.8333, lon: 23.2, radius: 50 }),
  simeria: Object.freeze({ lat: 45.85, lon: 23.0167, radius: 50 }),
  fostercity: Object.freeze({ lat: 37.5585, lon: -122.2711, radius: 50 }),
  colma: Object.freeze({ lat: 37.676, lon: -122.4508, radius: 50 }),
  eastpaloalto: Object.freeze({ lat: 37.4688, lon: -122.1411, radius: 50 }),
  atherton: Object.freeze({ lat: 37.4613, lon: -122.1977, radius: 50 }),
  karad: Object.freeze({ lat: 17.2867, lon: 74.1833, radius: 50 }),
  islampur: Object.freeze({ lat: 17.05, lon: 74.2667, radius: 50 }),
  vita: Object.freeze({ lat: 17.2667, lon: 74.5333, radius: 50 }),
  tasgaon: Object.freeze({ lat: 17.0333, lon: 74.6, radius: 50 }),
  inamguel: Object.freeze({ lat: 23.6833, lon: 5.1167, radius: 50 }),
  fenoughil: Object.freeze({ lat: 27.0167, lon: -0.2833, radius: 50 }),
  zaouietkounta: Object.freeze({ lat: 27.2333, lon: -0.2, radius: 50 }),
  akabli: Object.freeze({ lat: 27.25, lon: 0.9167, radius: 50 }),
  // Worldwide batch 51 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  brad: Object.freeze({ lat: 46.1333, lon: 22.7833, radius: 50 }),
  calan: Object.freeze({ lat: 45.75, lon: 23.0, radius: 50 }),
  hateg: Object.freeze({ lat: 45.6, lon: 22.95, radius: 50 }),
  vulcan: Object.freeze({ lat: 45.3833, lon: 23.2833, radius: 50 }),
  woodside: Object.freeze({ lat: 37.4299, lon: -122.2539, radius: 50 }),
  portolavalley: Object.freeze({ lat: 37.3849, lon: -122.2358, radius: 50 }),
  losgatos: Object.freeze({ lat: 37.2358, lon: -121.9624, radius: 50 }),
  campbell: Object.freeze({ lat: 37.2872, lon: -121.95, radius: 50 }),
  wai: Object.freeze({ lat: 17.95, lon: 73.8833, radius: 50 }),
  mahabaleshwar: Object.freeze({ lat: 17.9167, lon: 73.6667, radius: 50 }),
  panchgani: Object.freeze({ lat: 17.925, lon: 73.8, radius: 50 }),
  phaltan: Object.freeze({ lat: 17.9833, lon: 74.4333, radius: 50 }),
  bouda: Object.freeze({ lat: 27.9833, lon: -0.0833, radius: 50 }),
  tsabit: Object.freeze({ lat: 28.35, lon: 0.2167, radius: 50 }),
  sali: Object.freeze({ lat: 27.1667, lon: 1.0333, radius: 50 }),
  abalessa: Object.freeze({ lat: 23.1167, lon: 4.1667, radius: 50 }),
  // Worldwide batch 52 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  petrila: Object.freeze({ lat: 45.45, lon: 23.4167, radius: 50 }),
  uricani: Object.freeze({ lat: 45.35, lon: 23.1167, radius: 50 }),
  aninoasa: Object.freeze({ lat: 45.4, lon: 23.3, radius: 50 }),
  geoagiu: Object.freeze({ lat: 45.9167, lon: 23.2, radius: 50 }),
  saratoga: Object.freeze({ lat: 37.2638, lon: -122.023, radius: 50 }),
  montesereno: Object.freeze({ lat: 37.2364, lon: -121.993, radius: 50 }),
  losaltoshills: Object.freeze({ lat: 37.3797, lon: -122.1375, radius: 50 }),
  newark: Object.freeze({ lat: 37.5297, lon: -122.0408, radius: 50 }),
  koregaon: Object.freeze({ lat: 17.7, lon: 74.15, radius: 50 }),
  dahiwadi: Object.freeze({ lat: 17.7167, lon: 74.55, radius: 50 }),
  mhaswad: Object.freeze({ lat: 17.65, lon: 74.7667, radius: 50 }),
  vaduj: Object.freeze({ lat: 17.5833, lon: 74.4333, radius: 50 }),
  idles: Object.freeze({ lat: 23.8, lon: 5.9, radius: 50 }),
  tazrouk: Object.freeze({ lat: 23.4167, lon: 5.6167, radius: 50 }),
  arak: Object.freeze({ lat: 25.2833, lon: 3.75, radius: 50 }),
  inekker: Object.freeze({ lat: 24.1167, lon: 5.5833, radius: 50 }),
  // Worldwide batch 53 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  vinerea: Object.freeze({ lat: 45.95, lon: 23.2667, radius: 50 }),
  sarmizegetusa: Object.freeze({ lat: 45.5167, lon: 22.7833, radius: 50 }),
  pui: Object.freeze({ lat: 45.5, lon: 23.0167, radius: 50 }),
  baru: Object.freeze({ lat: 45.45, lon: 23.15, radius: 50 }),
  unioncity: Object.freeze({ lat: 37.5934, lon: -122.0438, radius: 50 }),
  hillsborough: Object.freeze({ lat: 37.5741, lon: -122.3792, radius: 50 }),
  willowglen: Object.freeze({ lat: 37.307, lon: -121.899, radius: 50 }),
  almaden: Object.freeze({ lat: 37.214, lon: -121.832, radius: 50 }),
  jaysingpur: Object.freeze({ lat: 16.7833, lon: 74.5667, radius: 50 }),
  kurundwad: Object.freeze({ lat: 16.6833, lon: 74.5833, radius: 50 }),
  shirol: Object.freeze({ lat: 16.7333, lon: 74.6, radius: 50 }),
  hatkanangle: Object.freeze({ lat: 16.75, lon: 74.4167, radius: 50 }),
  inamenas: Object.freeze({ lat: 28.05, lon: 9.5667, radius: 50 }),
  ainguezzam: Object.freeze({ lat: 19.5667, lon: 5.7667, radius: 50 }),
  inghar: Object.freeze({ lat: 27.1167, lon: 4.1667, radius: 50 }),
  tit: Object.freeze({ lat: 23.0333, lon: 4.9167, radius: 50 }),
  // Worldwide batch 54 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  brezoi: Object.freeze({ lat: 45.35, lon: 24.2667, radius: 50 }),
  calimanesti: Object.freeze({ lat: 45.2333, lon: 24.3333, radius: 50 }),
  baileolanesti: Object.freeze({ lat: 45.2, lon: 24.2333, radius: 50 }),
  voineasa: Object.freeze({ lat: 45.4167, lon: 23.95, radius: 50 }),
  emeraldhills: Object.freeze({ lat: 37.466, lon: -122.261, radius: 50 }),
  ladera: Object.freeze({ lat: 37.415, lon: -122.198, radius: 50 }),
  ranchocanada: Object.freeze({ lat: 37.44, lon: -122.24, radius: 50 }),
  skyline: Object.freeze({ lat: 37.386, lon: -122.28, radius: 50 }),
  gargoti: Object.freeze({ lat: 16.3167, lon: 74.1333, radius: 50 }),
  gadhinglaj: Object.freeze({ lat: 16.2333, lon: 74.35, radius: 50 }),
  ajra: Object.freeze({ lat: 16.1167, lon: 74.2167, radius: 50 }),
  kagal: Object.freeze({ lat: 16.5833, lon: 74.3167, radius: 50 }),
  talebbarakat: Object.freeze({ lat: 21.5, lon: 1.5, radius: 50 }),
  inzegmir: Object.freeze({ lat: 24.5, lon: 6.0, radius: 50 }),
  silet: Object.freeze({ lat: 22.65, lon: 4.4167, radius: 50 }),
  amguid: Object.freeze({ lat: 26.4167, lon: 5.35, radius: 50 }),
  // Worldwide batch 55 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  motru: Object.freeze({ lat: 44.8, lon: 23.0167, radius: 50 }),
  rovinari: Object.freeze({ lat: 44.9167, lon: 23.1667, radius: 50 }),
  bumbestijiu: Object.freeze({ lat: 45.15, lon: 23.3833, radius: 50 }),
  novaci: Object.freeze({ lat: 45.1833, lon: 23.6667, radius: 50 }),
  elgranada: Object.freeze({ lat: 37.51, lon: -122.47, radius: 50 }),
  montara: Object.freeze({ lat: 37.543, lon: -122.515, radius: 50 }),
  mossbeach: Object.freeze({ lat: 37.528, lon: -122.517, radius: 50 }),
  pescadero: Object.freeze({ lat: 37.255, lon: -122.383, radius: 50 }),
  panhala: Object.freeze({ lat: 16.8167, lon: 74.1167, radius: 50 }),
  malkapur: Object.freeze({ lat: 16.9, lon: 73.9833, radius: 50 }),
  shirala: Object.freeze({ lat: 17.0333, lon: 73.9, radius: 50 }),
  walwa: Object.freeze({ lat: 17.0833, lon: 74.3333, radius: 50 }),
  ohanet: Object.freeze({ lat: 28.4167, lon: 8.5, radius: 50 }),
  tiguentourine: Object.freeze({ lat: 28.1, lon: 9.6667, radius: 50 }),
  hassimessaoud: Object.freeze({ lat: 31.7, lon: 6.0667, radius: 50 }),
  metlili: Object.freeze({ lat: 32.2667, lon: 3.6333, radius: 50 }),
  // Worldwide batch 56 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  turceni: Object.freeze({ lat: 44.6833, lon: 23.4167, radius: 50 }),
  ticleni: Object.freeze({ lat: 44.9167, lon: 23.4, radius: 50 }),
  dragasani: Object.freeze({ lat: 44.6667, lon: 24.2667, radius: 50 }),
  babeni: Object.freeze({ lat: 44.95, lon: 24.2333, radius: 50 }),
  lahonda: Object.freeze({ lat: 37.32, lon: -122.28, radius: 50 }),
  lomamar: Object.freeze({ lat: 37.27, lon: -122.31, radius: 50 }),
  davenport: Object.freeze({ lat: 37.01, lon: -122.19, radius: 50 }),
  bonnydoon: Object.freeze({ lat: 37.09, lon: -122.15, radius: 50 }),
  ashta: Object.freeze({ lat: 16.94, lon: 74.41, radius: 50 }),
  palus: Object.freeze({ lat: 17.08, lon: 74.46, radius: 50 }),
  kundal: Object.freeze({ lat: 17.02, lon: 74.57, radius: 50 }),
  kavthemahankal: Object.freeze({ lat: 17.03, lon: 74.87, radius: 50 }),
  berriane: Object.freeze({ lat: 32.85, lon: 3.75, radius: 50 }),
  guerrara: Object.freeze({ lat: 32.78, lon: 4.5, radius: 50 }),
  zelfana: Object.freeze({ lat: 32.42, lon: 4.23, radius: 50 }),
  bounoura: Object.freeze({ lat: 32.47, lon: 3.7, radius: 50 }),
  // Worldwide batch 57 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  horezu: Object.freeze({ lat: 45.15, lon: 23.98, radius: 50 }),
  govora: Object.freeze({ lat: 45.08, lon: 24.18, radius: 50 }),
  ocnelemari: Object.freeze({ lat: 45.08, lon: 24.3, radius: 50 }),
  berbesti: Object.freeze({ lat: 44.98, lon: 23.87, radius: 50 }),
  felton: Object.freeze({ lat: 37.05, lon: -122.07, radius: 50 }),
  benlomond: Object.freeze({ lat: 37.09, lon: -122.09, radius: 50 }),
  bouldercreek: Object.freeze({ lat: 37.13, lon: -122.12, radius: 50 }),
  brookdale: Object.freeze({ lat: 37.11, lon: -122.11, radius: 50 }),
  kadegaon: Object.freeze({ lat: 17.3, lon: 74.32, radius: 50 }),
  khanapur: Object.freeze({ lat: 17.25, lon: 74.72, radius: 50 }),
  atpadi: Object.freeze({ lat: 17.42, lon: 74.95, radius: 50 }),
  kupwad: Object.freeze({ lat: 16.83, lon: 74.58, radius: 50 }),
  elatteuf: Object.freeze({ lat: 32.48, lon: 3.65, radius: 50 }),
  dayabendahoua: Object.freeze({ lat: 32.65, lon: 3.78, radius: 50 }),
  sebseb: Object.freeze({ lat: 32.08, lon: 3.77, radius: 50 }),
  elmansoura: Object.freeze({ lat: 32.62, lon: 3.68, radius: 50 }),
  // Worldwide batch 58 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  balcesti: Object.freeze({ lat: 44.62, lon: 24.05, radius: 50 }),
  francesti: Object.freeze({ lat: 44.88, lon: 24.12, radius: 50 }),
  zatreni: Object.freeze({ lat: 44.68, lon: 23.82, radius: 50 }),
  livezi: Object.freeze({ lat: 45.08, lon: 23.82, radius: 50 }),
  lompico: Object.freeze({ lat: 37.09, lon: -122.06, radius: 50 }),
  zayante: Object.freeze({ lat: 37.06, lon: -122.03, radius: 50 }),
  mounthermon: Object.freeze({ lat: 37.05, lon: -122.06, radius: 50 }),
  scottsvalley: Object.freeze({ lat: 37.05, lon: -122.01, radius: 50 }),
  jath: Object.freeze({ lat: 17.05, lon: 75.22, radius: 50 }),
  kavatheekand: Object.freeze({ lat: 16.95, lon: 74.75, radius: 50 }),
  budhgaon: Object.freeze({ lat: 16.83, lon: 74.55, radius: 50 }),
  nandre: Object.freeze({ lat: 16.92, lon: 74.55, radius: 50 }),
  hassilefhal: Object.freeze({ lat: 29.72, lon: 2.87, radius: 50 }),
  ouednechou: Object.freeze({ lat: 32.58, lon: 3.78, radius: 50 }),
  beniisguen: Object.freeze({ lat: 32.49, lon: 3.69, radius: 50 }),
  melika: Object.freeze({ lat: 32.47, lon: 3.67, radius: 50 }),
  // Worldwide batch 59 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pausesti: Object.freeze({ lat: 45.08, lon: 24.32, radius: 50 }),
  vaideeni: Object.freeze({ lat: 45.08, lon: 23.98, radius: 50 }),
  slatioara: Object.freeze({ lat: 45.02, lon: 23.9, radius: 50 }),
  alunu: Object.freeze({ lat: 44.92, lon: 23.78, radius: 50 }),
  soquel: Object.freeze({ lat: 36.99, lon: -121.95, radius: 50 }),
  aptos: Object.freeze({ lat: 36.98, lon: -121.9, radius: 50 }),
  capitola: Object.freeze({ lat: 36.97, lon: -121.95, radius: 50 }),
  freedom: Object.freeze({ lat: 36.93, lon: -121.77, radius: 50 }),
  arag: Object.freeze({ lat: 16.92, lon: 74.7, radius: 50 }),
  haripur: Object.freeze({ lat: 17.02, lon: 74.55, radius: 50 }),
  samdoli: Object.freeze({ lat: 16.9, lon: 74.58, radius: 50 }),
  ankalkhop: Object.freeze({ lat: 16.95, lon: 74.68, radius: 50 }),
  noumerate: Object.freeze({ lat: 32.47, lon: 3.85, radius: 50 }),
  bouhraoua: Object.freeze({ lat: 32.52, lon: 3.7, radius: 50 }),
  charouine: Object.freeze({ lat: 29.05, lon: 0.28, radius: 50 }),
  aougrout: Object.freeze({ lat: 29.02, lon: 0.33, radius: 50 }),
  // Worldwide batch 60 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  mihaesti: Object.freeze({ lat: 44.98, lon: 24.25, radius: 50 }),
  danicei: Object.freeze({ lat: 44.95, lon: 24.18, radius: 50 }),
  golesti: Object.freeze({ lat: 44.95, lon: 24.45, radius: 50 }),
  bunesti: Object.freeze({ lat: 44.85, lon: 24.32, radius: 50 }),
  watsonville: Object.freeze({ lat: 36.91, lon: -121.76, radius: 50 }),
  corralitos: Object.freeze({ lat: 37.0, lon: -121.8, radius: 50 }),
  laselvabeach: Object.freeze({ lat: 36.93, lon: -121.85, radius: 50 }),
  riodelmar: Object.freeze({ lat: 36.95, lon: -121.88, radius: 50 }),
  umadi: Object.freeze({ lat: 16.95, lon: 74.85, radius: 50 }),
  dhalgaon: Object.freeze({ lat: 16.88, lon: 74.9, radius: 50 }),
  nagaj: Object.freeze({ lat: 16.98, lon: 74.8, radius: 50 }),
  sonyal: Object.freeze({ lat: 16.85, lon: 74.75, radius: 50 }),
  tamentit: Object.freeze({ lat: 27.82, lon: -0.28, radius: 50 }),
  ksarkaddour: Object.freeze({ lat: 27.9, lon: -0.2, radius: 50 }),
  ouledsaid: Object.freeze({ lat: 27.95, lon: -0.25, radius: 50 }),
  tanezrouft: Object.freeze({ lat: 25.5, lon: 0.5, radius: 50 }),
  // Worldwide batch 61 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pietrari: Object.freeze({ lat: 45.13, lon: 24.12, radius: 50 }),
  barbatesti: Object.freeze({ lat: 45.12, lon: 24.03, radius: 50 }),
  costesti: Object.freeze({ lat: 45.18, lon: 24.03, radius: 50 }),
  olanu: Object.freeze({ lat: 44.75, lon: 24.23, radius: 50 }),
  mosslanding: Object.freeze({ lat: 36.8, lon: -121.79, radius: 50 }),
  castroville: Object.freeze({ lat: 36.76, lon: -121.76, radius: 50 }),
  prunedale: Object.freeze({ lat: 36.79, lon: -121.66, radius: 50 }),
  aromas: Object.freeze({ lat: 36.89, lon: -121.63, radius: 50 }),
  nipani: Object.freeze({ lat: 16.4, lon: 74.38, radius: 50 }),
  chikodi: Object.freeze({ lat: 16.43, lon: 74.58, radius: 50 }),
  athani: Object.freeze({ lat: 16.72, lon: 75.07, radius: 50 }),
  gokak: Object.freeze({ lat: 16.17, lon: 74.83, radius: 50 }),
  kidal: Object.freeze({ lat: 18.44, lon: 1.41, radius: 50 }),
  gao: Object.freeze({ lat: 16.27, lon: -0.04, radius: 50 }),
  timbuktu: Object.freeze({ lat: 16.77, lon: -3.01, radius: 50 }),
  menaka: Object.freeze({ lat: 15.92, lon: 2.4, radius: 50 }),
  // Worldwide batch 62 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  scornicesti: Object.freeze({ lat: 44.58, lon: 24.55, radius: 50 }),
  caracal: Object.freeze({ lat: 44.11, lon: 24.35, radius: 50 }),
  corabia: Object.freeze({ lat: 43.77, lon: 24.5, radius: 50 }),
  bals: Object.freeze({ lat: 44.35, lon: 24.1, radius: 50 }),
  seaside: Object.freeze({ lat: 36.61, lon: -121.85, radius: 50 }),
  marina: Object.freeze({ lat: 36.68, lon: -121.8, radius: 50 }),
  gonzales: Object.freeze({ lat: 36.51, lon: -121.44, radius: 50 }),
  soledad: Object.freeze({ lat: 36.42, lon: -121.33, radius: 50 }),
  dharwad: Object.freeze({ lat: 15.46, lon: 75.01, radius: 50 }),
  gadag: Object.freeze({ lat: 15.43, lon: 75.63, radius: 50 }),
  haveri: Object.freeze({ lat: 14.8, lon: 75.4, radius: 50 }),
  ranebennuru: Object.freeze({ lat: 14.62, lon: 75.62, radius: 50 }),
  segou: Object.freeze({ lat: 13.43, lon: -6.27, radius: 50 }),
  sikasso: Object.freeze({ lat: 11.32, lon: -5.67, radius: 50 }),
  kayes: Object.freeze({ lat: 14.45, lon: -11.44, radius: 50 }),
  mopti: Object.freeze({ lat: 14.49, lon: -4.2, radius: 50 }),
  // Worldwide batch 63 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  filiasi: Object.freeze({ lat: 44.55, lon: 23.52, radius: 50 }),
  bailesti: Object.freeze({ lat: 44.03, lon: 23.35, radius: 50 }),
  calafat: Object.freeze({ lat: 43.99, lon: 22.94, radius: 50 }),
  segarcea: Object.freeze({ lat: 44.09, lon: 23.75, radius: 50 }),
  kingcity: Object.freeze({ lat: 36.21, lon: -121.13, radius: 50 }),
  greenfield: Object.freeze({ lat: 36.32, lon: -121.24, radius: 50 }),
  sanardo: Object.freeze({ lat: 36.02, lon: -120.91, radius: 50 }),
  bradley: Object.freeze({ lat: 35.86, lon: -120.83, radius: 50 }),
  bagalkot: Object.freeze({ lat: 16.18, lon: 75.7, radius: 50 }),
  vijayapura: Object.freeze({ lat: 16.83, lon: 75.71, radius: 50 }),
  bidar: Object.freeze({ lat: 17.91, lon: 77.52, radius: 50 }),
  kalaburagi: Object.freeze({ lat: 17.33, lon: 76.83, radius: 50 }),
  koutiala: Object.freeze({ lat: 12.39, lon: -5.47, radius: 50 }),
  bougouni: Object.freeze({ lat: 11.42, lon: -7.49, radius: 50 }),
  kita: Object.freeze({ lat: 13.04, lon: -9.49, radius: 50 }),
  fana: Object.freeze({ lat: 12.79, lon: -7.41, radius: 50 }),
  // Worldwide batch 64 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  strehaia: Object.freeze({ lat: 44.63, lon: 23.19, radius: 50 }),
  vanjumare: Object.freeze({ lat: 44.43, lon: 22.85, radius: 50 }),
  orsova: Object.freeze({ lat: 44.72, lon: 22.4, radius: 50 }),
  baiadearama: Object.freeze({ lat: 44.99, lon: 22.85, radius: 50 }),
  sanmiguel: Object.freeze({ lat: 35.74, lon: -120.7, radius: 50 }),
  pasorobles: Object.freeze({ lat: 35.64, lon: -120.69, radius: 50 }),
  atascadero: Object.freeze({ lat: 35.49, lon: -120.67, radius: 50 }),
  templeton: Object.freeze({ lat: 35.55, lon: -120.71, radius: 50 }),
  raichur: Object.freeze({ lat: 16.21, lon: 77.36, radius: 50 }),
  yadgir: Object.freeze({ lat: 16.77, lon: 77.14, radius: 50 }),
  koppal: Object.freeze({ lat: 15.35, lon: 76.15, radius: 50 }),
  gangavathi: Object.freeze({ lat: 15.43, lon: 76.53, radius: 50 }),
  bafoulabe: Object.freeze({ lat: 13.81, lon: -10.83, radius: 50 }),
  diema: Object.freeze({ lat: 14.53, lon: -9.2, radius: 50 }),
  nioro: Object.freeze({ lat: 15.23, lon: -9.59, radius: 50 }),
  yelimane: Object.freeze({ lat: 15.12, lon: -10.57, radius: 50 }),
  // Worldwide batch 65 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  drobetaturnuseverin: Object.freeze({ lat: 44.63, lon: 22.66, radius: 50 }),
  caransebes: Object.freeze({ lat: 45.42, lon: 22.22, radius: 50 }),
  anina: Object.freeze({ lat: 45.09, lon: 21.85, radius: 50 }),
  oravita: Object.freeze({ lat: 45.03, lon: 21.69, radius: 50 }),
  sanluisobispo: Object.freeze({ lat: 35.27, lon: -120.66, radius: 50 }),
  morrobay: Object.freeze({ lat: 35.37, lon: -120.85, radius: 50 }),
  pismobeach: Object.freeze({ lat: 35.14, lon: -120.64, radius: 50 }),
  arroyogrande: Object.freeze({ lat: 35.12, lon: -120.59, radius: 50 }),
  davanagere: Object.freeze({ lat: 14.46, lon: 75.92, radius: 50 }),
  shivamogga: Object.freeze({ lat: 13.93, lon: 75.57, radius: 50 }),
  hassan: Object.freeze({ lat: 13.01, lon: 76.1, radius: 50 }),
  tumakuru: Object.freeze({ lat: 13.34, lon: 77.1, radius: 50 }),
  bandiagara: Object.freeze({ lat: 14.35, lon: -3.61, radius: 50 }),
  djenne: Object.freeze({ lat: 13.91, lon: -4.55, radius: 50 }),
  markala: Object.freeze({ lat: 13.7, lon: -6.07, radius: 50 }),
  niono: Object.freeze({ lat: 14.25, lon: -5.99, radius: 50 }),
  // Worldwide batch 66 (2026-12-12, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  vrsac: Object.freeze({ lat: 45.12, lon: 21.3, radius: 50 }),
  pancevo: Object.freeze({ lat: 44.87, lon: 20.64, radius: 50 }),
  zrenjanin: Object.freeze({ lat: 45.38, lon: 20.39, radius: 50 }),
  kikinda: Object.freeze({ lat: 45.83, lon: 20.46, radius: 50 }),
  santamaria: Object.freeze({ lat: 34.95, lon: -120.44, radius: 50 }),
  nipomo: Object.freeze({ lat: 35.04, lon: -120.47, radius: 50 }),
  guadalupe: Object.freeze({ lat: 34.97, lon: -120.57, radius: 50 }),
  buellton: Object.freeze({ lat: 34.61, lon: -120.19, radius: 50 }),
  mandya: Object.freeze({ lat: 12.52, lon: 76.9, radius: 50 }),
  ramanagara: Object.freeze({ lat: 12.72, lon: 77.28, radius: 50 }),
  chamarajanagar: Object.freeze({ lat: 11.92, lon: 76.94, radius: 50 }),
  madikeri: Object.freeze({ lat: 12.42, lon: 75.74, radius: 50 }),
  bla: Object.freeze({ lat: 12.94, lon: -5.75, radius: 50 }),
  macina: Object.freeze({ lat: 13.97, lon: -5.35, radius: 50 }),
  koro: Object.freeze({ lat: 14.07, lon: -3.07, radius: 50 }),
  bankass: Object.freeze({ lat: 14.08, lon: -3.52, radius: 50 }),
  // Worldwide batch 67 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  subotica: Object.freeze({ lat: 46.1, lon: 19.66, radius: 50 }),
  novisad: Object.freeze({ lat: 45.27, lon: 19.83, radius: 50 }),
  sombor: Object.freeze({ lat: 45.77, lon: 19.11, radius: 50 }),
  leskovac: Object.freeze({ lat: 42.99, lon: 21.95, radius: 50 }),
  solvang: Object.freeze({ lat: 34.6, lon: -120.14, radius: 50 }),
  lompoc: Object.freeze({ lat: 34.64, lon: -120.46, radius: 50 }),
  groverbeach: Object.freeze({ lat: 35.12, lon: -120.62, radius: 50 }),
  santaynez: Object.freeze({ lat: 34.61, lon: -120.08, radius: 50 }),
  mangaluru: Object.freeze({ lat: 12.91, lon: 74.86, radius: 50 }),
  udupi: Object.freeze({ lat: 13.34, lon: 74.74, radius: 50 }),
  chikkamagaluru: Object.freeze({ lat: 13.32, lon: 75.77, radius: 50 }),
  sakleshpur: Object.freeze({ lat: 12.94, lon: 75.79, radius: 50 }),
  maradi: Object.freeze({ lat: 13.49, lon: 7.1, radius: 50 }),
  zinder: Object.freeze({ lat: 13.8, lon: 8.99, radius: 50 }),
  agadez: Object.freeze({ lat: 16.97, lon: 7.99, radius: 50 }),
  tahoua: Object.freeze({ lat: 14.89, lon: 5.27, radius: 50 }),
  // Worldwide batch 68 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  nis: Object.freeze({ lat: 43.32, lon: 21.9, radius: 50 }),
  kragujevac: Object.freeze({ lat: 44.01, lon: 20.92, radius: 50 }),
  cacak: Object.freeze({ lat: 43.89, lon: 20.35, radius: 50 }),
  kraljevo: Object.freeze({ lat: 43.72, lon: 20.69, radius: 50 }),
  santabarbara: Object.freeze({ lat: 34.42, lon: -119.7, radius: 50 }),
  goleta: Object.freeze({ lat: 34.44, lon: -119.83, radius: 50 }),
  carpinteria: Object.freeze({ lat: 34.4, lon: -119.52, radius: 50 }),
  ventura: Object.freeze({ lat: 34.27, lon: -119.29, radius: 50 }),
  kannur: Object.freeze({ lat: 11.87, lon: 75.37, radius: 50 }),
  kasaragod: Object.freeze({ lat: 12.5, lon: 74.99, radius: 50 }),
  alappuzha: Object.freeze({ lat: 9.5, lon: 76.34, radius: 50 }),
  kottayam: Object.freeze({ lat: 9.59, lon: 76.52, radius: 50 }),
  bobodioulasso: Object.freeze({ lat: 11.18, lon: -4.3, radius: 50 }),
  koudougou: Object.freeze({ lat: 12.25, lon: -2.36, radius: 50 }),
  banfora: Object.freeze({ lat: 10.63, lon: -4.75, radius: 50 }),
  ouahigouya: Object.freeze({ lat: 13.58, lon: -2.42, radius: 50 }),
  // Worldwide batch 69 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  smederevo: Object.freeze({ lat: 44.66, lon: 20.93, radius: 50 }),
  valjevo: Object.freeze({ lat: 44.27, lon: 19.88, radius: 50 }),
  sabac: Object.freeze({ lat: 44.75, lon: 19.69, radius: 50 }),
  uzice: Object.freeze({ lat: 43.86, lon: 19.84, radius: 50 }),
  camarillo: Object.freeze({ lat: 34.22, lon: -119.04, radius: 50 }),
  thousandoaks: Object.freeze({ lat: 34.17, lon: -118.84, radius: 50 }),
  simivalley: Object.freeze({ lat: 34.27, lon: -118.78, radius: 50 }),
  moorpark: Object.freeze({ lat: 34.29, lon: -118.88, radius: 50 }),
  malappuram: Object.freeze({ lat: 11.05, lon: 76.07, radius: 50 }),
  manjeri: Object.freeze({ lat: 11.12, lon: 76.12, radius: 50 }),
  perinthalmanna: Object.freeze({ lat: 10.98, lon: 76.23, radius: 50 }),
  tirur: Object.freeze({ lat: 10.91, lon: 75.92, radius: 50 }),
  kaya: Object.freeze({ lat: 13.09, lon: -1.08, radius: 50 }),
  tenkodogo: Object.freeze({ lat: 11.78, lon: -0.37, radius: 50 }),
  dedougou: Object.freeze({ lat: 12.46, lon: -3.46, radius: 50 }),
  gaoua: Object.freeze({ lat: 10.33, lon: -3.18, radius: 50 }),
  // Worldwide batch 70 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pirot: Object.freeze({ lat: 43.15, lon: 22.59, radius: 50 }),
  zajecar: Object.freeze({ lat: 43.9, lon: 22.26, radius: 50 }),
  vranje: Object.freeze({ lat: 42.55, lon: 21.9, radius: 50 }),
  novipazar: Object.freeze({ lat: 43.14, lon: 20.51, radius: 50 }),
  porthueneme: Object.freeze({ lat: 34.15, lon: -119.2, radius: 50 }),
  santapaula: Object.freeze({ lat: 34.35, lon: -119.06, radius: 50 }),
  fillmore: Object.freeze({ lat: 34.4, lon: -118.92, radius: 50 }),
  ojai: Object.freeze({ lat: 34.45, lon: -119.24, radius: 50 }),
  pathanamthitta: Object.freeze({ lat: 9.26, lon: 76.79, radius: 50 }),
  thodupuzha: Object.freeze({ lat: 9.9, lon: 76.72, radius: 50 }),
  aluva: Object.freeze({ lat: 10.11, lon: 76.36, radius: 50 }),
  chalakudy: Object.freeze({ lat: 10.31, lon: 76.33, radius: 50 }),
  koupela: Object.freeze({ lat: 12.18, lon: -0.36, radius: 50 }),
  fadangourma: Object.freeze({ lat: 12.06, lon: 0.36, radius: 50 }),
  po: Object.freeze({ lat: 11.17, lon: -1.15, radius: 50 }),
  diapaga: Object.freeze({ lat: 12.07, lon: 1.79, radius: 50 }),
  // Worldwide batch 71 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  jagodina: Object.freeze({ lat: 43.98, lon: 21.26, radius: 50 }),
  paracin: Object.freeze({ lat: 43.86, lon: 21.4, radius: 50 }),
  cuprija: Object.freeze({ lat: 43.93, lon: 21.37, radius: 50 }),
  pozarevac: Object.freeze({ lat: 44.62, lon: 21.19, radius: 50 }),
  santaclarita: Object.freeze({ lat: 34.44, lon: -118.61, radius: 50 }),
  victorville: Object.freeze({ lat: 34.54, lon: -117.29, radius: 50 }),
  barstow: Object.freeze({ lat: 34.9, lon: -117.02, radius: 50 }),
  ridgecrest: Object.freeze({ lat: 35.62, lon: -117.67, radius: 50 }),
  kalpetta: Object.freeze({ lat: 11.61, lon: 76.08, radius: 50 }),
  mananthavady: Object.freeze({ lat: 11.8, lon: 76.0, radius: 50 }),
  sultanbathery: Object.freeze({ lat: 11.67, lon: 76.27, radius: 50 }),
  nilambur: Object.freeze({ lat: 11.28, lon: 76.23, radius: 50 }),
  dori: Object.freeze({ lat: 14.03, lon: -0.03, radius: 50 }),
  djibo: Object.freeze({ lat: 14.1, lon: -1.63, radius: 50 }),
  kongoussi: Object.freeze({ lat: 13.33, lon: -1.53, radius: 50 }),
  ziniare: Object.freeze({ lat: 12.58, lon: -1.3, radius: 50 }),
  // Worldwide batch 72 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  loznica: Object.freeze({ lat: 44.53, lon: 19.22, radius: 50 }),
  bor: Object.freeze({ lat: 44.07, lon: 22.1, radius: 50 }),
  negotin: Object.freeze({ lat: 44.23, lon: 22.53, radius: 50 }),
  arandjelovac: Object.freeze({ lat: 44.31, lon: 20.56, radius: 50 }),
  hesperia: Object.freeze({ lat: 34.43, lon: -117.3, radius: 50 }),
  adelanto: Object.freeze({ lat: 34.58, lon: -117.43, radius: 50 }),
  applevalley: Object.freeze({ lat: 34.5, lon: -117.19, radius: 50 }),
  tehachapi: Object.freeze({ lat: 35.13, lon: -118.45, radius: 50 }),
  attingal: Object.freeze({ lat: 8.69, lon: 76.82, radius: 50 }),
  nedumangad: Object.freeze({ lat: 8.61, lon: 77.0, radius: 50 }),
  varkala: Object.freeze({ lat: 8.74, lon: 76.72, radius: 50 }),
  kayamkulam: Object.freeze({ lat: 9.18, lon: 76.5, radius: 50 }),
  thies: Object.freeze({ lat: 14.79, lon: -16.93, radius: 50 }),
  kaolack: Object.freeze({ lat: 14.17, lon: -16.07, radius: 50 }),
  saintlouis: Object.freeze({ lat: 16.02, lon: -16.49, radius: 50 }),
  ziguinchor: Object.freeze({ lat: 12.57, lon: -16.27, radius: 50 }),
  // Worldwide batch 73 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  bijeljina: Object.freeze({ lat: 44.76, lon: 19.22, radius: 50 }),
  doboj: Object.freeze({ lat: 44.73, lon: 18.09, radius: 50 }),
  prijedor: Object.freeze({ lat: 44.98, lon: 16.71, radius: 50 }),
  gradiska: Object.freeze({ lat: 45.14, lon: 17.25, radius: 50 }),
  delano: Object.freeze({ lat: 35.77, lon: -119.25, radius: 50 }),
  wasco: Object.freeze({ lat: 35.59, lon: -119.34, radius: 50 }),
  shafter: Object.freeze({ lat: 35.5, lon: -119.27, radius: 50 }),
  porterville: Object.freeze({ lat: 36.07, lon: -119.02, radius: 50 }),
  kottarakkara: Object.freeze({ lat: 9.0, lon: 76.77, radius: 50 }),
  punalur: Object.freeze({ lat: 9.01, lon: 77.09, radius: 50 }),
  chengannur: Object.freeze({ lat: 9.32, lon: 76.61, radius: 50 }),
  mavelikkara: Object.freeze({ lat: 9.25, lon: 76.54, radius: 50 }),
  tambacounda: Object.freeze({ lat: 13.77, lon: -13.67, radius: 50 }),
  kolda: Object.freeze({ lat: 12.89, lon: -14.94, radius: 50 }),
  matam: Object.freeze({ lat: 15.65, lon: -13.26, radius: 50 }),
  louga: Object.freeze({ lat: 15.62, lon: -16.22, radius: 50 }),
  // Worldwide batch 74 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  niksic: Object.freeze({ lat: 42.77, lon: 18.94, radius: 50 }),
  hercegnovi: Object.freeze({ lat: 42.45, lon: 18.53, radius: 50 }),
  tetovo: Object.freeze({ lat: 42.01, lon: 20.97, radius: 50 }),
  kumanovo: Object.freeze({ lat: 42.13, lon: 21.71, radius: 50 }),
  tulare: Object.freeze({ lat: 36.21, lon: -119.35, radius: 50 }),
  hanford: Object.freeze({ lat: 36.33, lon: -119.65, radius: 50 }),
  lemoore: Object.freeze({ lat: 36.3, lon: -119.78, radius: 50 }),
  corcoran: Object.freeze({ lat: 36.1, lon: -119.56, radius: 50 }),
  adoor: Object.freeze({ lat: 9.16, lon: 76.73, radius: 50 }),
  karunagappally: Object.freeze({ lat: 9.05, lon: 76.54, radius: 50 }),
  haripad: Object.freeze({ lat: 9.28, lon: 76.46, radius: 50 }),
  ambalappuzha: Object.freeze({ lat: 9.38, lon: 76.37, radius: 50 }),
  fatick: Object.freeze({ lat: 14.34, lon: -16.41, radius: 50 }),
  kaffrine: Object.freeze({ lat: 14.11, lon: -15.55, radius: 50 }),
  kedougou: Object.freeze({ lat: 12.56, lon: -12.17, radius: 50 }),
  sedhiou: Object.freeze({ lat: 12.71, lon: -15.56, radius: 50 }),
  // Worldwide batch 75 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  pljevlja: Object.freeze({ lat: 43.36, lon: 19.36, radius: 50 }),
  bijelopolje: Object.freeze({ lat: 43.04, lon: 19.74, radius: 50 }),
  berane: Object.freeze({ lat: 42.84, lon: 19.87, radius: 50 }),
  rozaje: Object.freeze({ lat: 42.84, lon: 20.17, radius: 50 }),
  farmersville: Object.freeze({ lat: 36.3, lon: -119.21, radius: 50 }),
  lindsay: Object.freeze({ lat: 36.2, lon: -119.09, radius: 50 }),
  dinuba: Object.freeze({ lat: 36.54, lon: -119.39, radius: 50 }),
  reedley: Object.freeze({ lat: 36.6, lon: -119.45, radius: 50 }),
  mavelikara: Object.freeze({ lat: 9.25, lon: 76.54, radius: 50 }),
  thiruvalla: Object.freeze({ lat: 9.38, lon: 76.57, radius: 50 }),
  changanassery: Object.freeze({ lat: 9.45, lon: 76.54, radius: 50 }),
  pandalam: Object.freeze({ lat: 9.23, lon: 76.68, radius: 50 }),
  velingara: Object.freeze({ lat: 13.15, lon: -14.11, radius: 50 }),
  linguere: Object.freeze({ lat: 15.39, lon: -15.12, radius: 50 }),
  podor: Object.freeze({ lat: 16.65, lon: -14.96, radius: 50 }),
  richardtoll: Object.freeze({ lat: 16.46, lon: -15.69, radius: 50 }),
  // Worldwide batch 76 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  prilep: Object.freeze({ lat: 41.35, lon: 21.55, radius: 50 }),
  strumica: Object.freeze({ lat: 41.44, lon: 22.64, radius: 50 }),
  veles: Object.freeze({ lat: 41.72, lon: 21.78, radius: 50 }),
  stip: Object.freeze({ lat: 41.75, lon: 22.19, radius: 50 }),
  selma: Object.freeze({ lat: 36.57, lon: -119.61, radius: 50 }),
  kingsburg: Object.freeze({ lat: 36.51, lon: -119.55, radius: 50 }),
  parlier: Object.freeze({ lat: 36.61, lon: -119.54, radius: 50 }),
  orangecove: Object.freeze({ lat: 36.62, lon: -119.31, radius: 50 }),
  ochira: Object.freeze({ lat: 9.14, lon: 76.52, radius: 50 }),
  sasthamcotta: Object.freeze({ lat: 9.04, lon: 76.63, radius: 50 }),
  kundara: Object.freeze({ lat: 8.96, lon: 76.67, radius: 50 }),
  chavara: Object.freeze({ lat: 8.99, lon: 76.53, radius: 50 }),
  diourbel: Object.freeze({ lat: 14.65, lon: -16.23, radius: 50 }),
  bambey: Object.freeze({ lat: 14.7, lon: -16.45, radius: 50 }),
  mbacke: Object.freeze({ lat: 14.8, lon: -15.91, radius: 50 }),
  dahra: Object.freeze({ lat: 15.35, lon: -15.48, radius: 50 }),
  // Worldwide batch 77 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  gostivar: Object.freeze({ lat: 41.8, lon: 20.91, radius: 50 }),
  kicevo: Object.freeze({ lat: 41.51, lon: 20.96, radius: 50 }),
  debar: Object.freeze({ lat: 41.52, lon: 20.53, radius: 50 }),
  struga: Object.freeze({ lat: 41.18, lon: 20.68, radius: 50 }),
  sanger: Object.freeze({ lat: 36.71, lon: -119.56, radius: 50 }),
  fowler: Object.freeze({ lat: 36.63, lon: -119.68, radius: 50 }),
  woodlake: Object.freeze({ lat: 36.41, lon: -119.1, radius: 50 }),
  cutler: Object.freeze({ lat: 36.52, lon: -119.28, radius: 50 }),
  kanjirappally: Object.freeze({ lat: 9.55, lon: 76.79, radius: 50 }),
  pala: Object.freeze({ lat: 9.71, lon: 76.68, radius: 50 }),
  vaikom: Object.freeze({ lat: 9.75, lon: 76.39, radius: 50 }),
  ettumanoor: Object.freeze({ lat: 9.67, lon: 76.56, radius: 50 }),
  touba: Object.freeze({ lat: 14.85, lon: -15.88, radius: 50 }),
  mbour: Object.freeze({ lat: 14.42, lon: -16.96, radius: 50 }),
  tivaouane: Object.freeze({ lat: 14.95, lon: -16.82, radius: 50 }),
  khombole: Object.freeze({ lat: 14.77, lon: -16.69, radius: 50 }),
  // Worldwide batch 78 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  resen: Object.freeze({ lat: 41.09, lon: 21.01, radius: 50 }),
  delcevo: Object.freeze({ lat: 41.97, lon: 22.77, radius: 50 }),
  berovo: Object.freeze({ lat: 41.71, lon: 22.85, radius: 50 }),
  vinica: Object.freeze({ lat: 41.88, lon: 22.51, radius: 50 }),
  pixley: Object.freeze({ lat: 35.97, lon: -119.29, radius: 50 }),
  earlimart: Object.freeze({ lat: 35.88, lon: -119.26, radius: 50 }),
  ducor: Object.freeze({ lat: 35.89, lon: -119.06, radius: 50 }),
  terrabella: Object.freeze({ lat: 35.96, lon: -119.05, radius: 50 }),
  erattupetta: Object.freeze({ lat: 9.69, lon: 76.78, radius: 50 }),
  ponkunnam: Object.freeze({ lat: 9.57, lon: 76.75, radius: 50 }),
  mundakayam: Object.freeze({ lat: 9.54, lon: 76.89, radius: 50 }),
  kumily: Object.freeze({ lat: 9.6, lon: 77.16, radius: 50 }),
  dagana: Object.freeze({ lat: 16.51, lon: -15.5, radius: 50 }),
  bakel: Object.freeze({ lat: 14.9, lon: -12.45, radius: 50 }),
  kidira: Object.freeze({ lat: 14.46, lon: -12.22, radius: 50 }),
  bignona: Object.freeze({ lat: 12.81, lon: -16.23, radius: 50 }),
  // Worldwide batch 79 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  kavadarci: Object.freeze({ lat: 41.43, lon: 22.01, radius: 50 }),
  gevgelija: Object.freeze({ lat: 41.14, lon: 22.5, radius: 50 }),
  negotino: Object.freeze({ lat: 41.48, lon: 22.09, radius: 50 }),
  radovis: Object.freeze({ lat: 41.64, lon: 22.46, radius: 50 }),
  mcfarland: Object.freeze({ lat: 35.68, lon: -119.23, radius: 50 }),
  arvin: Object.freeze({ lat: 35.21, lon: -118.83, radius: 50 }),
  lamont: Object.freeze({ lat: 35.26, lon: -118.91, radius: 50 }),
  buttonwillow: Object.freeze({ lat: 35.4, lon: -119.47, radius: 50 }),
  ranni: Object.freeze({ lat: 9.39, lon: 76.78, radius: 50 }),
  konni: Object.freeze({ lat: 9.23, lon: 76.85, radius: 50 }),
  kozhencherry: Object.freeze({ lat: 9.33, lon: 76.71, radius: 50 }),
  mallappally: Object.freeze({ lat: 9.47, lon: 76.66, radius: 50 }),
  koungheul: Object.freeze({ lat: 13.99, lon: -14.8, radius: 50 }),
  niorodurip: Object.freeze({ lat: 13.75, lon: -15.8, radius: 50 }),
  gossas: Object.freeze({ lat: 14.49, lon: -16.07, radius: 50 }),
  foundiougne: Object.freeze({ lat: 14.13, lon: -16.47, radius: 50 }),
  // Worldwide batch 80 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  probistip: Object.freeze({ lat: 42.0, lon: 22.18, radius: 50 }),
  kratovo: Object.freeze({ lat: 42.08, lon: 22.18, radius: 50 }),
  valandovo: Object.freeze({ lat: 41.32, lon: 22.56, radius: 50 }),
  bogdanci: Object.freeze({ lat: 41.2, lon: 22.57, radius: 50 }),
  taft: Object.freeze({ lat: 35.14, lon: -119.46, radius: 50 }),
  maricopa: Object.freeze({ lat: 35.06, lon: -119.4, radius: 50 }),
  mckittrick: Object.freeze({ lat: 35.29, lon: -119.62, radius: 50 }),
  losthills: Object.freeze({ lat: 35.62, lon: -119.69, radius: 50 }),
  pampady: Object.freeze({ lat: 9.57, lon: 76.66, radius: 50 }),
  manarcad: Object.freeze({ lat: 9.56, lon: 76.51, radius: 50 }),
  ayarkunnam: Object.freeze({ lat: 9.63, lon: 76.57, radius: 50 }),
  kidangoor: Object.freeze({ lat: 9.69, lon: 76.6, radius: 50 }),
  ourossogui: Object.freeze({ lat: 15.6, lon: -13.32, radius: 50 }),
  kanel: Object.freeze({ lat: 15.49, lon: -13.18, radius: 50 }),
  ranerou: Object.freeze({ lat: 15.3, lon: -13.96, radius: 50 }),
  ndioum: Object.freeze({ lat: 16.51, lon: -14.64, radius: 50 }),
  // Worldwide batch 81 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  krivapalanka: Object.freeze({ lat: 42.2, lon: 22.33, radius: 50 }),
  svetnikole: Object.freeze({ lat: 41.87, lon: 21.94, radius: 50 }),
  makedonskibrod: Object.freeze({ lat: 41.51, lon: 21.22, radius: 50 }),
  krusevo: Object.freeze({ lat: 41.37, lon: 21.25, radius: 50 }),
  oildale: Object.freeze({ lat: 35.41, lon: -119.02, radius: 50 }),
  weedpatch: Object.freeze({ lat: 35.25, lon: -118.92, radius: 50 }),
  mojave: Object.freeze({ lat: 35.05, lon: -118.18, radius: 50 }),
  californiacity: Object.freeze({ lat: 35.13, lon: -117.99, radius: 50 }),
  kaduthuruthy: Object.freeze({ lat: 9.75, lon: 76.54, radius: 50 }),
  kuravilangad: Object.freeze({ lat: 9.72, lon: 76.57, radius: 50 }),
  ramapuram: Object.freeze({ lat: 9.72, lon: 76.68, radius: 50 }),
  thalayolaparambu: Object.freeze({ lat: 9.83, lon: 76.47, radius: 50 }),
  saraya: Object.freeze({ lat: 12.83, lon: -11.75, radius: 50 }),
  goudomp: Object.freeze({ lat: 12.53, lon: -15.72, radius: 50 }),
  bounkiling: Object.freeze({ lat: 12.99, lon: -15.87, radius: 50 }),
  koussanar: Object.freeze({ lat: 13.88, lon: -14.42, radius: 50 }),
  // Worldwide batch 82 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  kocani: Object.freeze({ lat: 41.92, lon: 22.41, radius: 50 }),
  pehcevo: Object.freeze({ lat: 41.76, lon: 22.88, radius: 50 }),
  demirhisar: Object.freeze({ lat: 41.22, lon: 21.2, radius: 50 }),
  dojran: Object.freeze({ lat: 41.18, lon: 22.72, radius: 50 }),
  rosamond: Object.freeze({ lat: 34.86, lon: -118.16, radius: 50 }),
  boron: Object.freeze({ lat: 35.0, lon: -117.65, radius: 50 }),
  lakeisabella: Object.freeze({ lat: 35.62, lon: -118.47, radius: 50 }),
  kernville: Object.freeze({ lat: 35.75, lon: -118.42, radius: 50 }),
  uzhavoor: Object.freeze({ lat: 9.83, lon: 76.65, radius: 50 }),
  erumely: Object.freeze({ lat: 9.5, lon: 76.84, radius: 50 }),
  kattappana: Object.freeze({ lat: 9.75, lon: 77.12, radius: 50 }),
  adimali: Object.freeze({ lat: 10.01, lon: 76.95, radius: 50 }),
  rufisque: Object.freeze({ lat: 14.72, lon: -17.27, radius: 50 }),
  bargny: Object.freeze({ lat: 14.69, lon: -17.23, radius: 50 }),
  joalfadiouth: Object.freeze({ lat: 14.16, lon: -16.83, radius: 50 }),
  kebemer: Object.freeze({ lat: 15.37, lon: -16.45, radius: 50 }),
  // Worldwide batch 83 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  demirkapija: Object.freeze({ lat: 41.41, lon: 22.24, radius: 50 }),
  vasilevo: Object.freeze({ lat: 41.51, lon: 22.63, radius: 50 }),
  novoselo: Object.freeze({ lat: 41.42, lon: 22.88, radius: 50 }),
  mogila: Object.freeze({ lat: 41.11, lon: 21.42, radius: 50 }),
  bishop: Object.freeze({ lat: 37.36, lon: -118.4, radius: 50 }),
  bigpine: Object.freeze({ lat: 37.16, lon: -118.29, radius: 50 }),
  independence: Object.freeze({ lat: 36.8, lon: -118.2, radius: 50 }),
  lonepine: Object.freeze({ lat: 36.61, lon: -118.06, radius: 50 }),
  munnar: Object.freeze({ lat: 10.09, lon: 77.06, radius: 50 }),
  devikulam: Object.freeze({ lat: 10.06, lon: 77.11, radius: 50 }),
  nedumkandam: Object.freeze({ lat: 9.84, lon: 77.15, radius: 50 }),
  vandiperiyar: Object.freeze({ lat: 9.57, lon: 77.09, radius: 50 }),
  sokone: Object.freeze({ lat: 13.88, lon: -16.37, radius: 50 }),
  passy: Object.freeze({ lat: 13.85, lon: -16.28, radius: 50 }),
  malemhodar: Object.freeze({ lat: 13.98, lon: -15.75, radius: 50 }),
  birkelane: Object.freeze({ lat: 14.12, lon: -15.75, radius: 50 }),
  // Worldwide batch 84 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  rosoman: Object.freeze({ lat: 41.55, lon: 22.23, radius: 50 }),
  gradsko: Object.freeze({ lat: 41.57, lon: 21.86, radius: 50 }),
  karbinci: Object.freeze({ lat: 41.85, lon: 22.22, radius: 50 }),
  lozovo: Object.freeze({ lat: 41.76, lon: 21.91, radius: 50 }),
  leevining: Object.freeze({ lat: 37.96, lon: -119.12, radius: 50 }),
  mammothlakes: Object.freeze({ lat: 37.65, lon: -118.97, radius: 50 }),
  bridgeport: Object.freeze({ lat: 38.26, lon: -119.23, radius: 50 }),
  junelake: Object.freeze({ lat: 37.78, lon: -119.08, radius: 50 }),
  peerumade: Object.freeze({ lat: 9.57, lon: 77.03, radius: 50 }),
  rajakkad: Object.freeze({ lat: 9.95, lon: 77.1, radius: 50 }),
  santhanpara: Object.freeze({ lat: 9.98, lon: 77.2, radius: 50 }),
  udumbanchola: Object.freeze({ lat: 9.85, lon: 77.18, radius: 50 }),
  goudiry: Object.freeze({ lat: 14.18, lon: -12.72, radius: 50 }),
  koumpentoum: Object.freeze({ lat: 13.98, lon: -14.55, radius: 50 }),
  medinayorofoulah: Object.freeze({ lat: 12.83, lon: -14.72, radius: 50 }),
  thilogne: Object.freeze({ lat: 15.97, lon: -13.58, radius: 50 }),
  // Worldwide batch 85 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  bosilovo: Object.freeze({ lat: 41.48, lon: 22.79, radius: 50 }),
  konce: Object.freeze({ lat: 41.51, lon: 22.41, radius: 50 }),
  zrnovci: Object.freeze({ lat: 41.85, lon: 22.44, radius: 50 }),
  vevcani: Object.freeze({ lat: 41.24, lon: 20.59, radius: 50 }),
  crowleylake: Object.freeze({ lat: 37.57, lon: -118.74, radius: 50 }),
  benton: Object.freeze({ lat: 37.82, lon: -118.48, radius: 50 }),
  keeler: Object.freeze({ lat: 36.49, lon: -117.88, radius: 50 }),
  olancha: Object.freeze({ lat: 36.29, lon: -118.01, radius: 50 }),
  marayoor: Object.freeze({ lat: 10.28, lon: 77.15, radius: 50 }),
  kanthalloor: Object.freeze({ lat: 10.21, lon: 77.19, radius: 50 }),
  chinnakanal: Object.freeze({ lat: 10.04, lon: 77.19, radius: 50 }),
  painavu: Object.freeze({ lat: 9.85, lon: 76.95, radius: 50 }),
  brikama: Object.freeze({ lat: 13.27, lon: -16.65, radius: 50 }),
  serekunda: Object.freeze({ lat: 13.44, lon: -16.68, radius: 50 }),
  farafenni: Object.freeze({ lat: 13.57, lon: -15.6, radius: 50 }),
  basse: Object.freeze({ lat: 13.31, lon: -14.22, radius: 50 }),
  // Worldwide batch 86 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  caska: Object.freeze({ lat: 41.67, lon: 21.67, radius: 50 }),
  dolneni: Object.freeze({ lat: 41.53, lon: 21.42, radius: 50 }),
  debarca: Object.freeze({ lat: 41.27, lon: 20.85, radius: 50 }),
  plasnica: Object.freeze({ lat: 41.47, lon: 21.2, radius: 50 }),
  tonopah: Object.freeze({ lat: 38.07, lon: -117.23, radius: 50 }),
  beatty: Object.freeze({ lat: 36.91, lon: -116.76, radius: 50 }),
  goldfield: Object.freeze({ lat: 37.71, lon: -117.23, radius: 50 }),
  hawthorne: Object.freeze({ lat: 38.53, lon: -118.62, radius: 50 }),
  theni: Object.freeze({ lat: 10.01, lon: 77.48, radius: 50 }),
  bodinayakanur: Object.freeze({ lat: 10.01, lon: 77.35, radius: 50 }),
  cumbum: Object.freeze({ lat: 9.74, lon: 77.29, radius: 50 }),
  uthamapalayam: Object.freeze({ lat: 9.81, lon: 77.33, radius: 50 }),
  bissau: Object.freeze({ lat: 11.86, lon: -15.6, radius: 50 }),
  gabu: Object.freeze({ lat: 12.28, lon: -14.22, radius: 50 }),
  bafata: Object.freeze({ lat: 12.17, lon: -14.66, radius: 50 }),
  cacheu: Object.freeze({ lat: 12.27, lon: -16.17, radius: 50 }),
  // Worldwide batch 87 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  aracinovo: Object.freeze({ lat: 42.02, lon: 21.57, radius: 50 }),
  bogovinje: Object.freeze({ lat: 41.92, lon: 20.91, radius: 50 }),
  brvenica: Object.freeze({ lat: 41.96, lon: 21.07, radius: 50 }),
  ilinden: Object.freeze({ lat: 41.98, lon: 21.55, radius: 50 }),
  ely: Object.freeze({ lat: 39.25, lon: -114.89, radius: 50 }),
  pioche: Object.freeze({ lat: 37.93, lon: -114.45, radius: 50 }),
  caliente: Object.freeze({ lat: 37.61, lon: -114.51, radius: 50 }),
  winnemucca: Object.freeze({ lat: 40.97, lon: -117.74, radius: 50 }),
  periyakulam: Object.freeze({ lat: 10.12, lon: 77.55, radius: 50 }),
  chinnamanur: Object.freeze({ lat: 9.85, lon: 77.38, radius: 50 }),
  andipatti: Object.freeze({ lat: 9.99, lon: 77.63, radius: 50 }),
  palani: Object.freeze({ lat: 10.45, lon: 77.52, radius: 50 }),
  buba: Object.freeze({ lat: 11.59, lon: -15.0, radius: 50 }),
  catio: Object.freeze({ lat: 11.28, lon: -15.25, radius: 50 }),
  bolama: Object.freeze({ lat: 11.58, lon: -15.48, radius: 50 }),
  farim: Object.freeze({ lat: 12.48, lon: -15.22, radius: 50 }),
  // Worldwide batch 88 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  lipkovo: Object.freeze({ lat: 42.2, lon: 21.57, radius: 50 }),
  rankovce: Object.freeze({ lat: 42.17, lon: 22.1, radius: 50 }),
  jegunovce: Object.freeze({ lat: 42.05, lon: 21.08, radius: 50 }),
  zelino: Object.freeze({ lat: 41.95, lon: 21.05, radius: 50 }),
  elko: Object.freeze({ lat: 40.83, lon: -115.76, radius: 50 }),
  battlemountain: Object.freeze({ lat: 40.64, lon: -116.93, radius: 50 }),
  lovelock: Object.freeze({ lat: 40.18, lon: -118.47, radius: 50 }),
  fallon: Object.freeze({ lat: 39.47, lon: -118.78, radius: 50 }),
  kodaikanal: Object.freeze({ lat: 10.24, lon: 77.49, radius: 50 }),
  oddanchatram: Object.freeze({ lat: 10.49, lon: 77.75, radius: 50 }),
  vedasandur: Object.freeze({ lat: 10.53, lon: 77.95, radius: 50 }),
  nilakottai: Object.freeze({ lat: 10.17, lon: 77.83, radius: 50 }),
  mansoa: Object.freeze({ lat: 12.07, lon: -15.32, radius: 50 }),
  bissora: Object.freeze({ lat: 12.23, lon: -15.43, radius: 50 }),
  canchungo: Object.freeze({ lat: 12.08, lon: -16.03, radius: 50 }),
  saodomingos: Object.freeze({ lat: 12.4, lon: -16.2, radius: 50 }),
  // Worldwide batch 89 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  tearce: Object.freeze({ lat: 42.12, lon: 21.08, radius: 50 }),
  vrapciste: Object.freeze({ lat: 41.85, lon: 20.89, radius: 50 }),
  zelenikovo: Object.freeze({ lat: 41.87, lon: 21.6, radius: 50 }),
  petrovec: Object.freeze({ lat: 41.93, lon: 21.65, radius: 50 }),
  fernley: Object.freeze({ lat: 39.61, lon: -119.25, radius: 50 }),
  yerington: Object.freeze({ lat: 38.99, lon: -119.16, radius: 50 }),
  dayton: Object.freeze({ lat: 39.24, lon: -119.59, radius: 50 }),
  minden: Object.freeze({ lat: 38.95, lon: -119.76, radius: 50 }),
  batlagundu: Object.freeze({ lat: 10.17, lon: 77.77, radius: 50 }),
  usilampatti: Object.freeze({ lat: 9.97, lon: 77.8, radius: 50 }),
  melur: Object.freeze({ lat: 10.03, lon: 78.34, radius: 50 }),
  karaikudi: Object.freeze({ lat: 10.07, lon: 78.78, radius: 50 }),
  bubaque: Object.freeze({ lat: 11.28, lon: -15.83, radius: 50 }),
  quinhamel: Object.freeze({ lat: 11.86, lon: -15.83, radius: 50 }),
  nhacra: Object.freeze({ lat: 12.02, lon: -15.71, radius: 50 }),
  pirada: Object.freeze({ lat: 12.38, lon: -14.15, radius: 50 }),
  // Worldwide batch 90 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  sopiste: Object.freeze({ lat: 41.93, lon: 21.37, radius: 50 }),
  studenicani: Object.freeze({ lat: 41.92, lon: 21.52, radius: 50 }),
  saraj: Object.freeze({ lat: 42.01, lon: 21.32, radius: 50 }),
  krivogastani: Object.freeze({ lat: 41.3, lon: 21.33, radius: 50 }),
  gardnerville: Object.freeze({ lat: 38.94, lon: -119.74, radius: 50 }),
  silversprings: Object.freeze({ lat: 39.42, lon: -119.22, radius: 50 }),
  pahrump: Object.freeze({ lat: 36.21, lon: -115.98, radius: 50 }),
  mesquite: Object.freeze({ lat: 36.81, lon: -114.07, radius: 50 }),
  devakottai: Object.freeze({ lat: 9.95, lon: 78.82, radius: 50 }),
  sivaganga: Object.freeze({ lat: 9.84, lon: 78.48, radius: 50 }),
  manamadurai: Object.freeze({ lat: 9.68, lon: 78.45, radius: 50 }),
  paramakudi: Object.freeze({ lat: 9.54, lon: 78.59, radius: 50 }),
  bambadinca: Object.freeze({ lat: 12.02, lon: -14.87, radius: 50 }),
  xitole: Object.freeze({ lat: 12.08, lon: -14.62, radius: 50 }),
  contuboel: Object.freeze({ lat: 12.37, lon: -14.57, radius: 50 }),
  sonaco: Object.freeze({ lat: 12.28, lon: -14.35, radius: 50 }),
  // Worldwide batch 91 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  staronagoricane: Object.freeze({ lat: 42.19, lon: 21.83, radius: 50 }),
  centarzupa: Object.freeze({ lat: 41.47, lon: 20.74, radius: 50 }),
  chuchersandevo: Object.freeze({ lat: 42.11, lon: 21.36, radius: 50 }),
  cesinovooblesevo: Object.freeze({ lat: 41.87, lon: 22.36, radius: 50 }),
  bouldercity: Object.freeze({ lat: 35.98, lon: -114.83, radius: 50 }),
  laughlin: Object.freeze({ lat: 35.17, lon: -114.57, radius: 50 }),
  westwendover: Object.freeze({ lat: 40.74, lon: -114.07, radius: 50 }),
  carlin: Object.freeze({ lat: 40.71, lon: -116.11, radius: 50 }),
  ramanathapuram: Object.freeze({ lat: 9.36, lon: 78.83, radius: 50 }),
  rameswaram: Object.freeze({ lat: 9.29, lon: 79.31, radius: 50 }),
  aruppukkottai: Object.freeze({ lat: 9.51, lon: 78.1, radius: 50 }),
  virudhunagar: Object.freeze({ lat: 9.59, lon: 77.96, radius: 50 }),
  bigene: Object.freeze({ lat: 12.45, lon: -15.53, radius: 50 }),
  ingore: Object.freeze({ lat: 12.32, lon: -15.75, radius: 50 }),
  quebo: Object.freeze({ lat: 11.4, lon: -14.33, radius: 50 }),
  cacine: Object.freeze({ lat: 11.09, lon: -15.09, radius: 50 }),
  // Worldwide batch 92 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  makedonskakamenica: Object.freeze({ lat: 42.01, lon: 22.59, radius: 50 }),
  karpos: Object.freeze({ lat: 42.01, lon: 21.4, radius: 50 }),
  aerodrom: Object.freeze({ lat: 41.98, lon: 21.46, radius: 50 }),
  butel: Object.freeze({ lat: 42.05, lon: 21.42, radius: 50 }),
  wells: Object.freeze({ lat: 41.11, lon: -114.97, radius: 50 }),
  jackpot: Object.freeze({ lat: 41.99, lon: -114.67, radius: 50 }),
  owyhee: Object.freeze({ lat: 41.94, lon: -116.18, radius: 50 }),
  mcdermitt: Object.freeze({ lat: 41.99, lon: -117.72, radius: 50 }),
  sattur: Object.freeze({ lat: 9.35, lon: 77.92, radius: 50 }),
  kovilpatti: Object.freeze({ lat: 9.17, lon: 77.87, radius: 50 }),
  rajapalayam: Object.freeze({ lat: 9.45, lon: 77.55, radius: 50 }),
  sankarankovil: Object.freeze({ lat: 9.17, lon: 77.54, radius: 50 }),
  bedanda: Object.freeze({ lat: 11.23, lon: -15.18, radius: 50 }),
  empada: Object.freeze({ lat: 11.55, lon: -15.4, radius: 50 }),
  tite: Object.freeze({ lat: 11.78, lon: -15.3, radius: 50 }),
  fulacunda: Object.freeze({ lat: 11.47, lon: -15.19, radius: 50 }),
  // Worldwide batch 93 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  gazibaba: Object.freeze({ lat: 42.0, lon: 21.47, radius: 50 }),
  gjorcepetrov: Object.freeze({ lat: 42.01, lon: 21.36, radius: 50 }),
  kiselavoda: Object.freeze({ lat: 41.99, lon: 21.44, radius: 50 }),
  sutoorizari: Object.freeze({ lat: 42.03, lon: 21.42, radius: 50 }),
  eureka: Object.freeze({ lat: 39.51, lon: -115.96, radius: 50 }),
  denio: Object.freeze({ lat: 41.98, lon: -118.64, radius: 50 }),
  gerlach: Object.freeze({ lat: 40.65, lon: -119.35, radius: 50 }),
  gabbs: Object.freeze({ lat: 38.86, lon: -117.93, radius: 50 }),
  tenkasi: Object.freeze({ lat: 8.96, lon: 77.31, radius: 50 }),
  thoothukudi: Object.freeze({ lat: 8.76, lon: 78.13, radius: 50 }),
  nagercoil: Object.freeze({ lat: 8.18, lon: 77.43, radius: 50 }),
  kanyakumari: Object.freeze({ lat: 8.09, lon: 77.55, radius: 50 }),
  bula: Object.freeze({ lat: 12.1, lon: -15.72, radius: 50 }),
  mansaba: Object.freeze({ lat: 12.27, lon: -15.72, radius: 50 }),
  pitche: Object.freeze({ lat: 12.33, lon: -13.96, radius: 50 }),
  varela: Object.freeze({ lat: 12.32, lon: -16.55, radius: 50 }),
  // Worldwide batch 94 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  centar: Object.freeze({ lat: 41.99, lon: 21.43, radius: 50 }),
  chair: Object.freeze({ lat: 42.01, lon: 21.44, radius: 50 }),
  radovish: Object.freeze({ lat: 41.64, lon: 22.46, radius: 50 }),
  kochani: Object.freeze({ lat: 41.92, lon: 22.41, radius: 50 }),
  searchlight: Object.freeze({ lat: 35.47, lon: -114.92, radius: 50 }),
  goodsprings: Object.freeze({ lat: 35.83, lon: -115.43, radius: 50 }),
  indiansprings: Object.freeze({ lat: 36.57, lon: -115.67, radius: 50 }),
  amargosavalley: Object.freeze({ lat: 36.65, lon: -116.4, radius: 50 }),
  marthandam: Object.freeze({ lat: 8.3, lon: 77.22, radius: 50 }),
  kulasekharam: Object.freeze({ lat: 8.36, lon: 77.29, radius: 50 }),
  kuzhithurai: Object.freeze({ lat: 8.32, lon: 77.19, radius: 50 }),
  colachel: Object.freeze({ lat: 8.17, lon: 77.26, radius: 50 }),
  safim: Object.freeze({ lat: 11.92, lon: -15.65, radius: 50 }),
  prabis: Object.freeze({ lat: 11.86, lon: -15.8, radius: 50 }),
  cosse: Object.freeze({ lat: 12.28, lon: -15.87, radius: 50 }),
  encheia: Object.freeze({ lat: 12.42, lon: -15.83, radius: 50 }),
  // Worldwide batch 95 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  drugovo: Object.freeze({ lat: 41.48, lon: 20.94, radius: 50 }),
  mavrovo: Object.freeze({ lat: 41.65, lon: 20.83, radius: 50 }),
  zajas: Object.freeze({ lat: 41.55, lon: 20.93, radius: 50 }),
  durres: Object.freeze({ lat: 41.32, lon: 19.45, radius: 50 }),
  alamo: Object.freeze({ lat: 37.36, lon: -115.16, radius: 50 }),
  bluediamond: Object.freeze({ lat: 36.05, lon: -115.41, radius: 50 }),
  jean: Object.freeze({ lat: 35.78, lon: -115.33, radius: 50 }),
  overton: Object.freeze({ lat: 36.54, lon: -114.45, radius: 50 }),
  thuckalay: Object.freeze({ lat: 8.13, lon: 77.33, radius: 50 }),
  karungal: Object.freeze({ lat: 8.15, lon: 77.18, radius: 50 }),
  suchindram: Object.freeze({ lat: 8.16, lon: 77.46, radius: 50 }),
  aralvaimozhi: Object.freeze({ lat: 8.25, lon: 77.55, radius: 50 }),
  kindia: Object.freeze({ lat: 10.06, lon: -12.87, radius: 50 }),
  labe: Object.freeze({ lat: 11.32, lon: -12.28, radius: 50 }),
  mamou: Object.freeze({ lat: 10.38, lon: -12.09, radius: 50 }),
  kankan: Object.freeze({ lat: 10.38, lon: -9.3, radius: 50 }),
  // Worldwide batch 96 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  shkoder: Object.freeze({ lat: 42.07, lon: 19.51, radius: 50 }),
  vlore: Object.freeze({ lat: 40.47, lon: 19.49, radius: 50 }),
  elbasan: Object.freeze({ lat: 41.11, lon: 20.08, radius: 50 }),
  korce: Object.freeze({ lat: 40.62, lon: 20.78, radius: 50 }),
  logandale: Object.freeze({ lat: 36.61, lon: -114.48, radius: 50 }),
  moapa: Object.freeze({ lat: 36.68, lon: -114.62, radius: 50 }),
  panaca: Object.freeze({ lat: 37.79, lon: -114.39, radius: 50 }),
  rachel: Object.freeze({ lat: 37.65, lon: -115.75, radius: 50 }),
  thiruvattar: Object.freeze({ lat: 8.33, lon: 77.28, radius: 50 }),
  palliyadi: Object.freeze({ lat: 8.24, lon: 77.21, radius: 50 }),
  eraniel: Object.freeze({ lat: 8.2, lon: 77.31, radius: 50 }),
  kottaram: Object.freeze({ lat: 8.13, lon: 77.51, radius: 50 }),
  nzerekore: Object.freeze({ lat: 7.76, lon: -8.82, radius: 50 }),
  gueckedou: Object.freeze({ lat: 8.57, lon: -10.13, radius: 50 }),
  macenta: Object.freeze({ lat: 8.54, lon: -9.47, radius: 50 }),
  kissidougou: Object.freeze({ lat: 9.18, lon: -10.11, radius: 50 }),
  // Worldwide batch 97 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  fier: Object.freeze({ lat: 40.72, lon: 19.56, radius: 50 }),
  berat: Object.freeze({ lat: 40.71, lon: 19.95, radius: 50 }),
  lushnje: Object.freeze({ lat: 40.94, lon: 19.7, radius: 50 }),
  pogradec: Object.freeze({ lat: 40.9, lon: 20.65, radius: 50 }),
  mina: Object.freeze({ lat: 38.39, lon: -118.11, radius: 50 }),
  schurz: Object.freeze({ lat: 38.95, lon: -118.82, radius: 50 }),
  primm: Object.freeze({ lat: 35.61, lon: -115.39, radius: 50 }),
  sandyvalley: Object.freeze({ lat: 35.79, lon: -115.61, radius: 50 }),
  boothapandi: Object.freeze({ lat: 8.31, lon: 77.45, radius: 50 }),
  thovalai: Object.freeze({ lat: 8.23, lon: 77.5, radius: 50 }),
  agastheeswaram: Object.freeze({ lat: 8.1, lon: 77.52, radius: 50 }),
  rajakkamangalam: Object.freeze({ lat: 8.12, lon: 77.36, radius: 50 }),
  faranah: Object.freeze({ lat: 10.04, lon: -10.74, radius: 50 }),
  dabola: Object.freeze({ lat: 10.75, lon: -11.12, radius: 50 }),
  dinguiraye: Object.freeze({ lat: 11.3, lon: -10.72, radius: 50 }),
  siguiri: Object.freeze({ lat: 11.42, lon: -9.17, radius: 50 }),
  // Worldwide batch 98 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  gjirokaster: Object.freeze({ lat: 40.08, lon: 20.14, radius: 50 }),
  sarande: Object.freeze({ lat: 39.88, lon: 20.01, radius: 50 }),
  kavaje: Object.freeze({ lat: 41.19, lon: 19.56, radius: 50 }),
  lezhe: Object.freeze({ lat: 41.78, lon: 19.64, radius: 50 }),
  goldpoint: Object.freeze({ lat: 37.35, lon: -117.36, radius: 50 }),
  silverpeak: Object.freeze({ lat: 37.75, lon: -117.63, radius: 50 }),
  dyer: Object.freeze({ lat: 37.66, lon: -118.01, radius: 50 }),
  crescentvalley: Object.freeze({ lat: 40.43, lon: -116.6, radius: 50 }),
  ambasamudram: Object.freeze({ lat: 8.71, lon: 77.45, radius: 50 }),
  cheranmahadevi: Object.freeze({ lat: 8.68, lon: 77.56, radius: 50 }),
  kalakkad: Object.freeze({ lat: 8.52, lon: 77.55, radius: 50 }),
  valliyur: Object.freeze({ lat: 8.37, lon: 77.61, radius: 50 }),
  kouroussa: Object.freeze({ lat: 10.65, lon: -9.88, radius: 50 }),
  kerouane: Object.freeze({ lat: 9.27, lon: -9.02, radius: 50 }),
  beyla: Object.freeze({ lat: 8.69, lon: -8.64, radius: 50 }),
  lola: Object.freeze({ lat: 7.8, lon: -8.52, radius: 50 }),
  // Worldwide batch 99 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  kukes: Object.freeze({ lat: 42.08, lon: 20.42, radius: 50 }),
  peshkopi: Object.freeze({ lat: 41.69, lon: 20.43, radius: 50 }),
  kruje: Object.freeze({ lat: 41.51, lon: 19.79, radius: 50 }),
  permet: Object.freeze({ lat: 40.23, lon: 20.35, radius: 50 }),
  duckwater: Object.freeze({ lat: 38.93, lon: -115.71, radius: 50 }),
  roundmountain: Object.freeze({ lat: 38.71, lon: -117.07, radius: 50 }),
  baker: Object.freeze({ lat: 39.01, lon: -114.13, radius: 50 }),
  lund: Object.freeze({ lat: 38.86, lon: -115.0, radius: 50 }),
  nanguneri: Object.freeze({ lat: 8.49, lon: 77.66, radius: 50 }),
  radhapuram: Object.freeze({ lat: 8.27, lon: 77.68, radius: 50 }),
  thisayanvilai: Object.freeze({ lat: 8.33, lon: 77.87, radius: 50 }),
  panagudi: Object.freeze({ lat: 8.32, lon: 77.58, radius: 50 }),
  boke: Object.freeze({ lat: 10.93, lon: -14.29, radius: 50 }),
  fria: Object.freeze({ lat: 10.37, lon: -13.54, radius: 50 }),
  pita: Object.freeze({ lat: 11.06, lon: -12.4, radius: 50 }),
  dalaba: Object.freeze({ lat: 10.7, lon: -12.25, radius: 50 }),
  // Worldwide batch 100 (2026-12-13, CCTV rolling programme):
  // 16 more world cities, same fixed 50 km circle.
  gramsh: Object.freeze({ lat: 40.87, lon: 20.18, radius: 50 }),
  librazhd: Object.freeze({ lat: 41.18, lon: 20.31, radius: 50 }),
  bulqize: Object.freeze({ lat: 41.49, lon: 20.22, radius: 50 }),
  burrel: Object.freeze({ lat: 41.61, lon: 20.01, radius: 50 }),
  nixon: Object.freeze({ lat: 39.84, lon: -119.37, radius: 50 }),
  wadsworth: Object.freeze({ lat: 39.63, lon: -119.29, radius: 50 }),
  stagecoach: Object.freeze({ lat: 39.38, lon: -119.37, radius: 50 }),
  virginiacity: Object.freeze({ lat: 39.31, lon: -119.65, radius: 50 }),
  alangulam: Object.freeze({ lat: 8.87, lon: 77.51, radius: 50 }),
  pavoorchatram: Object.freeze({ lat: 8.99, lon: 77.38, radius: 50 }),
  surandai: Object.freeze({ lat: 8.97, lon: 77.42, radius: 50 }),
  kadayam: Object.freeze({ lat: 8.83, lon: 77.35, radius: 50 }),
  koubia: Object.freeze({ lat: 11.58, lon: -11.93, radius: 50 }),
  lelouma: Object.freeze({ lat: 11.43, lon: -12.82, radius: 50 }),
  tougue: Object.freeze({ lat: 11.44, lon: -11.67, radius: 50 }),
  gaoual: Object.freeze({ lat: 11.75, lon: -13.2, radius: 50 }),
});

const WINDY_API_URL = 'https://api.windy.com/webcams/api/v3/webcams';
const WINDY_LIMIT = 50; // API maximum per page; also the pin/list cap.
// Hard cap on paging: offset must be <= this. It is far above any
// current region total (London ~874), so a real user paging through
// a region never hits it — it only stops absurd values.
const WINDY_MAX_OFFSET = 10000;
const WINDY_TIMEOUT_MS = 15000;

let cached = null;

async function loadList() {
  if (cached) return cached;
  const raw = await readFile(LIST_PATH, 'utf8');
  cached = JSON.parse(raw);
  return cached;
}

const asNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const asString = (value) =>
  typeof value === 'string' && value.length > 0 ? value : null;

/**
 * Map one raw Windy v3 webcam entry to the shape the panel consumes.
 * Defensive: the v3 JSON uses camelCase (webcamId, viewCount), but
 * accept snake_case too, and drop anything without a title or a
 * numeric position. Only `active` cameras are kept — the API returns
 * every status unless filtered. Returns null for unusable entries.
 */
export function mapWindyWebcam(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = entry.webcamId ?? entry.webcam_id;
  const title = asString(entry.title);
  if ((typeof id !== 'number' && typeof id !== 'string') || !title) return null;
  if (entry.status !== undefined && entry.status !== 'active') return null;
  const location = entry.location ?? {};
  const lat = asNumber(location.latitude ?? location.lat);
  const lon = asNumber(location.longitude ?? location.lon);
  if (lat === null || lon === null) return null;
  const images = entry.images ?? {};
  const current = images.current ?? {};
  const urls = entry.urls ?? {};
  return {
    id: String(id),
    title,
    city: asString(location.city) ?? '',
    country: asString(location.country) ?? '',
    lat,
    lon,
    imageUrl: asString(current.url ?? current.preview) ?? null,
    pageUrl: asString(urls.detail) ?? null,
  };
}

/** Map a raw Windy v3 list payload to { total, cameras }. */
export function mapWindyWebcams(payload) {
  if (!payload || typeof payload !== 'object') return { total: 0, cameras: [] };
  const raw = Array.isArray(payload.webcams) ? payload.webcams : [];
  const cameras = [];
  for (const entry of raw) {
    const cam = mapWindyWebcam(entry);
    if (cam) cameras.push(cam);
    if (cameras.length >= WINDY_LIMIT) break;
  }
  const total = asNumber(payload.total) ?? cameras.length;
  return { total, cameras };
}

async function fetchWindyRegion(regionKey, offset) {
  const key = process.env.WINDY_API_KEY;
  if (!key) return { error: 'windy_unavailable' };
  const region = WINDY_REGIONS[regionKey];
  const url =
    `${WINDY_API_URL}?nearby=${region.lat},${region.lon},${region.radius}` +
    `&limit=${WINDY_LIMIT}&offset=${offset}&lang=en&include=location,images,urls`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WINDY_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { 'x-windy-api-key': key },
      signal: controller.signal,
    });
    if (!response.ok) return { error: 'windy_unavailable' };
    const payload = await response.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return { error: 'windy_unavailable' };
    }
    const mapped = mapWindyWebcams(payload);
    // nextOffset is null on the last page (or when offset is already
    // past the total): the client uses it, not the camera count, to
    // decide whether more pages exist — mapping can drop entries, so
    // the shown count alone can never reach the total.
    const nextOffset =
      offset + WINDY_LIMIT < mapped.total ? offset + WINDY_LIMIT : null;
    return { ...mapped, offset, nextOffset };
  } catch {
    return { error: 'windy_unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parse the `offset` query param: a non-negative integer no greater
 * than WINDY_MAX_OFFSET. Absent means 0. Returns null when invalid.
 */
export function parseWindyOffset(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (!/^\d+$/.test(raw)) return null;
  const offset = Number(raw);
  if (!Number.isSafeInteger(offset) || offset > WINDY_MAX_OFFSET) return null;
  return offset;
}

export function osintWebcamsProxy() {
  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' });
    // The mount strips the /api/osint/webcams prefix from req.url, so
    // the base path arrives with no parts and /windy arrives as ['windy'].
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 0) {
      try {
        // Curated static list only: cacheable. The Windy route below
        // stays no-store because its image URLs are tokenised.
        const list = await loadList();
        const text = JSON.stringify(list);
        const etag = `W/"osint-webcams-${createHash('sha1').update(text).digest('hex')}"`;
        if (req.headers?.['if-none-match'] === etag) {
          res.writeHead(304, {
            ETag: etag,
            'Cache-Control': 'public, max-age=300',
          });
          return res.end();
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
          ETag: etag,
        });
        return res.end(text);
      } catch {
        return json(503, { error: 'webcams_unavailable' });
      }
    }
    if (parts.length === 1 && parts[0] === 'windy') {
      const region = url.searchParams.get('region');
      if (!region || !Object.hasOwn(WINDY_REGIONS, region)) {
        return json(400, { error: 'invalid_region' });
      }
      const offset = parseWindyOffset(url.searchParams.get('offset'));
      if (offset === null) {
        return json(400, { error: 'invalid_offset' });
      }
      const result = await fetchWindyRegion(region, offset);
      if (result.error) return json(503, { error: result.error });
      return json(200, {
        region,
        total: result.total,
        shown: result.cameras.length,
        offset: result.offset,
        nextOffset: result.nextOffset,
        cameras: result.cameras,
        fetchedAt: new Date().toISOString(),
      });
    }
    return json(404, { error: 'not_found' });
  }

  return {
    name: 'osint-webcams',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/webcams', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/webcams', handler);
    },
  };
}
