// Fix 5 (fly-to-region / fly-to-camera) and the Reading 47-vs-48 minor:
// the panel must render every camera the API returns, and selecting a
// region or clicking a camera row must announce a world-focus request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import {
  REGION_COORDS,
  createOsintWebcamsLayer,
  webcamCameraFocusTarget,
  webcamRegionFocusTarget,
} from './index.js';
import { WORLD_FOCUS_REQUEST_EVENT } from '../../worldFocus.js';

// Server-published region centres (server/providers/osint-webcams.js
// WINDY_REGIONS, pinned again by server/providers/osint-webcams.test.mjs).
// The client table must match them exactly, or the camera flies to the
// wrong place while the pins sit somewhere else.
const SERVER_REGION_COORDS = Object.freeze({
  london: { lat: 51.5074, lon: -0.1278 },
  reading: { lat: 51.4543, lon: -0.9781 },
  birmingham: { lat: 52.4862, lon: -1.8904 },
  manchester: { lat: 53.4808, lon: -2.2426 },
  leeds: { lat: 53.8008, lon: -1.5491 },
  liverpool: { lat: 53.4084, lon: -2.9916 },
  sheffield: { lat: 53.3811, lon: -1.4701 },
  newcastle: { lat: 54.9783, lon: -1.6178 },
  nottingham: { lat: 52.9548, lon: -1.1581 },
  leicester: { lat: 52.6348, lon: -1.1291 },
  bristol: { lat: 51.4545, lon: -2.5879 },
  cardiff: { lat: 51.4816, lon: -3.1791 },
  edinburgh: { lat: 55.9533, lon: -3.1883 },
  glasgow: { lat: 55.8642, lon: -4.2518 },
  aberdeen: { lat: 57.1497, lon: -2.0943 },
  belfast: { lat: 54.5973, lon: -5.9301 },
  southampton: { lat: 50.904, lon: -1.4044 },
  brighton: { lat: 50.8225, lon: -0.1372 },
  oxford: { lat: 51.752, lon: -1.2577 },
  cambridge: { lat: 52.2053, lon: 0.1218 },
  york: { lat: 53.959, lon: -1.0815 },
  exeter: { lat: 50.7184, lon: -3.5339 },
  plymouth: { lat: 50.3755, lon: -4.1427 },
  swansea: { lat: 51.6214, lon: -3.9436 },
  norwich: { lat: 52.6309, lon: 1.2974 },
  coventry: { lat: 52.4068, lon: -1.5197 },
  inverness: { lat: 57.4778, lon: -4.2247 },
  dundee: { lat: 56.462, lon: -2.9707 },
  derry: { lat: 54.9966, lon: -7.3086 },
  paris: { lat: 48.8566, lon: 2.3522 },
  berlin: { lat: 52.52, lon: 13.405 },
  amsterdam: { lat: 52.3676, lon: 4.9041 },
  newyork: { lat: 40.7128, lon: -74.006 },
  losangeles: { lat: 34.0522, lon: -118.2437 },
  toronto: { lat: 43.6532, lon: -79.3832 },
  tokyo: { lat: 35.6762, lon: 139.6503 },
  sydney: { lat: -33.8688, lon: 151.2093 },
  singapore: { lat: 1.3521, lon: 103.8198 },
  dubai: { lat: 25.2048, lon: 55.2708 },
  madrid: { lat: 40.4168, lon: -3.7038 },
  rome: { lat: 41.9028, lon: 12.4964 },
  dublin: { lat: 53.3498, lon: -6.2603 },
  vienna: { lat: 48.2082, lon: 16.3738 },
  prague: { lat: 50.0755, lon: 14.4378 },
  warsaw: { lat: 52.2297, lon: 21.0122 },
  chicago: { lat: 41.8781, lon: -87.6298 },
  miami: { lat: 25.7617, lon: -80.1918 },
  mexicocity: { lat: 19.4326, lon: -99.1332 },
  saopaulo: { lat: -23.5505, lon: -46.6333 },
  seoul: { lat: 37.5665, lon: 126.978 },
  hongkong: { lat: 22.3193, lon: 114.1694 },
  bangkok: { lat: 13.7563, lon: 100.5018 },
  melbourne: { lat: -37.8136, lon: 144.9631 },
  cairo: { lat: 30.0444, lon: 31.2357 },
  capetown: { lat: -33.9249, lon: 18.4241 },
  lisbon: { lat: 38.7223, lon: -9.1393 },
  stockholm: { lat: 59.3293, lon: 18.0686 },
  copenhagen: { lat: 55.6761, lon: 12.5683 },
  athens: { lat: 37.9838, lon: 23.7275 },
  sanfrancisco: { lat: 37.7749, lon: -122.4194 },
  vancouver: { lat: 49.2827, lon: -123.1207 },
  buenosaires: { lat: -34.6037, lon: -58.3816 },
  lima: { lat: -12.0464, lon: -77.0428 },
  osaka: { lat: 34.6937, lon: 135.5023 },
  mumbai: { lat: 19.076, lon: 72.8777 },
  delhi: { lat: 28.7041, lon: 77.1025 },
  auckland: { lat: -36.8485, lon: 174.7633 },
  istanbul: { lat: 41.0082, lon: 28.9784 },
  johannesburg: { lat: -26.2041, lon: 28.0473 },
  nairobi: { lat: -1.2921, lon: 36.8219 },
  riyadh: { lat: 24.7136, lon: 46.6753 },
  brussels: { lat: 50.8503, lon: 4.3517 },
  zurich: { lat: 47.3769, lon: 8.5417 },
  oslo: { lat: 59.9139, lon: 10.7522 },
  helsinki: { lat: 60.1699, lon: 24.9384 },
  montreal: { lat: 45.5019, lon: -73.5674 },
  bogota: { lat: 4.711, lon: -74.0721 },
  santiago: { lat: -33.4489, lon: -70.6693 },
  atlanta: { lat: 33.749, lon: -84.388 },
  perth: { lat: -31.9505, lon: 115.8605 },
  brisbane: { lat: -27.4698, lon: 153.0251 },
  kualalumpur: { lat: 3.139, lon: 101.6869 },
  jakarta: { lat: -6.2088, lon: 106.8456 },
  doha: { lat: 25.2854, lon: 51.531 },
  kuwaitcity: { lat: 29.3759, lon: 47.9774 },
  accra: { lat: 5.6037, lon: -0.187 },
  casablanca: { lat: 33.5731, lon: -7.5898 },
  barcelona: { lat: 41.3874, lon: 2.1686 },
  munich: { lat: 48.1351, lon: 11.582 },
  milan: { lat: 45.4642, lon: 9.19 },
  hamburg: { lat: 53.5511, lon: 9.9937 },
  houston: { lat: 29.7604, lon: -95.3698 },
  seattle: { lat: 47.6062, lon: -122.3321 },
  boston: { lat: 42.3601, lon: -71.0589 },
  denver: { lat: 39.7392, lon: -104.9903 },
  adelaide: { lat: -34.9285, lon: 138.6007 },
  hanoi: { lat: 21.0278, lon: 105.8342 },
  manila: { lat: 14.5995, lon: 120.9842 },
  taipei: { lat: 25.033, lon: 121.5654 },
  algiers: { lat: 36.7538, lon: 3.0588 },
  tunis: { lat: 36.8065, lon: 10.1815 },
  dakar: { lat: 14.7167, lon: -17.4677 },
  luanda: { lat: -8.8383, lon: 13.2344 },
  budapest: { lat: 47.4979, lon: 19.0402 },
  bucharest: { lat: 44.4268, lon: 26.1025 },
  sofia: { lat: 42.6977, lon: 23.3219 },
  reykjavik: { lat: 64.1466, lon: -21.9426 },
  dallas: { lat: 32.7767, lon: -96.797 },
  phoenix: { lat: 33.4484, lon: -112.074 },
  lasvegas: { lat: 36.1699, lon: -115.1398 },
  riodejaneiro: { lat: -22.9068, lon: -43.1729 },
  beijing: { lat: 39.9042, lon: 116.4074 },
  shanghai: { lat: 31.2304, lon: 121.4737 },
  bangalore: { lat: 12.9716, lon: 77.5946 },
  karachi: { lat: 24.8608, lon: 67.0011 },
  lagos: { lat: 6.5244, lon: 3.3792 },
  addisababa: { lat: 8.9806, lon: 38.7578 },
  muscat: { lat: 23.588, lon: 58.3829 },
  beirut: { lat: 33.8938, lon: 35.5016 },
  zagreb: { lat: 45.815, lon: 15.9819 },
  belgrade: { lat: 44.8176, lon: 20.4633 },
  bratislava: { lat: 48.1486, lon: 17.1077 },
  riga: { lat: 56.9496, lon: 24.1052 },
  washington: { lat: 38.9072, lon: -77.0369 },
  sandiego: { lat: 32.7157, lon: -117.1611 },
  calgary: { lat: 51.0447, lon: -114.0719 },
  panamacity: { lat: 8.9824, lon: -79.5199 },
  chennai: { lat: 13.0827, lon: 80.2707 },
  hyderabad: { lat: 17.385, lon: 78.4867 },
  guangzhou: { lat: 23.1291, lon: 113.2644 },
  christchurch: { lat: -43.5321, lon: 172.6362 },
  amman: { lat: 31.9454, lon: 35.9284 },
  ankara: { lat: 39.9334, lon: 32.8597 },
  daressalaam: { lat: -6.7924, lon: 39.2083 },
  maputo: { lat: -25.9692, lon: 32.5732 },
  vilnius: { lat: 54.6872, lon: 25.2797 },
  ljubljana: { lat: 46.0569, lon: 14.5058 },
  naples: { lat: 40.8518, lon: 14.2681 },
  porto: { lat: 41.1579, lon: -8.6291 },
  ottawa: { lat: 45.4215, lon: -75.6972 },
  nashville: { lat: 36.1627, lon: -86.7816 },
  guadalajara: { lat: 20.6597, lon: -103.3496 },
  montevideo: { lat: -34.9011, lon: -56.1645 },
  shenzhen: { lat: 22.5431, lon: 114.0579 },
  kolkata: { lat: 22.5726, lon: 88.3639 },
  nagoya: { lat: 35.1815, lon: 136.9066 },
  wellington: { lat: -41.2866, lon: 174.7756 },
  jeddah: { lat: 21.4858, lon: 39.1925 },
  kampala: { lat: 0.3476, lon: 32.5825 },
  lusaka: { lat: -15.3875, lon: 28.3228 },
  harare: { lat: -17.8252, lon: 31.0335 },
  sarajevo: { lat: 43.8563, lon: 18.4131 },
  skopje: { lat: 41.9981, lon: 21.4254 },
  tirana: { lat: 41.3275, lon: 19.8187 },
  valletta: { lat: 35.8989, lon: 14.5146 },
  portland: { lat: 45.5152, lon: -122.6784 },
  edmonton: { lat: 53.5461, lon: -113.4938 },
  havana: { lat: 23.1136, lon: -82.3666 },
  quito: { lat: -0.1807, lon: -78.4678 },
  ahmedabad: { lat: 23.0225, lon: 72.5714 },
  pune: { lat: 18.5204, lon: 73.8567 },
  canberra: { lat: -35.2809, lon: 149.13 },
  kathmandu: { lat: 27.7103, lon: 85.3222 },
  manama: { lat: 26.2285, lon: 50.586 },
  abidjan: { lat: 5.3599, lon: -4.0083 },
  kigali: { lat: -1.9403, lon: 29.8739 },
  windhoek: { lat: -22.5609, lon: 17.0658 },
  podgorica: { lat: 42.4304, lon: 19.2594 },
  chisinau: { lat: 47.0105, lon: 28.8638 },
  krakow: { lat: 50.0647, lon: 19.945 },
  valencia: { lat: 39.4699, lon: -0.3763 },
  minneapolis: { lat: 44.9778, lon: -93.265 },
  detroit: { lat: 42.3314, lon: -83.0458 },
  winnipeg: { lat: 49.8951, lon: -97.1384 },
  medellin: { lat: 6.2442, lon: -75.5812 },
  colombo: { lat: 6.9271, lon: 79.8612 },
  dhaka: { lat: 23.8103, lon: 90.4125 },
  kyoto: { lat: 35.0116, lon: 135.7681 },
  busan: { lat: 35.1796, lon: 129.0756 },
  marrakech: { lat: 31.6295, lon: -7.9811 },
  alexandria: { lat: 31.2001, lon: 29.9187 },
  kinshasa: { lat: -4.4419, lon: 15.2663 },
  telaviv: { lat: 32.0853, lon: 34.7818 },
  seville: { lat: 37.3891, lon: -5.9845 },
  lyon: { lat: 45.764, lon: 4.8357 },
  turin: { lat: 45.0703, lon: 7.6869 },
  gdansk: { lat: 54.352, lon: 18.6466 },
  charlotte: { lat: 35.2271, lon: -80.8431 },
  kansascity: { lat: 39.0997, lon: -94.5786 },
  sanjose: { lat: 9.9281, lon: -84.0907 },
  asuncion: { lat: -25.2637, lon: -57.5759 },
  fukuoka: { lat: 33.5902, lon: 130.4017 },
  surabaya: { lat: -7.2575, lon: 112.7521 },
  yangon: { lat: 16.8409, lon: 96.1735 },
  lahore: { lat: 31.5497, lon: 74.3436 },
  durban: { lat: -29.8587, lon: 31.0218 },
  mombasa: { lat: -4.0435, lon: 39.6682 },
  khartoum: { lat: 15.5007, lon: 32.5599 },
  basra: { lat: 30.5085, lon: 47.7804 },
  bologna: { lat: 44.4949, lon: 11.3426 },
  marseille: { lat: 43.2965, lon: 5.3698 },
  cologne: { lat: 50.9375, lon: 6.9603 },
  wroclaw: { lat: 51.1079, lon: 17.0385 },
  baltimore: { lat: 39.2904, lon: -76.6122 },
  stlouis: { lat: 38.627, lon: -90.1994 },
  santodomingo: { lat: 18.4861, lon: -69.9312 },
  lapaz: { lat: -16.4897, lon: -68.1193 },
  sapporo: { lat: 43.0618, lon: 141.3545 },
  bandung: { lat: -6.9175, lon: 107.6191 },
  cebu: { lat: 10.3157, lon: 123.8854 },
  islamabad: { lat: 33.7294, lon: 73.0931 },
  pretoria: { lat: -25.7479, lon: 28.2293 },
  tripoli: { lat: 32.8966, lon: 13.1938 },
  abudhabi: { lat: 24.4539, lon: 54.3773 },
  antananarivo: { lat: -18.8792, lon: 47.5079 },
  florence: { lat: 43.7696, lon: 11.2558 },
  nice: { lat: 43.695, lon: 7.2712 },
  stuttgart: { lat: 48.7758, lon: 9.1829 },
  genoa: { lat: 44.4056, lon: 8.9463 },
  sacramento: { lat: 38.5816, lon: -121.4944 },
  guatemalacity: { lat: 14.6349, lon: -90.5069 },
  sansalvador: { lat: 13.6929, lon: -89.2182 },
  caracas: { lat: 10.4806, lon: -66.9036 },
  hochiminhcity: { lat: 10.8231, lon: 106.6297 },
  chiangmai: { lat: 18.7883, lon: 98.9853 },
  jaipur: { lat: 26.9124, lon: 75.7873 },
  goldcoast: { lat: -28.0167, lon: 153.4 },
  gaborone: { lat: -24.6282, lon: 25.9231 },
  lilongwe: { lat: -13.9626, lon: 33.7741 },
  sharjah: { lat: 25.3463, lon: 55.4209 },
  rabat: { lat: 34.0209, lon: -6.8416 },
  bordeaux: { lat: 44.8378, lon: -0.5792 },
  dortmund: { lat: 51.5136, lon: 7.4653 },
  leipzig: { lat: 51.3397, lon: 12.3731 },
  nantes: { lat: 47.2184, lon: -1.5536 },
  elpaso: { lat: 31.7619, lon: -106.485 },
  tucson: { lat: 32.2217, lon: -110.9265 },
  albuquerque: { lat: 35.0844, lon: -106.6504 },
  tulsa: { lat: 36.154, lon: -95.9928 },
  danang: { lat: 16.0544, lon: 108.2022 },
  yogyakarta: { lat: -7.7956, lon: 110.3695 },
  lucknow: { lat: 26.8467, lon: 80.9462 },
  davao: { lat: 7.1907, lon: 125.4553 },
  fez: { lat: 34.0181, lon: -5.0078 },
  blantyre: { lat: -15.7861, lon: 35.0058 },
  bulawayo: { lat: -20.1325, lon: 28.6265 },
  kisumu: { lat: -0.0917, lon: 34.768 },
  toulouse: { lat: 43.6047, lon: 1.4442 },
  thessaloniki: { lat: 40.6401, lon: 22.9444 },
  gothenburg: { lat: 57.7089, lon: 11.9746 },
  palermo: { lat: 38.1157, lon: 13.3615 },
  orlando: { lat: 28.5383, lon: -81.3792 },
  pittsburgh: { lat: 40.4406, lon: -79.9959 },
  cincinnati: { lat: 39.1031, lon: -84.512 },
  fresno: { lat: 36.7378, lon: -119.7871 },
  hobart: { lat: -42.8821, lon: 147.3272 },
  darwin: { lat: -12.4634, lon: 130.8456 },
  chengdu: { lat: 30.5728, lon: 104.0668 },
  nagpur: { lat: 21.1458, lon: 79.0882 },
  bamako: { lat: 12.6392, lon: -8.0029 },
  ouagadougou: { lat: 12.3714, lon: -1.5197 },
  mogadishu: { lat: 2.0469, lon: 45.3182 },
  djibouti: { lat: 11.5721, lon: 43.1456 },
  bergen: { lat: 60.393, lon: 5.3232 },
  dresden: { lat: 51.0504, lon: 13.7373 },
  zaragoza: { lat: 41.6488, lon: -0.8891 },
  bilbao: { lat: 43.263, lon: -2.935 },
  columbus: { lat: 39.9612, lon: -82.9988 },
  memphis: { lat: 35.1495, lon: -90.049 },
  milwaukee: { lat: 43.0389, lon: -87.9065 },
  monterrey: { lat: 25.6866, lon: -100.3161 },
  wuhan: { lat: 30.5928, lon: 114.3055 },
  nanjing: { lat: 32.0603, lon: 118.7969 },
  tianjin: { lat: 39.3434, lon: 117.3616 },
  hangzhou: { lat: 30.2741, lon: 120.1551 },
  oran: { lat: 35.6969, lon: -0.6331 },
  abuja: { lat: 9.0765, lon: 7.3986 },
  kano: { lat: 12.0022, lon: 8.592 },
  kumasi: { lat: 6.6885, lon: -1.6244 },
  salzburg: { lat: 47.8095, lon: 13.055 },
  innsbruck: { lat: 47.2692, lon: 11.4041 },
  graz: { lat: 47.0707, lon: 15.4395 },
  alicante: { lat: 38.3452, lon: -0.4815 },
  louisville: { lat: 38.2527, lon: -85.7585 },
  richmond: { lat: 37.5407, lon: -77.436 },
  oklahomacity: { lat: 35.4676, lon: -97.5164 },
  saltlakecity: { lat: 40.7608, lon: -111.891 },
  xian: { lat: 34.3416, lon: 108.9398 },
  suzhou: { lat: 31.2989, lon: 120.5853 },
  changsha: { lat: 28.2282, lon: 112.9388 },
  zhengzhou: { lat: 34.7472, lon: 113.6254 },
  douala: { lat: 4.0511, lon: 9.7679 },
  yaounde: { lat: 3.848, lon: 11.5021 },
  baghdad: { lat: 33.3152, lon: 44.3661 },
  kabul: { lat: 34.5553, lon: 69.2075 },
  malaga: { lat: 36.7213, lon: -4.4214 },
  verona: { lat: 45.4384, lon: 10.9916 },
  hanover: { lat: 52.3759, lon: 9.732 },
  malmo: { lat: 55.605, lon: 13.0038 },
  omaha: { lat: 41.2565, lon: -95.9345 },
  wichita: { lat: 37.6872, lon: -97.3301 },
  curitiba: { lat: -25.4284, lon: -49.2733 },
  recife: { lat: -8.0476, lon: -34.877 },
  chongqing: { lat: 29.563, lon: 106.5516 },
  kunming: { lat: 24.8801, lon: 102.8329 },
  surat: { lat: 21.1702, lon: 72.8311 },
  indore: { lat: 22.7196, lon: 75.8577 },
  tehran: { lat: 35.6892, lon: 51.389 },
  baku: { lat: 40.4093, lon: 49.8671 },
  tashkent: { lat: 41.2995, lon: 69.2401 },
  niamey: { lat: 13.5126, lon: 2.1128 },
  granada: { lat: 37.1773, lon: -3.5986 },
  trieste: { lat: 45.6495, lon: 13.7768 },
  essen: { lat: 51.4556, lon: 7.0116 },
  aarhus: { lat: 56.1629, lon: 10.2039 },
  raleigh: { lat: 35.7796, lon: -78.6382 },
  cleveland: { lat: 41.4993, lon: -81.6944 },
  fortaleza: { lat: -3.7319, lon: -38.5267 },
  salvador: { lat: -12.9777, lon: -38.5016 },
  bhopal: { lat: 23.2599, lon: 77.4126 },
  patna: { lat: 25.5941, lon: 85.1376 },
  dalian: { lat: 38.914, lon: 121.6147 },
  qingdao: { lat: 36.0671, lon: 120.3826 },
  almaty: { lat: 43.222, lon: 76.8512 },
  tbilisi: { lat: 41.7151, lon: 44.8271 },
  yerevan: { lat: 40.1792, lon: 44.4991 },
  nouakchott: { lat: 18.0858, lon: -15.9785 },
  strasbourg: { lat: 48.5734, lon: 7.7521 },
  catania: { lat: 37.5079, lon: 15.083 },
  murcia: { lat: 37.9922, lon: -1.1307 },
  ostrava: { lat: 49.8209, lon: 18.2625 },
  jacksonville: { lat: 30.3322, lon: -81.6557 },
  sanantonio: { lat: 29.4241, lon: -98.4936 },
  indianapolis: { lat: 39.7684, lon: -86.1581 },
  belohorizonte: { lat: -19.9167, lon: -43.9345 },
  kanpur: { lat: 26.4499, lon: 80.3319 },
  shenyang: { lat: 41.8057, lon: 123.4315 },
  harbin: { lat: 45.8038, lon: 126.5349 },
  kaohsiung: { lat: 22.6273, lon: 120.3014 },
  bishkek: { lat: 42.8746, lon: 74.5698 },
  dushanbe: { lat: 38.5598, lon: 68.787 },
  ashgabat: { lat: 37.9601, lon: 58.3261 },
  conakry: { lat: 9.6412, lon: -13.5784 },
  brno: { lat: 49.1951, lon: 16.6068 },
  padua: { lat: 45.4064, lon: 11.8768 },
  bari: { lat: 41.1171, lon: 16.8719 },
  vigo: { lat: 42.2406, lon: -8.7207 },
  portoalegre: { lat: -30.0346, lon: -51.2177 },
  manaus: { lat: -3.119, lon: -60.0217 },
  mendoza: { lat: -32.8908, lon: -68.8272 },
  cali: { lat: 3.4516, lon: -76.532 },
  xiamen: { lat: 24.4798, lon: 118.0894 },
  fuzhou: { lat: 26.0745, lon: 119.2965 },
  kochi: { lat: 9.9312, lon: 76.2673 },
  nanchang: { lat: 28.682, lon: 115.858 },
  lome: { lat: 6.1375, lon: 1.2221 },
  cotonou: { lat: 6.3703, lon: 2.3912 },
  libreville: { lat: 0.4162, lon: 9.4673 },
  brazzaville: { lat: -4.2634, lon: 15.2429 },
  poznan: { lat: 52.4064, lon: 16.9252 },
  timisoara: { lat: 45.7489, lon: 21.2087 },
  debrecen: { lat: 47.5316, lon: 21.6273 },
  plovdiv: { lat: 42.1354, lon: 24.7453 },
  cordoba: { lat: -31.4201, lon: -64.1888 },
  guayaquil: { lat: -2.1962, lon: -79.8862 },
  barranquilla: { lat: 10.9639, lon: -74.7964 },
  brasilia: { lat: -15.7939, lon: -47.8828 },
  coimbatore: { lat: 11.0168, lon: 76.9558 },
  vadodara: { lat: 22.3072, lon: 73.1812 },
  shijiazhuang: { lat: 38.0428, lon: 114.5149 },
  taiyuan: { lat: 37.8706, lon: 112.5489 },
  lubumbashi: { lat: -11.6647, lon: 27.4794 },
  ndola: { lat: -12.9587, lon: 28.6366 },
  mwanza: { lat: -2.5164, lon: 32.9175 },
  portharcourt: { lat: 5.0159, lon: 6.9728 },
  varna: { lat: 43.2141, lon: 27.9147 },
  kosice: { lat: 48.7164, lon: 21.2611 },
  szeged: { lat: 46.253, lon: 20.1414 },
  oulu: { lat: 65.0121, lon: 25.4651 },
  santacruz: { lat: -17.7833, lon: -63.1821 },
  arequipa: { lat: -16.409, lon: -71.5375 },
  trujillo: { lat: -8.1091, lon: -79.0215 },
  cartagena: { lat: 10.391, lon: -75.4794 },
  makassar: { lat: -5.1477, lon: 119.4327 },
  palembang: { lat: -2.9909, lon: 104.7566 },
  semarang: { lat: -6.9667, lon: 110.4167 },
  sendai: { lat: 38.2682, lon: 140.8694 },
  juba: { lat: 4.8594, lon: 31.5713 },
  bangui: { lat: 4.3947, lon: 18.5582 },
  arusha: { lat: -3.3869, lon: 36.683 },
  dodoma: { lat: -6.163, lon: 35.7516 },
  clujnapoca: { lat: 46.7712, lon: 23.6236 },
  split: { lat: 43.5081, lon: 16.4402 },
  tampere: { lat: 61.4978, lon: 23.761 },
  trondheim: { lat: 63.4305, lon: 10.3951 },
  puebla: { lat: 19.0414, lon: -98.2063 },
  tijuana: { lat: 32.5149, lon: -117.0382 },
  kingston: { lat: 17.9712, lon: -76.7936 },
  rosario: { lat: -32.9442, lon: -60.6505 },
  medan: { lat: 3.5952, lon: 98.6722 },
  denpasar: { lat: -8.6705, lon: 115.2126 },
  phuket: { lat: 7.8804, lon: 98.3923 },
  mandalay: { lat: 21.9588, lon: 96.0891 },
  nakuru: { lat: -0.3031, lon: 36.08 },
  eldoret: { lat: 0.5143, lon: 35.2698 },
  beira: { lat: -19.8436, lon: 34.8389 },
  toamasina: { lat: -18.1492, lon: 49.4023 },
  iasi: { lat: 47.1585, lon: 27.6014 },
  constanta: { lat: 44.1598, lon: 28.6348 },
  burgas: { lat: 42.5048, lon: 27.4626 },
  maribor: { lat: 46.5547, lon: 15.6459 },
  merida: { lat: 20.9674, lon: -89.5926 },
  hermosillo: { lat: 29.0729, lon: -110.9559 },
  cancun: { lat: 21.1619, lon: -86.8515 },
  cusco: { lat: -13.5319, lon: -71.9675 },
  kuching: { lat: 1.5497, lon: 110.3593 },
  hue: { lat: 16.4637, lon: 107.5909 },
  siemreap: { lat: 13.3633, lon: 103.8564 },
  vientiane: { lat: 17.9757, lon: 102.6331 },
  mutare: { lat: -18.9707, lon: 32.6709 },
  victoriafalls: { lat: -17.9243, lon: 25.8572 },
  bloemfontein: { lat: -29.0852, lon: 26.1596 },
  kitwe: { lat: -12.8024, lon: 28.2132 },
  tromso: { lat: 69.6492, lon: 18.9553 },
  stavanger: { lat: 58.97, lon: 5.7331 },
  odense: { lat: 55.4038, lon: 10.4024 },
  uppsala: { lat: 59.8586, lon: 17.6389 },
  bakersfield: { lat: 35.3733, lon: -119.0187 },
  riverside: { lat: 33.9533, lon: -117.3962 },
  stockton: { lat: 37.9577, lon: -121.2908 },
  lexington: { lat: 38.0406, lon: -84.5037 },
  thane: { lat: 19.2183, lon: 72.9781 },
  visakhapatnam: { lat: 17.6868, lon: 83.2185 },
  ludhiana: { lat: 30.901, lon: 75.8573 },
  agra: { lat: 27.1767, lon: 78.0081 },
  giza: { lat: 30.0131, lon: 31.2089 },
  portsaid: { lat: 31.2653, lon: 32.3019 },
  suez: { lat: 29.9668, lon: 32.5498 },
  luxor: { lat: 25.6872, lon: 32.6396 },
  rijeka: { lat: 45.3271, lon: 14.4422 },
  osijek: { lat: 45.555, lon: 18.6955 },
  pristina: { lat: 42.6629, lon: 21.1655 },
  plzen: { lat: 49.7384, lon: 13.3736 },
  boise: { lat: 43.615, lon: -116.2023 },
  spokane: { lat: 47.6588, lon: -117.426 },
  reno: { lat: 39.5296, lon: -119.8138 },
  buffalo: { lat: 42.8864, lon: -78.8784 },
  ghaziabad: { lat: 28.6692, lon: 77.4538 },
  meerut: { lat: 28.9845, lon: 77.7064 },
  rajkot: { lat: 22.3039, lon: 70.8022 },
  nashik: { lat: 19.9975, lon: 73.7898 },
  aswan: { lat: 24.0889, lon: 32.8998 },
  ismailia: { lat: 30.5965, lon: 32.2715 },
  faiyum: { lat: 29.3084, lon: 30.8428 },
  zagazig: { lat: 30.5877, lon: 31.502 },
  zadar: { lat: 44.1194, lon: 15.2314 },
  olomouc: { lat: 49.5938, lon: 17.2509 },
  liberec: { lat: 50.7671, lon: 15.0562 },
  banjaluka: { lat: 44.7722, lon: 17.191 },
  greensboro: { lat: 36.0726, lon: -79.792 },
  plano: { lat: 33.0198, lon: -96.6989 },
  lincoln: { lat: 40.8136, lon: -96.7026 },
  anchorage: { lat: 61.2181, lon: -149.9003 },
  aurangabad: { lat: 19.8762, lon: 75.3433 },
  jabalpur: { lat: 23.1815, lon: 79.9864 },
  gwalior: { lat: 26.2183, lon: 78.1828 },
  vijayawada: { lat: 16.5062, lon: 80.648 },
  tanta: { lat: 30.7865, lon: 31.0004 },
  mansoura: { lat: 31.0409, lon: 31.3785 },
  asyut: { lat: 27.1783, lon: 31.1859 },
  minya: { lat: 28.1099, lon: 30.7503 },
  mostar: { lat: 43.3438, lon: 17.8078 },
  tuzla: { lat: 44.5384, lon: 18.6671 },
  hradeckralove: { lat: 50.2092, lon: 15.8328 },
  pardubice: { lat: 50.0343, lon: 15.7812 },
  batonrouge: { lat: 30.4515, lon: -91.1546 },
  littlerock: { lat: 34.7465, lon: -92.2896 },
  knoxville: { lat: 35.9606, lon: -83.9207 },
  desmoines: { lat: 41.5868, lon: -93.625 },
  varanasi: { lat: 25.3176, lon: 82.9739 },
  madurai: { lat: 9.9252, lon: 78.1198 },
  mysuru: { lat: 12.2958, lon: 76.6394 },
  guwahati: { lat: 26.1445, lon: 91.7362 },
  damietta: { lat: 31.4175, lon: 31.8144 },
  benisuef: { lat: 29.0661, lon: 31.0994 },
  sohag: { lat: 26.557, lon: 31.6948 },
  qena: { lat: 26.1642, lon: 32.7267 },
  zenica: { lat: 44.2034, lon: 17.9077 },
  bihac: { lat: 44.8169, lon: 15.8708 },
  trebinje: { lat: 42.7087, lon: 18.3436 },
  jihlava: { lat: 49.3984, lon: 15.5912 },
  jackson: { lat: 32.2988, lon: -90.1848 },
  chattanooga: { lat: 35.0456, lon: -85.3097 },
  augusta: { lat: 33.4735, lon: -81.9748 },
  mobile: { lat: 30.6954, lon: -88.0399 },
  thiruvananthapuram: { lat: 8.5241, lon: 76.9366 },
  kozhikode: { lat: 11.2588, lon: 75.7804 },
  warangal: { lat: 17.9689, lon: 79.5941 },
  guntur: { lat: 16.3067, lon: 80.4365 },
  agadir: { lat: 30.4278, lon: -9.5981 },
  tangier: { lat: 35.7595, lon: -5.834 },
  meknes: { lat: 33.8935, lon: -5.5473 },
  oujda: { lat: 34.6814, lon: -1.9086 },
  pula: { lat: 44.8666, lon: 13.8496 },
  kotor: { lat: 42.4247, lon: 18.7712 },
  ohrid: { lat: 41.1231, lon: 20.8016 },
  banskabystrica: { lat: 48.7395, lon: 19.1535 },
  huntsville: { lat: 34.7304, lon: -86.5861 },
  montgomery: { lat: 32.3792, lon: -86.3077 },
  shreveport: { lat: 32.5252, lon: -93.7502 },
  corpuschristi: { lat: 27.8006, lon: -97.3964 },
  tiruchirappalli: { lat: 10.7905, lon: 78.7047 },
  tirunelveli: { lat: 8.7139, lon: 77.7567 },
  kollam: { lat: 8.8932, lon: 76.6141 },
  thrissur: { lat: 10.5276, lon: 76.2144 },
  kenitra: { lat: 34.261, lon: -6.5802 },
  tetouan: { lat: 35.5785, lon: -5.3684 },
  safi: { lat: 32.2994, lon: -9.2372 },
  eljadida: { lat: 33.2316, lon: -8.5007 },
  sibenik: { lat: 43.735, lon: 15.8952 },
  budva: { lat: 42.2864, lon: 18.84 },
  bitola: { lat: 41.0314, lon: 21.3347 },
  zilina: { lat: 49.2194, lon: 18.7408 },
  lafayette: { lat: 30.2241, lon: -92.0198 },
  fortwayne: { lat: 41.0793, lon: -85.1394 },
  greenbay: { lat: 44.5133, lon: -88.0133 },
  amarillo: { lat: 35.222, lon: -101.8313 },
  salem: { lat: 11.6643, lon: 78.146 },
  nellore: { lat: 14.4426, lon: 79.9865 },
  kakinada: { lat: 16.9891, lon: 82.2475 },
  palakkad: { lat: 10.7867, lon: 76.6548 },
  mohammedia: { lat: 33.6861, lon: -7.3829 },
  khouribga: { lat: 32.8811, lon: -6.9063 },
  benimellal: { lat: 32.3394, lon: -6.3608 },
  nador: { lat: 35.1688, lon: -2.9287 },
  presov: { lat: 48.9984, lon: 21.2393 },
  zvolen: { lat: 48.5744, lon: 19.1255 },
  trnava: { lat: 48.3774, lon: 17.5883 },
  karlovac: { lat: 45.487, lon: 15.5478 },
  brownsville: { lat: 25.9017, lon: -97.4975 },
  modesto: { lat: 37.6391, lon: -120.9969 },
  oxnard: { lat: 34.1975, lon: -119.1771 },
  fontana: { lat: 34.0922, lon: -117.435 },
  aligarh: { lat: 27.4924, lon: 78.066 },
  moradabad: { lat: 28.8386, lon: 78.7733 },
  saharanpur: { lat: 29.968, lon: 77.5552 },
  gorakhpur: { lat: 26.7606, lon: 83.3732 },
  laayoune: { lat: 27.1253, lon: -13.1625 },
  dakhla: { lat: 23.6848, lon: -15.957 },
  settat: { lat: 33.001, lon: 7.6166 },
  berrechid: { lat: 33.2656, lon: -7.5874 },
  nitra: { lat: 48.3069, lon: 18.0764 },
  martin: { lat: 49.0665, lon: 18.9214 },
  varazdin: { lat: 46.3044, lon: 16.3378 },
  sibiu: { lat: 45.7983, lon: 24.1256 },
  morenovalley: { lat: 33.9425, lon: -117.2297 },
  huntingtonbeach: { lat: 33.6595, lon: -117.9988 },
  glendale: { lat: 33.5387, lon: -112.186 },
  aurora: { lat: 39.7294, lon: -104.8319 },
  bareilly: { lat: 28.367, lon: 79.4304 },
  bhiwandi: { lat: 19.2813, lon: 73.0636 },
  amravati: { lat: 20.932, lon: 77.7523 },
  jodhpur: { lat: 26.2389, lon: 73.0243 },
  taza: { lat: 34.2133, lon: -4.01 },
  larache: { lat: 35.1932, lon: -6.1569 },
  ksarelkebir: { lat: 35.0012, lon: -5.9044 },
  guelmim: { lat: 28.9869, lon: -10.0574 },
  targumures: { lat: 46.5456, lon: 24.5615 },
  bacau: { lat: 46.567, lon: 26.9146 },
  oradea: { lat: 47.0465, lon: 21.9189 },
  arad: { lat: 46.1866, lon: 21.3123 },
  grandprairie: { lat: 32.7459, lon: -96.9978 },
  sunnyvale: { lat: 37.3688, lon: -122.0363 },
  escondido: { lat: 33.1192, lon: -117.0864 },
  santarosa: { lat: 38.4405, lon: -122.7144 },
  raipur: { lat: 21.2514, lon: 81.6296 },
  cuttack: { lat: 20.4625, lon: 85.883 },
  bhubaneswar: { lat: 20.2961, lon: 85.8245 },
  dehradun: { lat: 30.3165, lon: 78.0322 },
  errachidia: { lat: 31.9314, lon: -4.4244 },
  ouarzazate: { lat: 30.9335, lon: -6.937 },
  ifrane: { lat: 33.5228, lon: -5.1106 },
  essaouira: { lat: 31.5085, lon: -9.7595 },
  pitesti: { lat: 44.8565, lon: 24.8692 },
  galati: { lat: 45.4353, lon: 28.008 },
  ploiesti: { lat: 44.9367, lon: 26.0129 },
  craiova: { lat: 44.3302, lon: 23.7949 },
  visalia: { lat: 36.3302, lon: -119.2921 },
  salinas: { lat: 36.6777, lon: -121.6555 },
  hayward: { lat: 37.6688, lon: -122.0808 },
  concord: { lat: 37.9779, lon: -122.0311 },
  ranchi: { lat: 23.3441, lon: 85.3096 },
  jamshedpur: { lat: 22.8046, lon: 86.2029 },
  dhanbad: { lat: 23.7957, lon: 86.4304 },
  siliguri: { lat: 26.7271, lon: 88.3953 },
  blida: { lat: 36.4203, lon: 2.8297 },
  batna: { lat: 35.5559, lon: 6.1741 },
  setif: { lat: 36.1911, lon: 5.4137 },
  annaba: { lat: 36.9, lon: 7.7667 },
  braila: { lat: 45.2692, lon: 27.9575 },
  buzau: { lat: 45.15, lon: 26.8167 },
  botosani: { lat: 47.75, lon: 26.6667 },
  satumare: { lat: 47.7929, lon: 22.8857 },
  roseville: { lat: 38.7521, lon: -121.288 },
  elkgrove: { lat: 38.4088, lon: -121.3716 },
  corona: { lat: 33.8753, lon: -117.5664 },
  lancaster: { lat: 34.6868, lon: -118.1542 },
  gaya: { lat: 24.7914, lon: 85.0002 },
  bhagalpur: { lat: 25.2425, lon: 86.9842 },
  muzaffarpur: { lat: 26.1209, lon: 85.3647 },
  bikaner: { lat: 28.0229, lon: 73.3119 },
  bejaia: { lat: 36.75, lon: 5.0833 },
  tlemcen: { lat: 34.8828, lon: -1.3167 },
  mostaganem: { lat: 35.9333, lon: 0.0833 },
  ouargla: { lat: 31.95, lon: 5.3167 },
  suceava: { lat: 47.6514, lon: 26.2556 },
  vaslui: { lat: 46.6407, lon: 27.7276 },
  deva: { lat: 45.8833, lon: 22.9167 },
  hunedoara: { lat: 45.75, lon: 22.9 },
  palmdale: { lat: 34.5794, lon: -118.1165 },
  pomona: { lat: 34.0551, lon: -117.75 },
  torrance: { lat: 33.8358, lon: -118.3406 },
  pasadena: { lat: 34.1478, lon: -118.1445 },
  ujjain: { lat: 23.1765, lon: 75.7885 },
  solapur: { lat: 17.6599, lon: 75.9064 },
  belagavi: { lat: 15.8497, lon: 74.4977 },
  hubballi: { lat: 15.3647, lon: 75.124 },
  ghardaia: { lat: 32.4833, lon: 3.6667 },
  laghouat: { lat: 33.8, lon: 2.8833 },
  biskra: { lat: 34.85, lon: 5.7333 },
  chlef: { lat: 36.1667, lon: 1.3333 },
  resita: { lat: 45.3, lon: 21.8833 },
  tulcea: { lat: 45.1833, lon: 28.8 },
  bistrita: { lat: 47.1333, lon: 24.5 },
  calarasi: { lat: 44.2, lon: 27.3333 },
  burbank: { lat: 34.1808, lon: -118.309 },
  inglewood: { lat: 33.9617, lon: -118.3531 },
  downey: { lat: 33.94, lon: -118.1331 },
  norwalk: { lat: 33.9022, lon: -118.0817 },
  amritsar: { lat: 31.634, lon: 74.8723 },
  prayagraj: { lat: 25.4358, lon: 81.8463 },
  srinagar: { lat: 34.0837, lon: 74.7973 },
  jalandhar: { lat: 31.326, lon: 75.5762 },
  tiaret: { lat: 35.3711, lon: 1.3167 },
  bechar: { lat: 31.6167, lon: -2.2167 },
  relizane: { lat: 35.7333, lon: 0.55 },
  mascara: { lat: 35.4, lon: 0.1333 },
  giurgiu: { lat: 43.9, lon: 25.9667 },
  slobozia: { lat: 44.5667, lon: 27.3667 },
  zalau: { lat: 47.1833, lon: 23.05 },
  drobeta: { lat: 44.6333, lon: 22.65 },
  fullerton: { lat: 33.8704, lon: -117.9242 },
  orange: { lat: 33.7879, lon: -117.8531 },
  oceanside: { lat: 33.1959, lon: -117.3795 },
  whittier: { lat: 33.9792, lon: -118.0328 },
  kalyan: { lat: 19.2437, lon: 73.1355 },
  dombivli: { lat: 19.2183, lon: 73.0867 },
  vasai: { lat: 19.3919, lon: 72.8397 },
  ulhasnagar: { lat: 19.2217, lon: 73.1645 },
  skikda: { lat: 36.8667, lon: 6.9 },
  jijel: { lat: 36.8167, lon: 5.7667 },
  tebessa: { lat: 35.4, lon: 8.1167 },
  medea: { lat: 36.2675, lon: 2.7539 },
  focsani: { lat: 45.6967, lon: 27.1833 },
  piatra: { lat: 46.9333, lon: 26.3667 },
  baia: { lat: 47.6667, lon: 23.5833 },
  alba: { lat: 46.0667, lon: 23.5833 },
  irvine: { lat: 33.6846, lon: -117.8265 },
  fremont: { lat: 37.5485, lon: -121.9886 },
  hialeah: { lat: 25.8576, lon: -80.2781 },
  garland: { lat: 32.9126, lon: -96.6389 },
  ambernath: { lat: 19.1756, lon: 73.1883 },
  badlapur: { lat: 19.1667, lon: 73.2333 },
  panvel: { lat: 18.9894, lon: 73.1175 },
  jamnagar: { lat: 22.4707, lon: 70.0577 },
  adrar: { lat: 27.8742, lon: -0.2939 },
  tamanrasset: { lat: 22.785, lon: 5.5228 },
  boumerdes: { lat: 36.7667, lon: 3.4667 },
  tipaza: { lat: 36.5897, lon: 2.4472 },
  turda: { lat: 46.5667, lon: 23.7833 },
  lugoj: { lat: 45.6886, lon: 21.9031 },
  medias: { lat: 46.1667, lon: 24.35 },
  onesti: { lat: 46.25, lon: 26.7667 },
  vallejo: { lat: 38.1041, lon: -122.2566 },
  berkeley: { lat: 37.8715, lon: -122.273 },
  fairfield: { lat: 38.2494, lon: -122.04 },
  antioch: { lat: 38.0049, lon: -121.8058 },
  bhavnagar: { lat: 21.7645, lon: 72.1519 },
  durgapur: { lat: 23.5204, lon: 87.3119 },
  asansol: { lat: 23.6739, lon: 86.9524 },
  nanded: { lat: 19.1383, lon: 77.321 },
  djelfa: { lat: 34.6667, lon: 3.25 },
  msila: { lat: 35.7058, lon: 4.5419 },
  saida: { lat: 34.83, lon: 0.15 },
  guelma: { lat: 36.4622, lon: 7.4261 },
  roman: { lat: 46.9167, lon: 26.9167 },
  mangalia: { lat: 43.8167, lon: 28.5833 },
  petrosani: { lat: 45.4167, lon: 23.3667 },
  slatina: { lat: 44.4333, lon: 24.3667 },
  milpitas: { lat: 37.4323, lon: -121.8996 },
  alameda: { lat: 37.7652, lon: -122.2416 },
  sanmateo: { lat: 37.563, lon: -122.3255 },
  dalycity: { lat: 37.6879, lon: -122.4702 },
  kolhapur: { lat: 16.705, lon: 74.2433 },
  sangli: { lat: 16.8524, lon: 74.5815 },
  akola: { lat: 20.7002, lon: 77.0082 },
  jalgaon: { lat: 21.0077, lon: 75.5626 },
  mila: { lat: 36.45, lon: 6.2667 },
  khenchela: { lat: 35.4333, lon: 7.1333 },
  tindouf: { lat: 27.6742, lon: -8.1478 },
  illizi: { lat: 26.5, lon: 8.4667 },
  barlad: { lat: 46.2333, lon: 27.6667 },
  tecuci: { lat: 45.85, lon: 27.4333 },
  sighet: { lat: 47.9333, lon: 23.8833 },
  fagaras: { lat: 45.85, lon: 24.9667 },
  santaclara: { lat: 37.3541, lon: -121.9552 },
  sanleandro: { lat: 37.7249, lon: -122.1561 },
  redwoodcity: { lat: 37.4852, lon: -122.2364 },
  mountainview: { lat: 37.3861, lon: -122.0839 },
  latur: { lat: 18.4088, lon: 76.5604 },
  dhule: { lat: 20.9042, lon: 74.7749 },
  ahmednagar: { lat: 19.0948, lon: 74.748 },
  chandrapur: { lat: 19.9615, lon: 79.2961 },
  tiziouzou: { lat: 36.7167, lon: 4.05 },
  eloued: { lat: 33.3667, lon: 6.8667 },
  aintemouchent: { lat: 35.3, lon: -1.1333 },
  aindefla: { lat: 36.2667, lon: 1.9667 },
  albaiulia: { lat: 46.0667, lon: 23.5667 },
  targoviste: { lat: 44.9333, lon: 25.45 },
  campina: { lat: 45.1333, lon: 25.7333 },
  medgidia: { lat: 44.25, lon: 28.2667 },
  paloalto: { lat: 37.4419, lon: -122.143 },
  cupertino: { lat: 37.323, lon: -122.0322 },
  losaltos: { lat: 37.3852, lon: -122.1141 },
  menlopark: { lat: 37.4529, lon: -122.1817 },
  parbhani: { lat: 19.26, lon: 76.77 },
  jalna: { lat: 19.841, lon: 75.88 },
  beed: { lat: 18.9891, lon: 75.7601 },
  yavatmal: { lat: 20.3899, lon: 78.1307 },
  bouira: { lat: 36.3667, lon: 3.9 },
  bordjbouarreridj: { lat: 36.0667, lon: 4.7667 },
  naama: { lat: 33.2667, lon: -0.3167 },
  elbayadh: { lat: 33.6833, lon: 1.0167 },
  pascani: { lat: 47.25, lon: 26.7167 },
  reghin: { lat: 46.7833, lon: 24.7 },
  sfantugheorghe: { lat: 45.8667, lon: 25.7833 },
  miercureaciuc: { lat: 46.35, lon: 25.8 },
  sanrafael: { lat: 37.9735, lon: -122.5311 },
  walnutcreek: { lat: 37.9101, lon: -122.0652 },
  novato: { lat: 38.1074, lon: -122.5697 },
  petaluma: { lat: 38.2324, lon: -122.6367 },
  wardha: { lat: 20.7453, lon: 78.6022 },
  gondia: { lat: 21.4624, lon: 80.221 },
  bhandara: { lat: 21.1667, lon: 79.65 },
  hingoli: { lat: 19.7167, lon: 77.15 },
  soukahras: { lat: 36.2864, lon: 7.9511 },
  eltarf: { lat: 36.7667, lon: 8.3167 },
  tissemsilt: { lat: 35.6, lon: 1.8167 },
  touggourt: { lat: 33.1, lon: 6.0667 },
  targujiu: { lat: 45.05, lon: 23.2833 },
  ramnicuvalcea: { lat: 45.1, lon: 24.3667 },
  moinesti: { lat: 46.4667, lon: 26.4833 },
  comanesti: { lat: 46.4167, lon: 26.4333 },
  vacaville: { lat: 38.3566, lon: -121.9877 },
  gilroy: { lat: 37.0058, lon: -121.5683 },
  morganhill: { lat: 37.1305, lon: -121.6544 },
  benicia: { lat: 38.0494, lon: -122.1586 },
  washim: { lat: 20.1167, lon: 77.1333 },
  buldhana: { lat: 20.5333, lon: 76.1833 },
  gadchiroli: { lat: 20.1833, lon: 80.0 },
  osmanabad: { lat: 18.1667, lon: 76.05 },
  djanet: { lat: 24.5544, lon: 9.4839 },
  insalah: { lat: 27.1933, lon: 2.4833 },
  timimoun: { lat: 29.2639, lon: 0.2306 },
  bordjbadjimokhtar: { lat: 21.3289, lon: 0.9556 },
  lupeni: { lat: 45.3667, lon: 23.2167 },
  sighisoara: { lat: 46.2167, lon: 24.8 },
  gheorgheni: { lat: 46.7167, lon: 25.6 },
  toplita: { lat: 46.9167, lon: 25.35 },
  halfmoonbay: { lat: 37.4927, lon: -122.4693 },
  pacifica: { lat: 37.6138, lon: -122.4869 },
  southsanfrancisco: { lat: 37.6547, lon: -122.4077 },
  sanbruno: { lat: 37.6305, lon: -122.4111 },
  satara: { lat: 17.6805, lon: 74.0183 },
  ratnagiri: { lat: 16.9944, lon: 73.3 },
  palghar: { lat: 19.6967, lon: 72.7697 },
  bhusawal: { lat: 21.04, lon: 75.78 },
  elmenia: { lat: 30.5833, lon: 2.8833 },
  bordjomardriss: { lat: 28.1667, lon: 6.8167 },
  inguezzam: { lat: 19.5667, lon: 5.7667 },
  reggane: { lat: 26.7167, lon: 0.1667 },
  ludus: { lat: 46.4833, lon: 24.1 },
  tarnaveni: { lat: 46.3333, lon: 24.2833 },
  blaj: { lat: 46.1667, lon: 23.9167 },
  sebes: { lat: 45.95, lon: 23.5667 },
  millbrae: { lat: 37.5985, lon: -122.3872 },
  burlingame: { lat: 37.5841, lon: -122.3661 },
  belmont: { lat: 37.5202, lon: -122.2758 },
  sancarlos: { lat: 37.5072, lon: -122.2605 },
  ichalkaranji: { lat: 16.6913, lon: 74.4603 },
  miraj: { lat: 16.8304, lon: 74.6455 },
  barshi: { lat: 18.2333, lon: 75.7 },
  pandharpur: { lat: 17.6775, lon: 75.3274 },
  aoulef: { lat: 26.9667, lon: 1.0833 },
  timiaouine: { lat: 20.4333, lon: 1.85 },
  tinzaouatine: { lat: 19.9333, lon: 2.9667 },
  debdeb: { lat: 29.6667, lon: 9.3833 },
  aiud: { lat: 46.3167, lon: 23.7167 },
  cugir: { lat: 45.8333, lon: 23.3667 },
  orastie: { lat: 45.8333, lon: 23.2 },
  simeria: { lat: 45.85, lon: 23.0167 },
  fostercity: { lat: 37.5585, lon: -122.2711 },
  colma: { lat: 37.676, lon: -122.4508 },
  eastpaloalto: { lat: 37.4688, lon: -122.1411 },
  atherton: { lat: 37.4613, lon: -122.1977 },
  karad: { lat: 17.2867, lon: 74.1833 },
  islampur: { lat: 17.05, lon: 74.2667 },
  vita: { lat: 17.2667, lon: 74.5333 },
  tasgaon: { lat: 17.0333, lon: 74.6 },
  inamguel: { lat: 23.6833, lon: 5.1167 },
  fenoughil: { lat: 27.0167, lon: -0.2833 },
  zaouietkounta: { lat: 27.2333, lon: -0.2 },
  akabli: { lat: 27.25, lon: 0.9167 },
  brad: { lat: 46.1333, lon: 22.7833 },
  calan: { lat: 45.75, lon: 23.0 },
  hateg: { lat: 45.6, lon: 22.95 },
  vulcan: { lat: 45.3833, lon: 23.2833 },
  woodside: { lat: 37.4299, lon: -122.2539 },
  portolavalley: { lat: 37.3849, lon: -122.2358 },
  losgatos: { lat: 37.2358, lon: -121.9624 },
  campbell: { lat: 37.2872, lon: -121.95 },
  wai: { lat: 17.95, lon: 73.8833 },
  mahabaleshwar: { lat: 17.9167, lon: 73.6667 },
  panchgani: { lat: 17.925, lon: 73.8 },
  phaltan: { lat: 17.9833, lon: 74.4333 },
  bouda: { lat: 27.9833, lon: -0.0833 },
  tsabit: { lat: 28.35, lon: 0.2167 },
  sali: { lat: 27.1667, lon: 1.0333 },
  abalessa: { lat: 23.1167, lon: 4.1667 },
  petrila: { lat: 45.45, lon: 23.4167 },
  uricani: { lat: 45.35, lon: 23.1167 },
  aninoasa: { lat: 45.4, lon: 23.3 },
  geoagiu: { lat: 45.9167, lon: 23.2 },
  saratoga: { lat: 37.2638, lon: -122.023 },
  montesereno: { lat: 37.2364, lon: -121.993 },
  losaltoshills: { lat: 37.3797, lon: -122.1375 },
  newark: { lat: 37.5297, lon: -122.0408 },
  koregaon: { lat: 17.7, lon: 74.15 },
  dahiwadi: { lat: 17.7167, lon: 74.55 },
  mhaswad: { lat: 17.65, lon: 74.7667 },
  vaduj: { lat: 17.5833, lon: 74.4333 },
  idles: { lat: 23.8, lon: 5.9 },
  tazrouk: { lat: 23.4167, lon: 5.6167 },
  arak: { lat: 25.2833, lon: 3.75 },
  inekker: { lat: 24.1167, lon: 5.5833 },
});

function cartographicOf(position) {
  const carto = Cesium.Cartographic.fromCartesian(position);
  return {
    lat: Cesium.Math.toDegrees(carto.latitude),
    lon: Cesium.Math.toDegrees(carto.longitude),
  };
}

test('region centres mirror the server-side Windy table exactly', () => {
  assert.deepEqual(Object.keys(REGION_COORDS).sort(), Object.keys(SERVER_REGION_COORDS).sort());
  for (const [region, coords] of Object.entries(SERVER_REGION_COORDS)) {
    assert.deepEqual({ ...REGION_COORDS[region] }, coords, region);
  }
  // Featured is a worldwide list with no centre — it must never fly.
  assert.equal(Object.hasOwn(REGION_COORDS, 'featured'), false);
});

test('a region focus target carries the region centre to the shared pipeline', () => {
  const target = webcamRegionFocusTarget('tokyo');
  assert.equal(target.kind, 'webcam-region');
  assert.equal(target.id, 'osint-webcams:region:tokyo');
  const { lat, lon } = cartographicOf(target.position);
  assert.ok(Math.abs(lat - 35.6762) < 1e-6, `lat ${lat}`);
  assert.ok(Math.abs(lon - 139.6503) < 1e-6, `lon ${lon}`);
  assert.equal(webcamRegionFocusTarget('featured'), null);
  assert.equal(webcamRegionFocusTarget('nowhere'), null);
});

test('a camera focus target carries that camera, and nothing without a position', () => {
  const target = webcamCameraFocusTarget({
    id: '1564386315',
    lat: 51.50133,
    lon: -0.76449,
  });
  assert.equal(target.kind, 'webcam-camera');
  assert.equal(target.id, 'osint-webcams:camera:1564386315');
  const { lat, lon } = cartographicOf(target.position);
  assert.ok(Math.abs(lat - 51.50133) < 1e-6, `lat ${lat}`);
  assert.ok(Math.abs(lon - -0.76449) < 1e-6, `lon ${lon}`);
  assert.equal(webcamCameraFocusTarget({ id: '1' }), null);
  assert.equal(webcamCameraFocusTarget({ id: '1', lat: Number.NaN, lon: 0 }), null);
  assert.equal(webcamCameraFocusTarget(null), null);
});

// --- Fake DOM: just enough for the layer's init/render/click paths. ---
function fakeElement(tag = 'div') {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    style: {},
    _attrs: new Map(),
    _html: '',
    textContent: '',
    get innerHTML() {
      return this._html;
    },
    set innerHTML(value) {
      this._html = String(value);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    append(...kids) {
      this.children.push(...kids);
    },
    remove() {},
    getAttribute(name) {
      return this._attrs.get(name) ?? null;
    },
    setAttribute(name, value) {
      this._attrs.set(name, String(value));
    },
    closest() {
      return null;
    },
    _listeners: listeners,
    _fire(type, event) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return el;
}

function installFakes() {
  const created = [];
  const body = fakeElement('body');
  const doc = {
    createElement: (tag) => {
      const el = fakeElement(tag);
      created.push(el);
      return el;
    },
    body,
  };
  const win = new EventTarget();
  win.innerWidth = 1440;
  win.innerHeight = 900;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;
  const seenFocus = [];
  win.addEventListener(WORLD_FOCUS_REQUEST_EVENT, (event) =>
    seenFocus.push(event.detail),
  );
  return {
    created,
    seenFocus,
    // init() creates panel, header, selector, extras, body — in order.
    selector: () => created[2],
    bodyEl: () => created[4],
    restore() {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    },
  };
}

function readingPayload() {
  const cameras = [];
  for (let i = 0; i < 48; i += 1) {
    cameras.push({
      id: `cam-${i}`,
      title: `Reading Cam ${String(i).padStart(2, '0')}`,
      city: 'Reading',
      country: 'United Kingdom',
      lat: 51.45 + i * 0.001,
      lon: -0.97 + i * 0.001,
      // One camera has no thumbnail: it must still render and count.
      imageUrl: i === 5 ? null : `https://example.invalid/thumb-${i}.jpg`,
      pageUrl: `https://example.invalid/cam-${i}`,
    });
  }
  return { region: 'reading', total: 79, cameras, nextOffset: 50 };
}

const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

function clickRegion(fakes, region) {
  fakes.selector()._fire('click', {
    target: {
      closest: (sel) =>
        sel === 'button[data-region]' ? { dataset: { region } } : null,
    },
  });
}

test('selecting Reading renders all 48 cameras the API returned (47-vs-48 minor)', async () => {
  const fakes = installFakes();
  const payload = readingPayload();
  const layer = createOsintWebcamsLayer({
    source: {
      getCameras: async () => ({ cameras: [] }),
      getWindyCameras: async () => payload,
    },
  });
  try {
    layer.init();
    layer.enable();
    await tick();
    clickRegion(fakes, 'reading');
    await tick();
    // Fix 5: the region select announces the flight before the load.
    assert.equal(fakes.seenFocus.length, 1);
    assert.equal(fakes.seenFocus[0].kind, 'webcam-region');
    assert.equal(fakes.seenFocus[0].id, 'osint-webcams:region:reading');
    // Minor: nothing is dropped between the response and the render —
    // the count line and the row count both read the full payload.
    const html = fakes.bodyEl().innerHTML;
    assert.ok(html.includes('Showing 48 of 79'), html.slice(0, 200));
    // One row div per camera (titles also appear in img alt text, so
    // the row divs — not the title strings — are the row count).
    const rows = html.match(/data-cam-id="cam-\d+"/g) ?? [];
    assert.equal(rows.length, 48);
    assert.ok(html.includes('Reading Cam 05'), 'camera without a thumbnail still renders');
  } finally {
    layer.destroy();
    fakes.restore();
  }
});

test('clicking a camera row flies to that camera; clicking its link does not', async () => {
  const fakes = installFakes();
  const payload = readingPayload();
  const layer = createOsintWebcamsLayer({
    source: {
      getCameras: async () => ({ cameras: [] }),
      getWindyCameras: async () => payload,
    },
  });
  try {
    layer.init();
    layer.enable();
    await tick();
    clickRegion(fakes, 'reading');
    await tick();
    assert.equal(fakes.seenFocus.length, 1, 'only the region flight so far');
    const row = fakeElement('div');
    row.setAttribute('data-cam-id', 'cam-7');
    row.setAttribute('data-cam-lat', '51.457');
    row.setAttribute('data-cam-lon', '-0.963');
    fakes.bodyEl()._fire('click', {
      target: {
        closest: (sel) => {
          if (sel === 'button[data-load-more]') return null;
          if (sel === 'a, button') return null;
          if (sel === '[data-cam-lat]') return row;
          return null;
        },
      },
    });
    assert.equal(fakes.seenFocus.length, 2);
    assert.equal(fakes.seenFocus[1].kind, 'webcam-camera');
    assert.equal(fakes.seenFocus[1].id, 'osint-webcams:camera:cam-7');
    const { lat, lon } = cartographicOf(fakes.seenFocus[1].position);
    assert.ok(Math.abs(lat - 51.457) < 1e-6, `lat ${lat}`);
    assert.ok(Math.abs(lon - -0.963) < 1e-6, `lon ${lon}`);
    // The Watch live link keeps its own behaviour: no flight.
    fakes.bodyEl()._fire('click', {
      target: {
        closest: (sel) => {
          if (sel === 'button[data-load-more]') return null;
          if (sel === 'a, button') return fakeElement('a');
          if (sel === '[data-cam-lat]') return row;
          return null;
        },
      },
    });
    assert.equal(fakes.seenFocus.length, 2, 'a link click must not fly');
  } finally {
    layer.destroy();
    fakes.restore();
  }
});

test('returning to Featured never flies (no single centre)', async () => {
  const fakes = installFakes();
  const layer = createOsintWebcamsLayer({
    source: {
      getCameras: async () => ({ cameras: [] }),
      getWindyCameras: async () => readingPayload(),
    },
  });
  try {
    layer.init();
    layer.enable();
    await tick();
    clickRegion(fakes, 'reading');
    await tick();
    assert.equal(fakes.seenFocus.length, 1);
    clickRegion(fakes, 'featured');
    await tick();
    assert.equal(fakes.seenFocus.length, 1, 'featured must not add a flight');
  } finally {
    layer.destroy();
    fakes.restore();
  }
});
