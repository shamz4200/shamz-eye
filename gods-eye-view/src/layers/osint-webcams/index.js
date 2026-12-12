import * as Cesium from 'cesium';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';
import { t } from '../../i18n/index.js';
import { requestWorldFocus } from '../../worldFocus.js';
import {
  clearOverlaySource,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../../overlays/worldOverlay.js';

const OVERLAY_SOURCE_ID = 'osint-webcams';

// Regions the panel serves. 'featured' is the curated EarthCam list
// (the original layer); the rest are Windy Webcams API regions —
// fresh server-side calls every time, because free-tier image URLs
// expire after 10 minutes. Grouped for the selector: UK first, then
// the world — one region at a time, switching unloads the old one
// (the confirmed performance design: only the selected area loads).
const REGION_GROUPS = [
  { group: null, regions: ['featured'] },
  {
    group: 'UK',
    regions: ['london', 'reading', 'birmingham', 'manchester', 'leeds', 'liverpool', 'sheffield', 'newcastle', 'nottingham', 'leicester', 'bristol', 'cardiff', 'edinburgh', 'glasgow', 'aberdeen', 'belfast', 'southampton', 'brighton', 'oxford', 'cambridge', 'york', 'exeter', 'plymouth', 'swansea', 'norwich', 'coventry', 'inverness', 'dundee', 'derry'],
  },
  { group: 'Europe', regions: ['paris', 'berlin', 'amsterdam', 'madrid', 'rome', 'dublin', 'vienna', 'prague', 'warsaw', 'lisbon', 'stockholm', 'copenhagen', 'athens', 'brussels', 'zurich', 'oslo', 'helsinki', 'barcelona', 'munich', 'milan', 'hamburg', 'budapest', 'bucharest', 'sofia', 'reykjavik', 'zagreb', 'belgrade', 'bratislava', 'riga', 'vilnius', 'ljubljana', 'naples', 'porto', 'sarajevo', 'skopje', 'tirana', 'valletta', 'podgorica', 'chisinau', 'krakow', 'valencia', 'seville', 'lyon', 'turin', 'gdansk', 'bologna', 'marseille', 'cologne', 'wroclaw', 'florence', 'nice', 'stuttgart', 'genoa', 'bordeaux', 'dortmund', 'leipzig', 'nantes', 'toulouse', 'thessaloniki', 'gothenburg', 'palermo', 'bergen', 'dresden', 'zaragoza', 'bilbao', 'salzburg', 'innsbruck', 'graz', 'alicante', 'malaga', 'verona', 'hanover', 'malmo', 'granada', 'trieste', 'essen', 'aarhus', 'strasbourg', 'catania', 'murcia', 'ostrava', 'brno', 'padua', 'bari', 'vigo', 'poznan', 'timisoara', 'debrecen', 'plovdiv', 'varna', 'kosice', 'szeged', 'oulu', 'clujnapoca', 'split', 'tampere', 'trondheim', 'iasi', 'constanta', 'burgas', 'maribor', 'tromso', 'stavanger', 'odense', 'uppsala', 'rijeka', 'osijek', 'pristina', 'plzen', 'zadar', 'olomouc', 'liberec', 'banjaluka', 'mostar', 'tuzla', 'hradeckralove', 'pardubice', 'zenica', 'bihac', 'trebinje', 'jihlava', 'pula', 'kotor', 'ohrid', 'banskabystrica', 'sibenik', 'budva', 'bitola', 'zilina', 'presov', 'zvolen', 'trnava', 'karlovac', 'nitra', 'martin', 'varazdin', 'sibiu', 'targumures', 'bacau', 'oradea', 'arad', 'pitesti', 'galati', 'ploiesti', 'craiova', 'braila', 'buzau', 'botosani', 'satumare', 'suceava', 'vaslui', 'deva', 'hunedoara', 'resita', 'tulcea', 'bistrita', 'calarasi', 'giurgiu', 'slobozia', 'zalau', 'drobeta', 'focsani', 'piatra', 'baia', 'alba', 'turda', 'lugoj', 'medias', 'onesti', 'roman', 'mangalia', 'petrosani', 'slatina', 'barlad', 'tecuci', 'sighet', 'fagaras', 'albaiulia', 'targoviste', 'campina', 'medgidia', 'pascani', 'reghin', 'sfantugheorghe', 'miercureaciuc', 'targujiu', 'ramnicuvalcea', 'moinesti', 'comanesti', 'lupeni', 'sighisoara', 'gheorgheni', 'toplita', 'ludus', 'tarnaveni', 'blaj', 'sebes', 'aiud', 'cugir', 'orastie', 'simeria', 'brad', 'calan', 'hateg', 'vulcan', 'petrila', 'uricani', 'aninoasa', 'geoagiu', 'vinerea', 'sarmizegetusa', 'pui', 'baru', 'brezoi', 'calimanesti', 'baileolanesti', 'voineasa', 'motru', 'rovinari', 'bumbestijiu', 'novaci'] },
  { group: 'Americas', regions: ['newyork', 'losangeles', 'toronto', 'chicago', 'miami', 'mexicocity', 'saopaulo', 'sanfrancisco', 'vancouver', 'buenosaires', 'lima', 'montreal', 'bogota', 'santiago', 'atlanta', 'houston', 'seattle', 'boston', 'denver', 'dallas', 'phoenix', 'lasvegas', 'riodejaneiro', 'washington', 'sandiego', 'calgary', 'panamacity', 'ottawa', 'nashville', 'guadalajara', 'montevideo', 'portland', 'edmonton', 'havana', 'quito', 'minneapolis', 'detroit', 'winnipeg', 'medellin', 'charlotte', 'kansascity', 'sanjose', 'asuncion', 'baltimore', 'stlouis', 'santodomingo', 'lapaz', 'sacramento', 'guatemalacity', 'sansalvador', 'caracas', 'elpaso', 'tucson', 'albuquerque', 'tulsa', 'orlando', 'pittsburgh', 'cincinnati', 'fresno', 'columbus', 'memphis', 'milwaukee', 'monterrey', 'louisville', 'richmond', 'oklahomacity', 'saltlakecity', 'omaha', 'wichita', 'curitiba', 'recife', 'raleigh', 'cleveland', 'fortaleza', 'salvador', 'jacksonville', 'sanantonio', 'indianapolis', 'belohorizonte', 'portoalegre', 'manaus', 'mendoza', 'cali', 'cordoba', 'guayaquil', 'barranquilla', 'brasilia', 'santacruz', 'arequipa', 'trujillo', 'cartagena', 'puebla', 'tijuana', 'kingston', 'rosario', 'merida', 'hermosillo', 'cancun', 'cusco', 'bakersfield', 'riverside', 'stockton', 'lexington', 'boise', 'spokane', 'reno', 'buffalo', 'greensboro', 'plano', 'lincoln', 'anchorage', 'batonrouge', 'littlerock', 'knoxville', 'desmoines', 'jackson', 'chattanooga', 'augusta', 'mobile', 'huntsville', 'montgomery', 'shreveport', 'corpuschristi', 'lafayette', 'fortwayne', 'greenbay', 'amarillo', 'brownsville', 'modesto', 'oxnard', 'fontana', 'morenovalley', 'huntingtonbeach', 'glendale', 'aurora', 'grandprairie', 'sunnyvale', 'escondido', 'santarosa', 'visalia', 'salinas', 'hayward', 'concord', 'roseville', 'elkgrove', 'corona', 'lancaster', 'palmdale', 'pomona', 'torrance', 'pasadena', 'burbank', 'inglewood', 'downey', 'norwalk', 'fullerton', 'orange', 'oceanside', 'whittier', 'irvine', 'fremont', 'hialeah', 'garland', 'vallejo', 'berkeley', 'fairfield', 'antioch', 'milpitas', 'alameda', 'sanmateo', 'dalycity', 'santaclara', 'sanleandro', 'redwoodcity', 'mountainview', 'paloalto', 'cupertino', 'losaltos', 'menlopark', 'sanrafael', 'walnutcreek', 'novato', 'petaluma', 'vacaville', 'gilroy', 'morganhill', 'benicia', 'halfmoonbay', 'pacifica', 'southsanfrancisco', 'sanbruno', 'millbrae', 'burlingame', 'belmont', 'sancarlos', 'fostercity', 'colma', 'eastpaloalto', 'atherton', 'woodside', 'portolavalley', 'losgatos', 'campbell', 'saratoga', 'montesereno', 'losaltoshills', 'newark', 'unioncity', 'hillsborough', 'willowglen', 'almaden', 'emeraldhills', 'ladera', 'ranchocanada', 'skyline', 'elgranada', 'montara', 'mossbeach', 'pescadero'] },
  { group: 'Asia-Pacific', regions: ['tokyo', 'sydney', 'singapore', 'seoul', 'hongkong', 'bangkok', 'melbourne', 'osaka', 'mumbai', 'delhi', 'auckland', 'perth', 'brisbane', 'kualalumpur', 'jakarta', 'adelaide', 'hanoi', 'manila', 'taipei', 'beijing', 'shanghai', 'bangalore', 'karachi', 'chennai', 'hyderabad', 'guangzhou', 'christchurch', 'shenzhen', 'kolkata', 'nagoya', 'wellington', 'ahmedabad', 'pune', 'canberra', 'kathmandu', 'colombo', 'dhaka', 'kyoto', 'busan', 'fukuoka', 'surabaya', 'yangon', 'lahore', 'sapporo', 'bandung', 'cebu', 'islamabad', 'hochiminhcity', 'chiangmai', 'jaipur', 'goldcoast', 'danang', 'yogyakarta', 'lucknow', 'davao', 'hobart', 'darwin', 'chengdu', 'nagpur', 'wuhan', 'nanjing', 'tianjin', 'hangzhou', 'xian', 'suzhou', 'changsha', 'zhengzhou', 'chongqing', 'kunming', 'surat', 'indore', 'bhopal', 'patna', 'dalian', 'qingdao', 'kanpur', 'shenyang', 'harbin', 'kaohsiung', 'xiamen', 'fuzhou', 'kochi', 'nanchang', 'coimbatore', 'vadodara', 'shijiazhuang', 'taiyuan', 'makassar', 'palembang', 'semarang', 'sendai', 'medan', 'denpasar', 'phuket', 'mandalay', 'kuching', 'hue', 'siemreap', 'vientiane', 'thane', 'visakhapatnam', 'ludhiana', 'agra', 'ghaziabad', 'meerut', 'rajkot', 'nashik', 'aurangabad', 'jabalpur', 'gwalior', 'vijayawada', 'varanasi', 'madurai', 'mysuru', 'guwahati', 'thiruvananthapuram', 'kozhikode', 'warangal', 'guntur', 'tiruchirappalli', 'tirunelveli', 'kollam', 'thrissur', 'salem', 'nellore', 'kakinada', 'palakkad', 'aligarh', 'moradabad', 'saharanpur', 'gorakhpur', 'bareilly', 'bhiwandi', 'amravati', 'jodhpur', 'raipur', 'cuttack', 'bhubaneswar', 'dehradun', 'ranchi', 'jamshedpur', 'dhanbad', 'siliguri', 'gaya', 'bhagalpur', 'muzaffarpur', 'bikaner', 'ujjain', 'solapur', 'belagavi', 'hubballi', 'amritsar', 'prayagraj', 'srinagar', 'jalandhar', 'kalyan', 'dombivli', 'vasai', 'ulhasnagar', 'ambernath', 'badlapur', 'panvel', 'jamnagar', 'bhavnagar', 'durgapur', 'asansol', 'nanded', 'kolhapur', 'sangli', 'akola', 'jalgaon', 'latur', 'dhule', 'ahmednagar', 'chandrapur', 'parbhani', 'jalna', 'beed', 'yavatmal', 'wardha', 'gondia', 'bhandara', 'hingoli', 'washim', 'buldhana', 'gadchiroli', 'osmanabad', 'satara', 'ratnagiri', 'palghar', 'bhusawal', 'ichalkaranji', 'miraj', 'barshi', 'pandharpur', 'karad', 'islampur', 'vita', 'tasgaon', 'wai', 'mahabaleshwar', 'panchgani', 'phaltan', 'koregaon', 'dahiwadi', 'mhaswad', 'vaduj', 'jaysingpur', 'kurundwad', 'shirol', 'hatkanangle', 'gargoti', 'gadhinglaj', 'ajra', 'kagal', 'panhala', 'malkapur', 'shirala', 'walwa'] },
  { group: 'Middle East & Africa', regions: ['dubai', 'cairo', 'capetown', 'istanbul', 'johannesburg', 'nairobi', 'riyadh', 'doha', 'kuwaitcity', 'accra', 'casablanca', 'algiers', 'tunis', 'dakar', 'luanda', 'lagos', 'addisababa', 'muscat', 'beirut', 'amman', 'ankara', 'daressalaam', 'maputo', 'jeddah', 'kampala', 'lusaka', 'harare', 'manama', 'abidjan', 'kigali', 'windhoek', 'marrakech', 'alexandria', 'kinshasa', 'telaviv', 'durban', 'mombasa', 'khartoum', 'basra', 'pretoria', 'tripoli', 'abudhabi', 'antananarivo', 'gaborone', 'lilongwe', 'sharjah', 'rabat', 'fez', 'blantyre', 'bulawayo', 'kisumu', 'bamako', 'ouagadougou', 'mogadishu', 'djibouti', 'oran', 'abuja', 'kano', 'kumasi', 'douala', 'yaounde', 'baghdad', 'kabul', 'tehran', 'baku', 'tashkent', 'niamey', 'almaty', 'tbilisi', 'yerevan', 'nouakchott', 'bishkek', 'dushanbe', 'ashgabat', 'conakry', 'lome', 'cotonou', 'libreville', 'brazzaville', 'lubumbashi', 'ndola', 'mwanza', 'portharcourt', 'juba', 'bangui', 'arusha', 'dodoma', 'nakuru', 'eldoret', 'beira', 'toamasina', 'mutare', 'victoriafalls', 'bloemfontein', 'kitwe', 'giza', 'portsaid', 'suez', 'luxor', 'aswan', 'ismailia', 'faiyum', 'zagazig', 'tanta', 'mansoura', 'asyut', 'minya', 'damietta', 'benisuef', 'sohag', 'qena', 'agadir', 'tangier', 'meknes', 'oujda', 'kenitra', 'tetouan', 'safi', 'eljadida', 'mohammedia', 'khouribga', 'benimellal', 'nador', 'laayoune', 'dakhla', 'settat', 'berrechid', 'taza', 'larache', 'ksarelkebir', 'guelmim', 'errachidia', 'ouarzazate', 'ifrane', 'essaouira', 'blida', 'batna', 'setif', 'annaba', 'bejaia', 'tlemcen', 'mostaganem', 'ouargla', 'ghardaia', 'laghouat', 'biskra', 'chlef', 'tiaret', 'bechar', 'relizane', 'mascara', 'skikda', 'jijel', 'tebessa', 'medea', 'adrar', 'tamanrasset', 'boumerdes', 'tipaza', 'djelfa', 'msila', 'saida', 'guelma', 'mila', 'khenchela', 'tindouf', 'illizi', 'tiziouzou', 'eloued', 'aintemouchent', 'aindefla', 'bouira', 'bordjbouarreridj', 'naama', 'elbayadh', 'soukahras', 'eltarf', 'tissemsilt', 'touggourt', 'djanet', 'insalah', 'timimoun', 'bordjbadjimokhtar', 'elmenia', 'bordjomardriss', 'inguezzam', 'reggane', 'aoulef', 'timiaouine', 'tinzaouatine', 'debdeb', 'inamguel', 'fenoughil', 'zaouietkounta', 'akabli', 'bouda', 'tsabit', 'sali', 'abalessa', 'idles', 'tazrouk', 'arak', 'inekker', 'inamenas', 'ainguezzam', 'inghar', 'tit', 'talebbarakat', 'inzegmir', 'silet', 'amguid', 'ohanet', 'tiguentourine', 'hassimessaoud', 'metlili'] },
];
const REGIONS = REGION_GROUPS.flatMap(({ regions }) => regions);

// Region centres — a client-side mirror of the server-side table in
// server/providers/osint-webcams.js (WINDY_REGIONS). The endpoint never
// returns its own centre, and the panel needs it to fly the camera, so
// the two tables must stay in sync: the layer test pins every value to
// the server table's published lat/lon. 'featured' has no centre (a
// worldwide curated list), so it is deliberately absent here.
export const REGION_COORDS = Object.freeze({
  london: Object.freeze({ lat: 51.5074, lon: -0.1278 }),
  reading: Object.freeze({ lat: 51.4543, lon: -0.9781 }),
  birmingham: Object.freeze({ lat: 52.4862, lon: -1.8904 }),
  manchester: Object.freeze({ lat: 53.4808, lon: -2.2426 }),
  leeds: Object.freeze({ lat: 53.8008, lon: -1.5491 }),
  liverpool: Object.freeze({ lat: 53.4084, lon: -2.9916 }),
  sheffield: Object.freeze({ lat: 53.3811, lon: -1.4701 }),
  newcastle: Object.freeze({ lat: 54.9783, lon: -1.6178 }),
  nottingham: Object.freeze({ lat: 52.9548, lon: -1.1581 }),
  leicester: Object.freeze({ lat: 52.6348, lon: -1.1291 }),
  bristol: Object.freeze({ lat: 51.4545, lon: -2.5879 }),
  cardiff: Object.freeze({ lat: 51.4816, lon: -3.1791 }),
  edinburgh: Object.freeze({ lat: 55.9533, lon: -3.1883 }),
  glasgow: Object.freeze({ lat: 55.8642, lon: -4.2518 }),
  aberdeen: Object.freeze({ lat: 57.1497, lon: -2.0943 }),
  belfast: Object.freeze({ lat: 54.5973, lon: -5.9301 }),
  southampton: Object.freeze({ lat: 50.904, lon: -1.4044 }),
  brighton: Object.freeze({ lat: 50.8225, lon: -0.1372 }),
  oxford: Object.freeze({ lat: 51.752, lon: -1.2577 }),
  cambridge: Object.freeze({ lat: 52.2053, lon: 0.1218 }),
  york: Object.freeze({ lat: 53.959, lon: -1.0815 }),
  exeter: Object.freeze({ lat: 50.7184, lon: -3.5339 }),
  plymouth: Object.freeze({ lat: 50.3755, lon: -4.1427 }),
  swansea: Object.freeze({ lat: 51.6214, lon: -3.9436 }),
  norwich: Object.freeze({ lat: 52.6309, lon: 1.2974 }),
  coventry: Object.freeze({ lat: 52.4068, lon: -1.5197 }),
  inverness: Object.freeze({ lat: 57.4778, lon: -4.2247 }),
  dundee: Object.freeze({ lat: 56.462, lon: -2.9707 }),
  derry: Object.freeze({ lat: 54.9966, lon: -7.3086 }),
  paris: Object.freeze({ lat: 48.8566, lon: 2.3522 }),
  berlin: Object.freeze({ lat: 52.52, lon: 13.405 }),
  amsterdam: Object.freeze({ lat: 52.3676, lon: 4.9041 }),
  newyork: Object.freeze({ lat: 40.7128, lon: -74.006 }),
  losangeles: Object.freeze({ lat: 34.0522, lon: -118.2437 }),
  toronto: Object.freeze({ lat: 43.6532, lon: -79.3832 }),
  tokyo: Object.freeze({ lat: 35.6762, lon: 139.6503 }),
  sydney: Object.freeze({ lat: -33.8688, lon: 151.2093 }),
  singapore: Object.freeze({ lat: 1.3521, lon: 103.8198 }),
  dubai: Object.freeze({ lat: 25.2048, lon: 55.2708 }),
  madrid: Object.freeze({ lat: 40.4168, lon: -3.7038 }),
  rome: Object.freeze({ lat: 41.9028, lon: 12.4964 }),
  dublin: Object.freeze({ lat: 53.3498, lon: -6.2603 }),
  vienna: Object.freeze({ lat: 48.2082, lon: 16.3738 }),
  prague: Object.freeze({ lat: 50.0755, lon: 14.4378 }),
  warsaw: Object.freeze({ lat: 52.2297, lon: 21.0122 }),
  chicago: Object.freeze({ lat: 41.8781, lon: -87.6298 }),
  miami: Object.freeze({ lat: 25.7617, lon: -80.1918 }),
  mexicocity: Object.freeze({ lat: 19.4326, lon: -99.1332 }),
  saopaulo: Object.freeze({ lat: -23.5505, lon: -46.6333 }),
  seoul: Object.freeze({ lat: 37.5665, lon: 126.978 }),
  hongkong: Object.freeze({ lat: 22.3193, lon: 114.1694 }),
  bangkok: Object.freeze({ lat: 13.7563, lon: 100.5018 }),
  melbourne: Object.freeze({ lat: -37.8136, lon: 144.9631 }),
  cairo: Object.freeze({ lat: 30.0444, lon: 31.2357 }),
  capetown: Object.freeze({ lat: -33.9249, lon: 18.4241 }),
  lisbon: Object.freeze({ lat: 38.7223, lon: -9.1393 }),
  stockholm: Object.freeze({ lat: 59.3293, lon: 18.0686 }),
  copenhagen: Object.freeze({ lat: 55.6761, lon: 12.5683 }),
  athens: Object.freeze({ lat: 37.9838, lon: 23.7275 }),
  sanfrancisco: Object.freeze({ lat: 37.7749, lon: -122.4194 }),
  vancouver: Object.freeze({ lat: 49.2827, lon: -123.1207 }),
  buenosaires: Object.freeze({ lat: -34.6037, lon: -58.3816 }),
  lima: Object.freeze({ lat: -12.0464, lon: -77.0428 }),
  osaka: Object.freeze({ lat: 34.6937, lon: 135.5023 }),
  mumbai: Object.freeze({ lat: 19.076, lon: 72.8777 }),
  delhi: Object.freeze({ lat: 28.7041, lon: 77.1025 }),
  auckland: Object.freeze({ lat: -36.8485, lon: 174.7633 }),
  istanbul: Object.freeze({ lat: 41.0082, lon: 28.9784 }),
  johannesburg: Object.freeze({ lat: -26.2041, lon: 28.0473 }),
  nairobi: Object.freeze({ lat: -1.2921, lon: 36.8219 }),
  riyadh: Object.freeze({ lat: 24.7136, lon: 46.6753 }),
  brussels: Object.freeze({ lat: 50.8503, lon: 4.3517 }),
  zurich: Object.freeze({ lat: 47.3769, lon: 8.5417 }),
  oslo: Object.freeze({ lat: 59.9139, lon: 10.7522 }),
  helsinki: Object.freeze({ lat: 60.1699, lon: 24.9384 }),
  montreal: Object.freeze({ lat: 45.5019, lon: -73.5674 }),
  bogota: Object.freeze({ lat: 4.711, lon: -74.0721 }),
  santiago: Object.freeze({ lat: -33.4489, lon: -70.6693 }),
  atlanta: Object.freeze({ lat: 33.749, lon: -84.388 }),
  perth: Object.freeze({ lat: -31.9505, lon: 115.8605 }),
  brisbane: Object.freeze({ lat: -27.4698, lon: 153.0251 }),
  kualalumpur: Object.freeze({ lat: 3.139, lon: 101.6869 }),
  jakarta: Object.freeze({ lat: -6.2088, lon: 106.8456 }),
  doha: Object.freeze({ lat: 25.2854, lon: 51.531 }),
  kuwaitcity: Object.freeze({ lat: 29.3759, lon: 47.9774 }),
  accra: Object.freeze({ lat: 5.6037, lon: -0.187 }),
  casablanca: Object.freeze({ lat: 33.5731, lon: -7.5898 }),
  barcelona: Object.freeze({ lat: 41.3874, lon: 2.1686 }),
  munich: Object.freeze({ lat: 48.1351, lon: 11.582 }),
  milan: Object.freeze({ lat: 45.4642, lon: 9.19 }),
  hamburg: Object.freeze({ lat: 53.5511, lon: 9.9937 }),
  houston: Object.freeze({ lat: 29.7604, lon: -95.3698 }),
  seattle: Object.freeze({ lat: 47.6062, lon: -122.3321 }),
  boston: Object.freeze({ lat: 42.3601, lon: -71.0589 }),
  denver: Object.freeze({ lat: 39.7392, lon: -104.9903 }),
  adelaide: Object.freeze({ lat: -34.9285, lon: 138.6007 }),
  hanoi: Object.freeze({ lat: 21.0278, lon: 105.8342 }),
  manila: Object.freeze({ lat: 14.5995, lon: 120.9842 }),
  taipei: Object.freeze({ lat: 25.033, lon: 121.5654 }),
  algiers: Object.freeze({ lat: 36.7538, lon: 3.0588 }),
  tunis: Object.freeze({ lat: 36.8065, lon: 10.1815 }),
  dakar: Object.freeze({ lat: 14.7167, lon: -17.4677 }),
  luanda: Object.freeze({ lat: -8.8383, lon: 13.2344 }),
  budapest: Object.freeze({ lat: 47.4979, lon: 19.0402 }),
  bucharest: Object.freeze({ lat: 44.4268, lon: 26.1025 }),
  sofia: Object.freeze({ lat: 42.6977, lon: 23.3219 }),
  reykjavik: Object.freeze({ lat: 64.1466, lon: -21.9426 }),
  dallas: Object.freeze({ lat: 32.7767, lon: -96.797 }),
  phoenix: Object.freeze({ lat: 33.4484, lon: -112.074 }),
  lasvegas: Object.freeze({ lat: 36.1699, lon: -115.1398 }),
  riodejaneiro: Object.freeze({ lat: -22.9068, lon: -43.1729 }),
  beijing: Object.freeze({ lat: 39.9042, lon: 116.4074 }),
  shanghai: Object.freeze({ lat: 31.2304, lon: 121.4737 }),
  bangalore: Object.freeze({ lat: 12.9716, lon: 77.5946 }),
  karachi: Object.freeze({ lat: 24.8608, lon: 67.0011 }),
  lagos: Object.freeze({ lat: 6.5244, lon: 3.3792 }),
  addisababa: Object.freeze({ lat: 8.9806, lon: 38.7578 }),
  muscat: Object.freeze({ lat: 23.588, lon: 58.3829 }),
  beirut: Object.freeze({ lat: 33.8938, lon: 35.5016 }),
  zagreb: Object.freeze({ lat: 45.815, lon: 15.9819 }),
  belgrade: Object.freeze({ lat: 44.8176, lon: 20.4633 }),
  bratislava: Object.freeze({ lat: 48.1486, lon: 17.1077 }),
  riga: Object.freeze({ lat: 56.9496, lon: 24.1052 }),
  washington: Object.freeze({ lat: 38.9072, lon: -77.0369 }),
  sandiego: Object.freeze({ lat: 32.7157, lon: -117.1611 }),
  calgary: Object.freeze({ lat: 51.0447, lon: -114.0719 }),
  panamacity: Object.freeze({ lat: 8.9824, lon: -79.5199 }),
  chennai: Object.freeze({ lat: 13.0827, lon: 80.2707 }),
  hyderabad: Object.freeze({ lat: 17.385, lon: 78.4867 }),
  guangzhou: Object.freeze({ lat: 23.1291, lon: 113.2644 }),
  christchurch: Object.freeze({ lat: -43.5321, lon: 172.6362 }),
  amman: Object.freeze({ lat: 31.9454, lon: 35.9284 }),
  ankara: Object.freeze({ lat: 39.9334, lon: 32.8597 }),
  daressalaam: Object.freeze({ lat: -6.7924, lon: 39.2083 }),
  maputo: Object.freeze({ lat: -25.9692, lon: 32.5732 }),
  vilnius: Object.freeze({ lat: 54.6872, lon: 25.2797 }),
  ljubljana: Object.freeze({ lat: 46.0569, lon: 14.5058 }),
  naples: Object.freeze({ lat: 40.8518, lon: 14.2681 }),
  porto: Object.freeze({ lat: 41.1579, lon: -8.6291 }),
  ottawa: Object.freeze({ lat: 45.4215, lon: -75.6972 }),
  nashville: Object.freeze({ lat: 36.1627, lon: -86.7816 }),
  guadalajara: Object.freeze({ lat: 20.6597, lon: -103.3496 }),
  montevideo: Object.freeze({ lat: -34.9011, lon: -56.1645 }),
  shenzhen: Object.freeze({ lat: 22.5431, lon: 114.0579 }),
  kolkata: Object.freeze({ lat: 22.5726, lon: 88.3639 }),
  nagoya: Object.freeze({ lat: 35.1815, lon: 136.9066 }),
  wellington: Object.freeze({ lat: -41.2866, lon: 174.7756 }),
  jeddah: Object.freeze({ lat: 21.4858, lon: 39.1925 }),
  kampala: Object.freeze({ lat: 0.3476, lon: 32.5825 }),
  lusaka: Object.freeze({ lat: -15.3875, lon: 28.3228 }),
  harare: Object.freeze({ lat: -17.8252, lon: 31.0335 }),
  sarajevo: Object.freeze({ lat: 43.8563, lon: 18.4131 }),
  skopje: Object.freeze({ lat: 41.9981, lon: 21.4254 }),
  tirana: Object.freeze({ lat: 41.3275, lon: 19.8187 }),
  valletta: Object.freeze({ lat: 35.8989, lon: 14.5146 }),
  portland: Object.freeze({ lat: 45.5152, lon: -122.6784 }),
  edmonton: Object.freeze({ lat: 53.5461, lon: -113.4938 }),
  havana: Object.freeze({ lat: 23.1136, lon: -82.3666 }),
  quito: Object.freeze({ lat: -0.1807, lon: -78.4678 }),
  ahmedabad: Object.freeze({ lat: 23.0225, lon: 72.5714 }),
  pune: Object.freeze({ lat: 18.5204, lon: 73.8567 }),
  canberra: Object.freeze({ lat: -35.2809, lon: 149.13 }),
  kathmandu: Object.freeze({ lat: 27.7103, lon: 85.3222 }),
  manama: Object.freeze({ lat: 26.2285, lon: 50.586 }),
  abidjan: Object.freeze({ lat: 5.3599, lon: -4.0083 }),
  kigali: Object.freeze({ lat: -1.9403, lon: 29.8739 }),
  windhoek: Object.freeze({ lat: -22.5609, lon: 17.0658 }),
  podgorica: Object.freeze({ lat: 42.4304, lon: 19.2594 }),
  chisinau: Object.freeze({ lat: 47.0105, lon: 28.8638 }),
  krakow: Object.freeze({ lat: 50.0647, lon: 19.945 }),
  valencia: Object.freeze({ lat: 39.4699, lon: -0.3763 }),
  minneapolis: Object.freeze({ lat: 44.9778, lon: -93.265 }),
  detroit: Object.freeze({ lat: 42.3314, lon: -83.0458 }),
  winnipeg: Object.freeze({ lat: 49.8951, lon: -97.1384 }),
  medellin: Object.freeze({ lat: 6.2442, lon: -75.5812 }),
  colombo: Object.freeze({ lat: 6.9271, lon: 79.8612 }),
  dhaka: Object.freeze({ lat: 23.8103, lon: 90.4125 }),
  kyoto: Object.freeze({ lat: 35.0116, lon: 135.7681 }),
  busan: Object.freeze({ lat: 35.1796, lon: 129.0756 }),
  marrakech: Object.freeze({ lat: 31.6295, lon: -7.9811 }),
  alexandria: Object.freeze({ lat: 31.2001, lon: 29.9187 }),
  kinshasa: Object.freeze({ lat: -4.4419, lon: 15.2663 }),
  telaviv: Object.freeze({ lat: 32.0853, lon: 34.7818 }),
  seville: Object.freeze({ lat: 37.3891, lon: -5.9845 }),
  lyon: Object.freeze({ lat: 45.764, lon: 4.8357 }),
  turin: Object.freeze({ lat: 45.0703, lon: 7.6869 }),
  gdansk: Object.freeze({ lat: 54.352, lon: 18.6466 }),
  charlotte: Object.freeze({ lat: 35.2271, lon: -80.8431 }),
  kansascity: Object.freeze({ lat: 39.0997, lon: -94.5786 }),
  sanjose: Object.freeze({ lat: 9.9281, lon: -84.0907 }),
  asuncion: Object.freeze({ lat: -25.2637, lon: -57.5759 }),
  fukuoka: Object.freeze({ lat: 33.5902, lon: 130.4017 }),
  surabaya: Object.freeze({ lat: -7.2575, lon: 112.7521 }),
  yangon: Object.freeze({ lat: 16.8409, lon: 96.1735 }),
  lahore: Object.freeze({ lat: 31.5497, lon: 74.3436 }),
  durban: Object.freeze({ lat: -29.8587, lon: 31.0218 }),
  mombasa: Object.freeze({ lat: -4.0435, lon: 39.6682 }),
  khartoum: Object.freeze({ lat: 15.5007, lon: 32.5599 }),
  basra: Object.freeze({ lat: 30.5085, lon: 47.7804 }),
  bologna: Object.freeze({ lat: 44.4949, lon: 11.3426 }),
  marseille: Object.freeze({ lat: 43.2965, lon: 5.3698 }),
  cologne: Object.freeze({ lat: 50.9375, lon: 6.9603 }),
  wroclaw: Object.freeze({ lat: 51.1079, lon: 17.0385 }),
  baltimore: Object.freeze({ lat: 39.2904, lon: -76.6122 }),
  stlouis: Object.freeze({ lat: 38.627, lon: -90.1994 }),
  santodomingo: Object.freeze({ lat: 18.4861, lon: -69.9312 }),
  lapaz: Object.freeze({ lat: -16.4897, lon: -68.1193 }),
  sapporo: Object.freeze({ lat: 43.0618, lon: 141.3545 }),
  bandung: Object.freeze({ lat: -6.9175, lon: 107.6191 }),
  cebu: Object.freeze({ lat: 10.3157, lon: 123.8854 }),
  islamabad: Object.freeze({ lat: 33.7294, lon: 73.0931 }),
  pretoria: Object.freeze({ lat: -25.7479, lon: 28.2293 }),
  tripoli: Object.freeze({ lat: 32.8966, lon: 13.1938 }),
  abudhabi: Object.freeze({ lat: 24.4539, lon: 54.3773 }),
  antananarivo: Object.freeze({ lat: -18.8792, lon: 47.5079 }),
  florence: Object.freeze({ lat: 43.7696, lon: 11.2558 }),
  nice: Object.freeze({ lat: 43.695, lon: 7.2712 }),
  stuttgart: Object.freeze({ lat: 48.7758, lon: 9.1829 }),
  genoa: Object.freeze({ lat: 44.4056, lon: 8.9463 }),
  sacramento: Object.freeze({ lat: 38.5816, lon: -121.4944 }),
  guatemalacity: Object.freeze({ lat: 14.6349, lon: -90.5069 }),
  sansalvador: Object.freeze({ lat: 13.6929, lon: -89.2182 }),
  caracas: Object.freeze({ lat: 10.4806, lon: -66.9036 }),
  hochiminhcity: Object.freeze({ lat: 10.8231, lon: 106.6297 }),
  chiangmai: Object.freeze({ lat: 18.7883, lon: 98.9853 }),
  jaipur: Object.freeze({ lat: 26.9124, lon: 75.7873 }),
  goldcoast: Object.freeze({ lat: -28.0167, lon: 153.4 }),
  gaborone: Object.freeze({ lat: -24.6282, lon: 25.9231 }),
  lilongwe: Object.freeze({ lat: -13.9626, lon: 33.7741 }),
  sharjah: Object.freeze({ lat: 25.3463, lon: 55.4209 }),
  rabat: Object.freeze({ lat: 34.0209, lon: -6.8416 }),
  bordeaux: Object.freeze({ lat: 44.8378, lon: -0.5792 }),
  dortmund: Object.freeze({ lat: 51.5136, lon: 7.4653 }),
  leipzig: Object.freeze({ lat: 51.3397, lon: 12.3731 }),
  nantes: Object.freeze({ lat: 47.2184, lon: -1.5536 }),
  elpaso: Object.freeze({ lat: 31.7619, lon: -106.485 }),
  tucson: Object.freeze({ lat: 32.2217, lon: -110.9265 }),
  albuquerque: Object.freeze({ lat: 35.0844, lon: -106.6504 }),
  tulsa: Object.freeze({ lat: 36.154, lon: -95.9928 }),
  danang: Object.freeze({ lat: 16.0544, lon: 108.2022 }),
  yogyakarta: Object.freeze({ lat: -7.7956, lon: 110.3695 }),
  lucknow: Object.freeze({ lat: 26.8467, lon: 80.9462 }),
  davao: Object.freeze({ lat: 7.1907, lon: 125.4553 }),
  fez: Object.freeze({ lat: 34.0181, lon: -5.0078 }),
  blantyre: Object.freeze({ lat: -15.7861, lon: 35.0058 }),
  bulawayo: Object.freeze({ lat: -20.1325, lon: 28.6265 }),
  kisumu: Object.freeze({ lat: -0.0917, lon: 34.768 }),
  toulouse: Object.freeze({ lat: 43.6047, lon: 1.4442 }),
  thessaloniki: Object.freeze({ lat: 40.6401, lon: 22.9444 }),
  gothenburg: Object.freeze({ lat: 57.7089, lon: 11.9746 }),
  palermo: Object.freeze({ lat: 38.1157, lon: 13.3615 }),
  orlando: Object.freeze({ lat: 28.5383, lon: -81.3792 }),
  pittsburgh: Object.freeze({ lat: 40.4406, lon: -79.9959 }),
  cincinnati: Object.freeze({ lat: 39.1031, lon: -84.512 }),
  fresno: Object.freeze({ lat: 36.7378, lon: -119.7871 }),
  hobart: Object.freeze({ lat: -42.8821, lon: 147.3272 }),
  darwin: Object.freeze({ lat: -12.4634, lon: 130.8456 }),
  chengdu: Object.freeze({ lat: 30.5728, lon: 104.0668 }),
  nagpur: Object.freeze({ lat: 21.1458, lon: 79.0882 }),
  bamako: Object.freeze({ lat: 12.6392, lon: -8.0029 }),
  ouagadougou: Object.freeze({ lat: 12.3714, lon: -1.5197 }),
  mogadishu: Object.freeze({ lat: 2.0469, lon: 45.3182 }),
  djibouti: Object.freeze({ lat: 11.5721, lon: 43.1456 }),
  bergen: Object.freeze({ lat: 60.393, lon: 5.3232 }),
  dresden: Object.freeze({ lat: 51.0504, lon: 13.7373 }),
  zaragoza: Object.freeze({ lat: 41.6488, lon: -0.8891 }),
  bilbao: Object.freeze({ lat: 43.263, lon: -2.935 }),
  columbus: Object.freeze({ lat: 39.9612, lon: -82.9988 }),
  memphis: Object.freeze({ lat: 35.1495, lon: -90.049 }),
  milwaukee: Object.freeze({ lat: 43.0389, lon: -87.9065 }),
  monterrey: Object.freeze({ lat: 25.6866, lon: -100.3161 }),
  wuhan: Object.freeze({ lat: 30.5928, lon: 114.3055 }),
  nanjing: Object.freeze({ lat: 32.0603, lon: 118.7969 }),
  tianjin: Object.freeze({ lat: 39.3434, lon: 117.3616 }),
  hangzhou: Object.freeze({ lat: 30.2741, lon: 120.1551 }),
  oran: Object.freeze({ lat: 35.6969, lon: -0.6331 }),
  abuja: Object.freeze({ lat: 9.0765, lon: 7.3986 }),
  kano: Object.freeze({ lat: 12.0022, lon: 8.592 }),
  kumasi: Object.freeze({ lat: 6.6885, lon: -1.6244 }),
  salzburg: Object.freeze({ lat: 47.8095, lon: 13.055 }),
  innsbruck: Object.freeze({ lat: 47.2692, lon: 11.4041 }),
  graz: Object.freeze({ lat: 47.0707, lon: 15.4395 }),
  alicante: Object.freeze({ lat: 38.3452, lon: -0.4815 }),
  louisville: Object.freeze({ lat: 38.2527, lon: -85.7585 }),
  richmond: Object.freeze({ lat: 37.5407, lon: -77.436 }),
  oklahomacity: Object.freeze({ lat: 35.4676, lon: -97.5164 }),
  saltlakecity: Object.freeze({ lat: 40.7608, lon: -111.891 }),
  xian: Object.freeze({ lat: 34.3416, lon: 108.9398 }),
  suzhou: Object.freeze({ lat: 31.2989, lon: 120.5853 }),
  changsha: Object.freeze({ lat: 28.2282, lon: 112.9388 }),
  zhengzhou: Object.freeze({ lat: 34.7472, lon: 113.6254 }),
  douala: Object.freeze({ lat: 4.0511, lon: 9.7679 }),
  yaounde: Object.freeze({ lat: 3.848, lon: 11.5021 }),
  baghdad: Object.freeze({ lat: 33.3152, lon: 44.3661 }),
  kabul: Object.freeze({ lat: 34.5553, lon: 69.2075 }),
  malaga: Object.freeze({ lat: 36.7213, lon: -4.4214 }),
  verona: Object.freeze({ lat: 45.4384, lon: 10.9916 }),
  hanover: Object.freeze({ lat: 52.3759, lon: 9.732 }),
  malmo: Object.freeze({ lat: 55.605, lon: 13.0038 }),
  omaha: Object.freeze({ lat: 41.2565, lon: -95.9345 }),
  wichita: Object.freeze({ lat: 37.6872, lon: -97.3301 }),
  curitiba: Object.freeze({ lat: -25.4284, lon: -49.2733 }),
  recife: Object.freeze({ lat: -8.0476, lon: -34.877 }),
  chongqing: Object.freeze({ lat: 29.563, lon: 106.5516 }),
  kunming: Object.freeze({ lat: 24.8801, lon: 102.8329 }),
  surat: Object.freeze({ lat: 21.1702, lon: 72.8311 }),
  indore: Object.freeze({ lat: 22.7196, lon: 75.8577 }),
  tehran: Object.freeze({ lat: 35.6892, lon: 51.389 }),
  baku: Object.freeze({ lat: 40.4093, lon: 49.8671 }),
  tashkent: Object.freeze({ lat: 41.2995, lon: 69.2401 }),
  niamey: Object.freeze({ lat: 13.5126, lon: 2.1128 }),
  granada: Object.freeze({ lat: 37.1773, lon: -3.5986 }),
  trieste: Object.freeze({ lat: 45.6495, lon: 13.7768 }),
  essen: Object.freeze({ lat: 51.4556, lon: 7.0116 }),
  aarhus: Object.freeze({ lat: 56.1629, lon: 10.2039 }),
  raleigh: Object.freeze({ lat: 35.7796, lon: -78.6382 }),
  cleveland: Object.freeze({ lat: 41.4993, lon: -81.6944 }),
  fortaleza: Object.freeze({ lat: -3.7319, lon: -38.5267 }),
  salvador: Object.freeze({ lat: -12.9777, lon: -38.5016 }),
  bhopal: Object.freeze({ lat: 23.2599, lon: 77.4126 }),
  patna: Object.freeze({ lat: 25.5941, lon: 85.1376 }),
  dalian: Object.freeze({ lat: 38.914, lon: 121.6147 }),
  qingdao: Object.freeze({ lat: 36.0671, lon: 120.3826 }),
  almaty: Object.freeze({ lat: 43.222, lon: 76.8512 }),
  tbilisi: Object.freeze({ lat: 41.7151, lon: 44.8271 }),
  yerevan: Object.freeze({ lat: 40.1792, lon: 44.4991 }),
  nouakchott: Object.freeze({ lat: 18.0858, lon: -15.9785 }),
  strasbourg: Object.freeze({ lat: 48.5734, lon: 7.7521 }),
  catania: Object.freeze({ lat: 37.5079, lon: 15.083 }),
  murcia: Object.freeze({ lat: 37.9922, lon: -1.1307 }),
  ostrava: Object.freeze({ lat: 49.8209, lon: 18.2625 }),
  jacksonville: Object.freeze({ lat: 30.3322, lon: -81.6557 }),
  sanantonio: Object.freeze({ lat: 29.4241, lon: -98.4936 }),
  indianapolis: Object.freeze({ lat: 39.7684, lon: -86.1581 }),
  belohorizonte: Object.freeze({ lat: -19.9167, lon: -43.9345 }),
  kanpur: Object.freeze({ lat: 26.4499, lon: 80.3319 }),
  shenyang: Object.freeze({ lat: 41.8057, lon: 123.4315 }),
  harbin: Object.freeze({ lat: 45.8038, lon: 126.5349 }),
  kaohsiung: Object.freeze({ lat: 22.6273, lon: 120.3014 }),
  bishkek: Object.freeze({ lat: 42.8746, lon: 74.5698 }),
  dushanbe: Object.freeze({ lat: 38.5598, lon: 68.787 }),
  ashgabat: Object.freeze({ lat: 37.9601, lon: 58.3261 }),
  conakry: Object.freeze({ lat: 9.6412, lon: -13.5784 }),
  brno: Object.freeze({ lat: 49.1951, lon: 16.6068 }),
  padua: Object.freeze({ lat: 45.4064, lon: 11.8768 }),
  bari: Object.freeze({ lat: 41.1171, lon: 16.8719 }),
  vigo: Object.freeze({ lat: 42.2406, lon: -8.7207 }),
  portoalegre: Object.freeze({ lat: -30.0346, lon: -51.2177 }),
  manaus: Object.freeze({ lat: -3.119, lon: -60.0217 }),
  mendoza: Object.freeze({ lat: -32.8908, lon: -68.8272 }),
  cali: Object.freeze({ lat: 3.4516, lon: -76.532 }),
  xiamen: Object.freeze({ lat: 24.4798, lon: 118.0894 }),
  fuzhou: Object.freeze({ lat: 26.0745, lon: 119.2965 }),
  kochi: Object.freeze({ lat: 9.9312, lon: 76.2673 }),
  nanchang: Object.freeze({ lat: 28.682, lon: 115.858 }),
  lome: Object.freeze({ lat: 6.1375, lon: 1.2221 }),
  cotonou: Object.freeze({ lat: 6.3703, lon: 2.3912 }),
  libreville: Object.freeze({ lat: 0.4162, lon: 9.4673 }),
  brazzaville: Object.freeze({ lat: -4.2634, lon: 15.2429 }),
  poznan: Object.freeze({ lat: 52.4064, lon: 16.9252 }),
  timisoara: Object.freeze({ lat: 45.7489, lon: 21.2087 }),
  debrecen: Object.freeze({ lat: 47.5316, lon: 21.6273 }),
  plovdiv: Object.freeze({ lat: 42.1354, lon: 24.7453 }),
  cordoba: Object.freeze({ lat: -31.4201, lon: -64.1888 }),
  guayaquil: Object.freeze({ lat: -2.1962, lon: -79.8862 }),
  barranquilla: Object.freeze({ lat: 10.9639, lon: -74.7964 }),
  brasilia: Object.freeze({ lat: -15.7939, lon: -47.8828 }),
  coimbatore: Object.freeze({ lat: 11.0168, lon: 76.9558 }),
  vadodara: Object.freeze({ lat: 22.3072, lon: 73.1812 }),
  shijiazhuang: Object.freeze({ lat: 38.0428, lon: 114.5149 }),
  taiyuan: Object.freeze({ lat: 37.8706, lon: 112.5489 }),
  lubumbashi: Object.freeze({ lat: -11.6647, lon: 27.4794 }),
  ndola: Object.freeze({ lat: -12.9587, lon: 28.6366 }),
  mwanza: Object.freeze({ lat: -2.5164, lon: 32.9175 }),
  portharcourt: Object.freeze({ lat: 5.0159, lon: 6.9728 }),
  varna: Object.freeze({ lat: 43.2141, lon: 27.9147 }),
  kosice: Object.freeze({ lat: 48.7164, lon: 21.2611 }),
  szeged: Object.freeze({ lat: 46.253, lon: 20.1414 }),
  oulu: Object.freeze({ lat: 65.0121, lon: 25.4651 }),
  santacruz: Object.freeze({ lat: -17.7833, lon: -63.1821 }),
  arequipa: Object.freeze({ lat: -16.409, lon: -71.5375 }),
  trujillo: Object.freeze({ lat: -8.1091, lon: -79.0215 }),
  cartagena: Object.freeze({ lat: 10.391, lon: -75.4794 }),
  makassar: Object.freeze({ lat: -5.1477, lon: 119.4327 }),
  palembang: Object.freeze({ lat: -2.9909, lon: 104.7566 }),
  semarang: Object.freeze({ lat: -6.9667, lon: 110.4167 }),
  sendai: Object.freeze({ lat: 38.2682, lon: 140.8694 }),
  juba: Object.freeze({ lat: 4.8594, lon: 31.5713 }),
  bangui: Object.freeze({ lat: 4.3947, lon: 18.5582 }),
  arusha: Object.freeze({ lat: -3.3869, lon: 36.683 }),
  dodoma: Object.freeze({ lat: -6.163, lon: 35.7516 }),
  clujnapoca: Object.freeze({ lat: 46.7712, lon: 23.6236 }),
  split: Object.freeze({ lat: 43.5081, lon: 16.4402 }),
  tampere: Object.freeze({ lat: 61.4978, lon: 23.761 }),
  trondheim: Object.freeze({ lat: 63.4305, lon: 10.3951 }),
  puebla: Object.freeze({ lat: 19.0414, lon: -98.2063 }),
  tijuana: Object.freeze({ lat: 32.5149, lon: -117.0382 }),
  kingston: Object.freeze({ lat: 17.9712, lon: -76.7936 }),
  rosario: Object.freeze({ lat: -32.9442, lon: -60.6505 }),
  medan: Object.freeze({ lat: 3.5952, lon: 98.6722 }),
  denpasar: Object.freeze({ lat: -8.6705, lon: 115.2126 }),
  phuket: Object.freeze({ lat: 7.8804, lon: 98.3923 }),
  mandalay: Object.freeze({ lat: 21.9588, lon: 96.0891 }),
  nakuru: Object.freeze({ lat: -0.3031, lon: 36.08 }),
  eldoret: Object.freeze({ lat: 0.5143, lon: 35.2698 }),
  beira: Object.freeze({ lat: -19.8436, lon: 34.8389 }),
  toamasina: Object.freeze({ lat: -18.1492, lon: 49.4023 }),
  iasi: Object.freeze({ lat: 47.1585, lon: 27.6014 }),
  constanta: Object.freeze({ lat: 44.1598, lon: 28.6348 }),
  burgas: Object.freeze({ lat: 42.5048, lon: 27.4626 }),
  maribor: Object.freeze({ lat: 46.5547, lon: 15.6459 }),
  merida: Object.freeze({ lat: 20.9674, lon: -89.5926 }),
  hermosillo: Object.freeze({ lat: 29.0729, lon: -110.9559 }),
  cancun: Object.freeze({ lat: 21.1619, lon: -86.8515 }),
  cusco: Object.freeze({ lat: -13.5319, lon: -71.9675 }),
  kuching: Object.freeze({ lat: 1.5497, lon: 110.3593 }),
  hue: Object.freeze({ lat: 16.4637, lon: 107.5909 }),
  siemreap: Object.freeze({ lat: 13.3633, lon: 103.8564 }),
  vientiane: Object.freeze({ lat: 17.9757, lon: 102.6331 }),
  mutare: Object.freeze({ lat: -18.9707, lon: 32.6709 }),
  victoriafalls: Object.freeze({ lat: -17.9243, lon: 25.8572 }),
  bloemfontein: Object.freeze({ lat: -29.0852, lon: 26.1596 }),
  kitwe: Object.freeze({ lat: -12.8024, lon: 28.2132 }),
  tromso: Object.freeze({ lat: 69.6492, lon: 18.9553 }),
  stavanger: Object.freeze({ lat: 58.97, lon: 5.7331 }),
  odense: Object.freeze({ lat: 55.4038, lon: 10.4024 }),
  uppsala: Object.freeze({ lat: 59.8586, lon: 17.6389 }),
  bakersfield: Object.freeze({ lat: 35.3733, lon: -119.0187 }),
  riverside: Object.freeze({ lat: 33.9533, lon: -117.3962 }),
  stockton: Object.freeze({ lat: 37.9577, lon: -121.2908 }),
  lexington: Object.freeze({ lat: 38.0406, lon: -84.5037 }),
  thane: Object.freeze({ lat: 19.2183, lon: 72.9781 }),
  visakhapatnam: Object.freeze({ lat: 17.6868, lon: 83.2185 }),
  ludhiana: Object.freeze({ lat: 30.901, lon: 75.8573 }),
  agra: Object.freeze({ lat: 27.1767, lon: 78.0081 }),
  giza: Object.freeze({ lat: 30.0131, lon: 31.2089 }),
  portsaid: Object.freeze({ lat: 31.2653, lon: 32.3019 }),
  suez: Object.freeze({ lat: 29.9668, lon: 32.5498 }),
  luxor: Object.freeze({ lat: 25.6872, lon: 32.6396 }),
  rijeka: Object.freeze({ lat: 45.3271, lon: 14.4422 }),
  osijek: Object.freeze({ lat: 45.555, lon: 18.6955 }),
  pristina: Object.freeze({ lat: 42.6629, lon: 21.1655 }),
  plzen: Object.freeze({ lat: 49.7384, lon: 13.3736 }),
  boise: Object.freeze({ lat: 43.615, lon: -116.2023 }),
  spokane: Object.freeze({ lat: 47.6588, lon: -117.426 }),
  reno: Object.freeze({ lat: 39.5296, lon: -119.8138 }),
  buffalo: Object.freeze({ lat: 42.8864, lon: -78.8784 }),
  ghaziabad: Object.freeze({ lat: 28.6692, lon: 77.4538 }),
  meerut: Object.freeze({ lat: 28.9845, lon: 77.7064 }),
  rajkot: Object.freeze({ lat: 22.3039, lon: 70.8022 }),
  nashik: Object.freeze({ lat: 19.9975, lon: 73.7898 }),
  aswan: Object.freeze({ lat: 24.0889, lon: 32.8998 }),
  ismailia: Object.freeze({ lat: 30.5965, lon: 32.2715 }),
  faiyum: Object.freeze({ lat: 29.3084, lon: 30.8428 }),
  zagazig: Object.freeze({ lat: 30.5877, lon: 31.502 }),
  zadar: Object.freeze({ lat: 44.1194, lon: 15.2314 }),
  olomouc: Object.freeze({ lat: 49.5938, lon: 17.2509 }),
  liberec: Object.freeze({ lat: 50.7671, lon: 15.0562 }),
  banjaluka: Object.freeze({ lat: 44.7722, lon: 17.191 }),
  greensboro: Object.freeze({ lat: 36.0726, lon: -79.792 }),
  plano: Object.freeze({ lat: 33.0198, lon: -96.6989 }),
  lincoln: Object.freeze({ lat: 40.8136, lon: -96.7026 }),
  anchorage: Object.freeze({ lat: 61.2181, lon: -149.9003 }),
  aurangabad: Object.freeze({ lat: 19.8762, lon: 75.3433 }),
  jabalpur: Object.freeze({ lat: 23.1815, lon: 79.9864 }),
  gwalior: Object.freeze({ lat: 26.2183, lon: 78.1828 }),
  vijayawada: Object.freeze({ lat: 16.5062, lon: 80.648 }),
  tanta: Object.freeze({ lat: 30.7865, lon: 31.0004 }),
  mansoura: Object.freeze({ lat: 31.0409, lon: 31.3785 }),
  asyut: Object.freeze({ lat: 27.1783, lon: 31.1859 }),
  minya: Object.freeze({ lat: 28.1099, lon: 30.7503 }),
  mostar: Object.freeze({ lat: 43.3438, lon: 17.8078 }),
  tuzla: Object.freeze({ lat: 44.5384, lon: 18.6671 }),
  hradeckralove: Object.freeze({ lat: 50.2092, lon: 15.8328 }),
  pardubice: Object.freeze({ lat: 50.0343, lon: 15.7812 }),
  batonrouge: Object.freeze({ lat: 30.4515, lon: -91.1546 }),
  littlerock: Object.freeze({ lat: 34.7465, lon: -92.2896 }),
  knoxville: Object.freeze({ lat: 35.9606, lon: -83.9207 }),
  desmoines: Object.freeze({ lat: 41.5868, lon: -93.625 }),
  varanasi: Object.freeze({ lat: 25.3176, lon: 82.9739 }),
  madurai: Object.freeze({ lat: 9.9252, lon: 78.1198 }),
  mysuru: Object.freeze({ lat: 12.2958, lon: 76.6394 }),
  guwahati: Object.freeze({ lat: 26.1445, lon: 91.7362 }),
  damietta: Object.freeze({ lat: 31.4175, lon: 31.8144 }),
  benisuef: Object.freeze({ lat: 29.0661, lon: 31.0994 }),
  sohag: Object.freeze({ lat: 26.557, lon: 31.6948 }),
  qena: Object.freeze({ lat: 26.1642, lon: 32.7267 }),
  zenica: Object.freeze({ lat: 44.2034, lon: 17.9077 }),
  bihac: Object.freeze({ lat: 44.8169, lon: 15.8708 }),
  trebinje: Object.freeze({ lat: 42.7087, lon: 18.3436 }),
  jihlava: Object.freeze({ lat: 49.3984, lon: 15.5912 }),
  jackson: Object.freeze({ lat: 32.2988, lon: -90.1848 }),
  chattanooga: Object.freeze({ lat: 35.0456, lon: -85.3097 }),
  augusta: Object.freeze({ lat: 33.4735, lon: -81.9748 }),
  mobile: Object.freeze({ lat: 30.6954, lon: -88.0399 }),
  thiruvananthapuram: Object.freeze({ lat: 8.5241, lon: 76.9366 }),
  kozhikode: Object.freeze({ lat: 11.2588, lon: 75.7804 }),
  warangal: Object.freeze({ lat: 17.9689, lon: 79.5941 }),
  guntur: Object.freeze({ lat: 16.3067, lon: 80.4365 }),
  agadir: Object.freeze({ lat: 30.4278, lon: -9.5981 }),
  tangier: Object.freeze({ lat: 35.7595, lon: -5.834 }),
  meknes: Object.freeze({ lat: 33.8935, lon: -5.5473 }),
  oujda: Object.freeze({ lat: 34.6814, lon: -1.9086 }),
  pula: Object.freeze({ lat: 44.8666, lon: 13.8496 }),
  kotor: Object.freeze({ lat: 42.4247, lon: 18.7712 }),
  ohrid: Object.freeze({ lat: 41.1231, lon: 20.8016 }),
  banskabystrica: Object.freeze({ lat: 48.7395, lon: 19.1535 }),
  huntsville: Object.freeze({ lat: 34.7304, lon: -86.5861 }),
  montgomery: Object.freeze({ lat: 32.3792, lon: -86.3077 }),
  shreveport: Object.freeze({ lat: 32.5252, lon: -93.7502 }),
  corpuschristi: Object.freeze({ lat: 27.8006, lon: -97.3964 }),
  tiruchirappalli: Object.freeze({ lat: 10.7905, lon: 78.7047 }),
  tirunelveli: Object.freeze({ lat: 8.7139, lon: 77.7567 }),
  kollam: Object.freeze({ lat: 8.8932, lon: 76.6141 }),
  thrissur: Object.freeze({ lat: 10.5276, lon: 76.2144 }),
  kenitra: Object.freeze({ lat: 34.261, lon: -6.5802 }),
  tetouan: Object.freeze({ lat: 35.5785, lon: -5.3684 }),
  safi: Object.freeze({ lat: 32.2994, lon: -9.2372 }),
  eljadida: Object.freeze({ lat: 33.2316, lon: -8.5007 }),
  sibenik: Object.freeze({ lat: 43.735, lon: 15.8952 }),
  budva: Object.freeze({ lat: 42.2864, lon: 18.84 }),
  bitola: Object.freeze({ lat: 41.0314, lon: 21.3347 }),
  zilina: Object.freeze({ lat: 49.2194, lon: 18.7408 }),
  lafayette: Object.freeze({ lat: 30.2241, lon: -92.0198 }),
  fortwayne: Object.freeze({ lat: 41.0793, lon: -85.1394 }),
  greenbay: Object.freeze({ lat: 44.5133, lon: -88.0133 }),
  amarillo: Object.freeze({ lat: 35.222, lon: -101.8313 }),
  salem: Object.freeze({ lat: 11.6643, lon: 78.146 }),
  nellore: Object.freeze({ lat: 14.4426, lon: 79.9865 }),
  kakinada: Object.freeze({ lat: 16.9891, lon: 82.2475 }),
  palakkad: Object.freeze({ lat: 10.7867, lon: 76.6548 }),
  mohammedia: Object.freeze({ lat: 33.6861, lon: -7.3829 }),
  khouribga: Object.freeze({ lat: 32.8811, lon: -6.9063 }),
  benimellal: Object.freeze({ lat: 32.3394, lon: -6.3608 }),
  nador: Object.freeze({ lat: 35.1688, lon: -2.9287 }),
  presov: Object.freeze({ lat: 48.9984, lon: 21.2393 }),
  zvolen: Object.freeze({ lat: 48.5744, lon: 19.1255 }),
  trnava: Object.freeze({ lat: 48.3774, lon: 17.5883 }),
  karlovac: Object.freeze({ lat: 45.487, lon: 15.5478 }),
  brownsville: Object.freeze({ lat: 25.9017, lon: -97.4975 }),
  modesto: Object.freeze({ lat: 37.6391, lon: -120.9969 }),
  oxnard: Object.freeze({ lat: 34.1975, lon: -119.1771 }),
  fontana: Object.freeze({ lat: 34.0922, lon: -117.435 }),
  aligarh: Object.freeze({ lat: 27.4924, lon: 78.066 }),
  moradabad: Object.freeze({ lat: 28.8386, lon: 78.7733 }),
  saharanpur: Object.freeze({ lat: 29.968, lon: 77.5552 }),
  gorakhpur: Object.freeze({ lat: 26.7606, lon: 83.3732 }),
  laayoune: Object.freeze({ lat: 27.1253, lon: -13.1625 }),
  dakhla: Object.freeze({ lat: 23.6848, lon: -15.957 }),
  settat: Object.freeze({ lat: 33.001, lon: 7.6166 }),
  berrechid: Object.freeze({ lat: 33.2656, lon: -7.5874 }),
  nitra: Object.freeze({ lat: 48.3069, lon: 18.0764 }),
  martin: Object.freeze({ lat: 49.0665, lon: 18.9214 }),
  varazdin: Object.freeze({ lat: 46.3044, lon: 16.3378 }),
  sibiu: Object.freeze({ lat: 45.7983, lon: 24.1256 }),
  morenovalley: Object.freeze({ lat: 33.9425, lon: -117.2297 }),
  huntingtonbeach: Object.freeze({ lat: 33.6595, lon: -117.9988 }),
  glendale: Object.freeze({ lat: 33.5387, lon: -112.186 }),
  aurora: Object.freeze({ lat: 39.7294, lon: -104.8319 }),
  bareilly: Object.freeze({ lat: 28.367, lon: 79.4304 }),
  bhiwandi: Object.freeze({ lat: 19.2813, lon: 73.0636 }),
  amravati: Object.freeze({ lat: 20.932, lon: 77.7523 }),
  jodhpur: Object.freeze({ lat: 26.2389, lon: 73.0243 }),
  taza: Object.freeze({ lat: 34.2133, lon: -4.01 }),
  larache: Object.freeze({ lat: 35.1932, lon: -6.1569 }),
  ksarelkebir: Object.freeze({ lat: 35.0012, lon: -5.9044 }),
  guelmim: Object.freeze({ lat: 28.9869, lon: -10.0574 }),
  targumures: Object.freeze({ lat: 46.5456, lon: 24.5615 }),
  bacau: Object.freeze({ lat: 46.567, lon: 26.9146 }),
  oradea: Object.freeze({ lat: 47.0465, lon: 21.9189 }),
  arad: Object.freeze({ lat: 46.1866, lon: 21.3123 }),
  grandprairie: Object.freeze({ lat: 32.7459, lon: -96.9978 }),
  sunnyvale: Object.freeze({ lat: 37.3688, lon: -122.0363 }),
  escondido: Object.freeze({ lat: 33.1192, lon: -117.0864 }),
  santarosa: Object.freeze({ lat: 38.4405, lon: -122.7144 }),
  raipur: Object.freeze({ lat: 21.2514, lon: 81.6296 }),
  cuttack: Object.freeze({ lat: 20.4625, lon: 85.883 }),
  bhubaneswar: Object.freeze({ lat: 20.2961, lon: 85.8245 }),
  dehradun: Object.freeze({ lat: 30.3165, lon: 78.0322 }),
  errachidia: Object.freeze({ lat: 31.9314, lon: -4.4244 }),
  ouarzazate: Object.freeze({ lat: 30.9335, lon: -6.937 }),
  ifrane: Object.freeze({ lat: 33.5228, lon: -5.1106 }),
  essaouira: Object.freeze({ lat: 31.5085, lon: -9.7595 }),
  pitesti: Object.freeze({ lat: 44.8565, lon: 24.8692 }),
  galati: Object.freeze({ lat: 45.4353, lon: 28.008 }),
  ploiesti: Object.freeze({ lat: 44.9367, lon: 26.0129 }),
  craiova: Object.freeze({ lat: 44.3302, lon: 23.7949 }),
  visalia: Object.freeze({ lat: 36.3302, lon: -119.2921 }),
  salinas: Object.freeze({ lat: 36.6777, lon: -121.6555 }),
  hayward: Object.freeze({ lat: 37.6688, lon: -122.0808 }),
  concord: Object.freeze({ lat: 37.9779, lon: -122.0311 }),
  ranchi: Object.freeze({ lat: 23.3441, lon: 85.3096 }),
  jamshedpur: Object.freeze({ lat: 22.8046, lon: 86.2029 }),
  dhanbad: Object.freeze({ lat: 23.7957, lon: 86.4304 }),
  siliguri: Object.freeze({ lat: 26.7271, lon: 88.3953 }),
  blida: Object.freeze({ lat: 36.4203, lon: 2.8297 }),
  batna: Object.freeze({ lat: 35.5559, lon: 6.1741 }),
  setif: Object.freeze({ lat: 36.1911, lon: 5.4137 }),
  annaba: Object.freeze({ lat: 36.9, lon: 7.7667 }),
  braila: Object.freeze({ lat: 45.2692, lon: 27.9575 }),
  buzau: Object.freeze({ lat: 45.15, lon: 26.8167 }),
  botosani: Object.freeze({ lat: 47.75, lon: 26.6667 }),
  satumare: Object.freeze({ lat: 47.7929, lon: 22.8857 }),
  roseville: Object.freeze({ lat: 38.7521, lon: -121.288 }),
  elkgrove: Object.freeze({ lat: 38.4088, lon: -121.3716 }),
  corona: Object.freeze({ lat: 33.8753, lon: -117.5664 }),
  lancaster: Object.freeze({ lat: 34.6868, lon: -118.1542 }),
  gaya: Object.freeze({ lat: 24.7914, lon: 85.0002 }),
  bhagalpur: Object.freeze({ lat: 25.2425, lon: 86.9842 }),
  muzaffarpur: Object.freeze({ lat: 26.1209, lon: 85.3647 }),
  bikaner: Object.freeze({ lat: 28.0229, lon: 73.3119 }),
  bejaia: Object.freeze({ lat: 36.75, lon: 5.0833 }),
  tlemcen: Object.freeze({ lat: 34.8828, lon: -1.3167 }),
  mostaganem: Object.freeze({ lat: 35.9333, lon: 0.0833 }),
  ouargla: Object.freeze({ lat: 31.95, lon: 5.3167 }),
  suceava: Object.freeze({ lat: 47.6514, lon: 26.2556 }),
  vaslui: Object.freeze({ lat: 46.6407, lon: 27.7276 }),
  deva: Object.freeze({ lat: 45.8833, lon: 22.9167 }),
  hunedoara: Object.freeze({ lat: 45.75, lon: 22.9 }),
  palmdale: Object.freeze({ lat: 34.5794, lon: -118.1165 }),
  pomona: Object.freeze({ lat: 34.0551, lon: -117.75 }),
  torrance: Object.freeze({ lat: 33.8358, lon: -118.3406 }),
  pasadena: Object.freeze({ lat: 34.1478, lon: -118.1445 }),
  ujjain: Object.freeze({ lat: 23.1765, lon: 75.7885 }),
  solapur: Object.freeze({ lat: 17.6599, lon: 75.9064 }),
  belagavi: Object.freeze({ lat: 15.8497, lon: 74.4977 }),
  hubballi: Object.freeze({ lat: 15.3647, lon: 75.124 }),
  ghardaia: Object.freeze({ lat: 32.4833, lon: 3.6667 }),
  laghouat: Object.freeze({ lat: 33.8, lon: 2.8833 }),
  biskra: Object.freeze({ lat: 34.85, lon: 5.7333 }),
  chlef: Object.freeze({ lat: 36.1667, lon: 1.3333 }),
  resita: Object.freeze({ lat: 45.3, lon: 21.8833 }),
  tulcea: Object.freeze({ lat: 45.1833, lon: 28.8 }),
  bistrita: Object.freeze({ lat: 47.1333, lon: 24.5 }),
  calarasi: Object.freeze({ lat: 44.2, lon: 27.3333 }),
  burbank: Object.freeze({ lat: 34.1808, lon: -118.309 }),
  inglewood: Object.freeze({ lat: 33.9617, lon: -118.3531 }),
  downey: Object.freeze({ lat: 33.94, lon: -118.1331 }),
  norwalk: Object.freeze({ lat: 33.9022, lon: -118.0817 }),
  amritsar: Object.freeze({ lat: 31.634, lon: 74.8723 }),
  prayagraj: Object.freeze({ lat: 25.4358, lon: 81.8463 }),
  srinagar: Object.freeze({ lat: 34.0837, lon: 74.7973 }),
  jalandhar: Object.freeze({ lat: 31.326, lon: 75.5762 }),
  tiaret: Object.freeze({ lat: 35.3711, lon: 1.3167 }),
  bechar: Object.freeze({ lat: 31.6167, lon: -2.2167 }),
  relizane: Object.freeze({ lat: 35.7333, lon: 0.55 }),
  mascara: Object.freeze({ lat: 35.4, lon: 0.1333 }),
  giurgiu: Object.freeze({ lat: 43.9, lon: 25.9667 }),
  slobozia: Object.freeze({ lat: 44.5667, lon: 27.3667 }),
  zalau: Object.freeze({ lat: 47.1833, lon: 23.05 }),
  drobeta: Object.freeze({ lat: 44.6333, lon: 22.65 }),
  fullerton: Object.freeze({ lat: 33.8704, lon: -117.9242 }),
  orange: Object.freeze({ lat: 33.7879, lon: -117.8531 }),
  oceanside: Object.freeze({ lat: 33.1959, lon: -117.3795 }),
  whittier: Object.freeze({ lat: 33.9792, lon: -118.0328 }),
  kalyan: Object.freeze({ lat: 19.2437, lon: 73.1355 }),
  dombivli: Object.freeze({ lat: 19.2183, lon: 73.0867 }),
  vasai: Object.freeze({ lat: 19.3919, lon: 72.8397 }),
  ulhasnagar: Object.freeze({ lat: 19.2217, lon: 73.1645 }),
  skikda: Object.freeze({ lat: 36.8667, lon: 6.9 }),
  jijel: Object.freeze({ lat: 36.8167, lon: 5.7667 }),
  tebessa: Object.freeze({ lat: 35.4, lon: 8.1167 }),
  medea: Object.freeze({ lat: 36.2675, lon: 2.7539 }),
  focsani: Object.freeze({ lat: 45.6967, lon: 27.1833 }),
  piatra: Object.freeze({ lat: 46.9333, lon: 26.3667 }),
  baia: Object.freeze({ lat: 47.6667, lon: 23.5833 }),
  alba: Object.freeze({ lat: 46.0667, lon: 23.5833 }),
  irvine: Object.freeze({ lat: 33.6846, lon: -117.8265 }),
  fremont: Object.freeze({ lat: 37.5485, lon: -121.9886 }),
  hialeah: Object.freeze({ lat: 25.8576, lon: -80.2781 }),
  garland: Object.freeze({ lat: 32.9126, lon: -96.6389 }),
  ambernath: Object.freeze({ lat: 19.1756, lon: 73.1883 }),
  badlapur: Object.freeze({ lat: 19.1667, lon: 73.2333 }),
  panvel: Object.freeze({ lat: 18.9894, lon: 73.1175 }),
  jamnagar: Object.freeze({ lat: 22.4707, lon: 70.0577 }),
  adrar: Object.freeze({ lat: 27.8742, lon: -0.2939 }),
  tamanrasset: Object.freeze({ lat: 22.785, lon: 5.5228 }),
  boumerdes: Object.freeze({ lat: 36.7667, lon: 3.4667 }),
  tipaza: Object.freeze({ lat: 36.5897, lon: 2.4472 }),
  turda: Object.freeze({ lat: 46.5667, lon: 23.7833 }),
  lugoj: Object.freeze({ lat: 45.6886, lon: 21.9031 }),
  medias: Object.freeze({ lat: 46.1667, lon: 24.35 }),
  onesti: Object.freeze({ lat: 46.25, lon: 26.7667 }),
  vallejo: Object.freeze({ lat: 38.1041, lon: -122.2566 }),
  berkeley: Object.freeze({ lat: 37.8715, lon: -122.273 }),
  fairfield: Object.freeze({ lat: 38.2494, lon: -122.04 }),
  antioch: Object.freeze({ lat: 38.0049, lon: -121.8058 }),
  bhavnagar: Object.freeze({ lat: 21.7645, lon: 72.1519 }),
  durgapur: Object.freeze({ lat: 23.5204, lon: 87.3119 }),
  asansol: Object.freeze({ lat: 23.6739, lon: 86.9524 }),
  nanded: Object.freeze({ lat: 19.1383, lon: 77.321 }),
  djelfa: Object.freeze({ lat: 34.6667, lon: 3.25 }),
  msila: Object.freeze({ lat: 35.7058, lon: 4.5419 }),
  saida: Object.freeze({ lat: 34.83, lon: 0.15 }),
  guelma: Object.freeze({ lat: 36.4622, lon: 7.4261 }),
  roman: Object.freeze({ lat: 46.9167, lon: 26.9167 }),
  mangalia: Object.freeze({ lat: 43.8167, lon: 28.5833 }),
  petrosani: Object.freeze({ lat: 45.4167, lon: 23.3667 }),
  slatina: Object.freeze({ lat: 44.4333, lon: 24.3667 }),
  milpitas: Object.freeze({ lat: 37.4323, lon: -121.8996 }),
  alameda: Object.freeze({ lat: 37.7652, lon: -122.2416 }),
  sanmateo: Object.freeze({ lat: 37.563, lon: -122.3255 }),
  dalycity: Object.freeze({ lat: 37.6879, lon: -122.4702 }),
  kolhapur: Object.freeze({ lat: 16.705, lon: 74.2433 }),
  sangli: Object.freeze({ lat: 16.8524, lon: 74.5815 }),
  akola: Object.freeze({ lat: 20.7002, lon: 77.0082 }),
  jalgaon: Object.freeze({ lat: 21.0077, lon: 75.5626 }),
  mila: Object.freeze({ lat: 36.45, lon: 6.2667 }),
  khenchela: Object.freeze({ lat: 35.4333, lon: 7.1333 }),
  tindouf: Object.freeze({ lat: 27.6742, lon: -8.1478 }),
  illizi: Object.freeze({ lat: 26.5, lon: 8.4667 }),
  barlad: Object.freeze({ lat: 46.2333, lon: 27.6667 }),
  tecuci: Object.freeze({ lat: 45.85, lon: 27.4333 }),
  sighet: Object.freeze({ lat: 47.9333, lon: 23.8833 }),
  fagaras: Object.freeze({ lat: 45.85, lon: 24.9667 }),
  santaclara: Object.freeze({ lat: 37.3541, lon: -121.9552 }),
  sanleandro: Object.freeze({ lat: 37.7249, lon: -122.1561 }),
  redwoodcity: Object.freeze({ lat: 37.4852, lon: -122.2364 }),
  mountainview: Object.freeze({ lat: 37.3861, lon: -122.0839 }),
  latur: Object.freeze({ lat: 18.4088, lon: 76.5604 }),
  dhule: Object.freeze({ lat: 20.9042, lon: 74.7749 }),
  ahmednagar: Object.freeze({ lat: 19.0948, lon: 74.748 }),
  chandrapur: Object.freeze({ lat: 19.9615, lon: 79.2961 }),
  tiziouzou: Object.freeze({ lat: 36.7167, lon: 4.05 }),
  eloued: Object.freeze({ lat: 33.3667, lon: 6.8667 }),
  aintemouchent: Object.freeze({ lat: 35.3, lon: -1.1333 }),
  aindefla: Object.freeze({ lat: 36.2667, lon: 1.9667 }),
  albaiulia: Object.freeze({ lat: 46.0667, lon: 23.5667 }),
  targoviste: Object.freeze({ lat: 44.9333, lon: 25.45 }),
  campina: Object.freeze({ lat: 45.1333, lon: 25.7333 }),
  medgidia: Object.freeze({ lat: 44.25, lon: 28.2667 }),
  paloalto: Object.freeze({ lat: 37.4419, lon: -122.143 }),
  cupertino: Object.freeze({ lat: 37.323, lon: -122.0322 }),
  losaltos: Object.freeze({ lat: 37.3852, lon: -122.1141 }),
  menlopark: Object.freeze({ lat: 37.4529, lon: -122.1817 }),
  parbhani: Object.freeze({ lat: 19.26, lon: 76.77 }),
  jalna: Object.freeze({ lat: 19.841, lon: 75.88 }),
  beed: Object.freeze({ lat: 18.9891, lon: 75.7601 }),
  yavatmal: Object.freeze({ lat: 20.3899, lon: 78.1307 }),
  bouira: Object.freeze({ lat: 36.3667, lon: 3.9 }),
  bordjbouarreridj: Object.freeze({ lat: 36.0667, lon: 4.7667 }),
  naama: Object.freeze({ lat: 33.2667, lon: -0.3167 }),
  elbayadh: Object.freeze({ lat: 33.6833, lon: 1.0167 }),
  pascani: Object.freeze({ lat: 47.25, lon: 26.7167 }),
  reghin: Object.freeze({ lat: 46.7833, lon: 24.7 }),
  sfantugheorghe: Object.freeze({ lat: 45.8667, lon: 25.7833 }),
  miercureaciuc: Object.freeze({ lat: 46.35, lon: 25.8 }),
  sanrafael: Object.freeze({ lat: 37.9735, lon: -122.5311 }),
  walnutcreek: Object.freeze({ lat: 37.9101, lon: -122.0652 }),
  novato: Object.freeze({ lat: 38.1074, lon: -122.5697 }),
  petaluma: Object.freeze({ lat: 38.2324, lon: -122.6367 }),
  wardha: Object.freeze({ lat: 20.7453, lon: 78.6022 }),
  gondia: Object.freeze({ lat: 21.4624, lon: 80.221 }),
  bhandara: Object.freeze({ lat: 21.1667, lon: 79.65 }),
  hingoli: Object.freeze({ lat: 19.7167, lon: 77.15 }),
  soukahras: Object.freeze({ lat: 36.2864, lon: 7.9511 }),
  eltarf: Object.freeze({ lat: 36.7667, lon: 8.3167 }),
  tissemsilt: Object.freeze({ lat: 35.6, lon: 1.8167 }),
  touggourt: Object.freeze({ lat: 33.1, lon: 6.0667 }),
  targujiu: Object.freeze({ lat: 45.05, lon: 23.2833 }),
  ramnicuvalcea: Object.freeze({ lat: 45.1, lon: 24.3667 }),
  moinesti: Object.freeze({ lat: 46.4667, lon: 26.4833 }),
  comanesti: Object.freeze({ lat: 46.4167, lon: 26.4333 }),
  vacaville: Object.freeze({ lat: 38.3566, lon: -121.9877 }),
  gilroy: Object.freeze({ lat: 37.0058, lon: -121.5683 }),
  morganhill: Object.freeze({ lat: 37.1305, lon: -121.6544 }),
  benicia: Object.freeze({ lat: 38.0494, lon: -122.1586 }),
  washim: Object.freeze({ lat: 20.1167, lon: 77.1333 }),
  buldhana: Object.freeze({ lat: 20.5333, lon: 76.1833 }),
  gadchiroli: Object.freeze({ lat: 20.1833, lon: 80.0 }),
  osmanabad: Object.freeze({ lat: 18.1667, lon: 76.05 }),
  djanet: Object.freeze({ lat: 24.5544, lon: 9.4839 }),
  insalah: Object.freeze({ lat: 27.1933, lon: 2.4833 }),
  timimoun: Object.freeze({ lat: 29.2639, lon: 0.2306 }),
  bordjbadjimokhtar: Object.freeze({ lat: 21.3289, lon: 0.9556 }),
  lupeni: Object.freeze({ lat: 45.3667, lon: 23.2167 }),
  sighisoara: Object.freeze({ lat: 46.2167, lon: 24.8 }),
  gheorgheni: Object.freeze({ lat: 46.7167, lon: 25.6 }),
  toplita: Object.freeze({ lat: 46.9167, lon: 25.35 }),
  halfmoonbay: Object.freeze({ lat: 37.4927, lon: -122.4693 }),
  pacifica: Object.freeze({ lat: 37.6138, lon: -122.4869 }),
  southsanfrancisco: Object.freeze({ lat: 37.6547, lon: -122.4077 }),
  sanbruno: Object.freeze({ lat: 37.6305, lon: -122.4111 }),
  satara: Object.freeze({ lat: 17.6805, lon: 74.0183 }),
  ratnagiri: Object.freeze({ lat: 16.9944, lon: 73.3 }),
  palghar: Object.freeze({ lat: 19.6967, lon: 72.7697 }),
  bhusawal: Object.freeze({ lat: 21.04, lon: 75.78 }),
  elmenia: Object.freeze({ lat: 30.5833, lon: 2.8833 }),
  bordjomardriss: Object.freeze({ lat: 28.1667, lon: 6.8167 }),
  inguezzam: Object.freeze({ lat: 19.5667, lon: 5.7667 }),
  reggane: Object.freeze({ lat: 26.7167, lon: 0.1667 }),
  ludus: Object.freeze({ lat: 46.4833, lon: 24.1 }),
  tarnaveni: Object.freeze({ lat: 46.3333, lon: 24.2833 }),
  blaj: Object.freeze({ lat: 46.1667, lon: 23.9167 }),
  sebes: Object.freeze({ lat: 45.95, lon: 23.5667 }),
  millbrae: Object.freeze({ lat: 37.5985, lon: -122.3872 }),
  burlingame: Object.freeze({ lat: 37.5841, lon: -122.3661 }),
  belmont: Object.freeze({ lat: 37.5202, lon: -122.2758 }),
  sancarlos: Object.freeze({ lat: 37.5072, lon: -122.2605 }),
  ichalkaranji: Object.freeze({ lat: 16.6913, lon: 74.4603 }),
  miraj: Object.freeze({ lat: 16.8304, lon: 74.6455 }),
  barshi: Object.freeze({ lat: 18.2333, lon: 75.7 }),
  pandharpur: Object.freeze({ lat: 17.6775, lon: 75.3274 }),
  aoulef: Object.freeze({ lat: 26.9667, lon: 1.0833 }),
  timiaouine: Object.freeze({ lat: 20.4333, lon: 1.85 }),
  tinzaouatine: Object.freeze({ lat: 19.9333, lon: 2.9667 }),
  debdeb: Object.freeze({ lat: 29.6667, lon: 9.3833 }),
  aiud: Object.freeze({ lat: 46.3167, lon: 23.7167 }),
  cugir: Object.freeze({ lat: 45.8333, lon: 23.3667 }),
  orastie: Object.freeze({ lat: 45.8333, lon: 23.2 }),
  simeria: Object.freeze({ lat: 45.85, lon: 23.0167 }),
  fostercity: Object.freeze({ lat: 37.5585, lon: -122.2711 }),
  colma: Object.freeze({ lat: 37.676, lon: -122.4508 }),
  eastpaloalto: Object.freeze({ lat: 37.4688, lon: -122.1411 }),
  atherton: Object.freeze({ lat: 37.4613, lon: -122.1977 }),
  karad: Object.freeze({ lat: 17.2867, lon: 74.1833 }),
  islampur: Object.freeze({ lat: 17.05, lon: 74.2667 }),
  vita: Object.freeze({ lat: 17.2667, lon: 74.5333 }),
  tasgaon: Object.freeze({ lat: 17.0333, lon: 74.6 }),
  inamguel: Object.freeze({ lat: 23.6833, lon: 5.1167 }),
  fenoughil: Object.freeze({ lat: 27.0167, lon: -0.2833 }),
  zaouietkounta: Object.freeze({ lat: 27.2333, lon: -0.2 }),
  akabli: Object.freeze({ lat: 27.25, lon: 0.9167 }),
  brad: Object.freeze({ lat: 46.1333, lon: 22.7833 }),
  calan: Object.freeze({ lat: 45.75, lon: 23.0 }),
  hateg: Object.freeze({ lat: 45.6, lon: 22.95 }),
  vulcan: Object.freeze({ lat: 45.3833, lon: 23.2833 }),
  woodside: Object.freeze({ lat: 37.4299, lon: -122.2539 }),
  portolavalley: Object.freeze({ lat: 37.3849, lon: -122.2358 }),
  losgatos: Object.freeze({ lat: 37.2358, lon: -121.9624 }),
  campbell: Object.freeze({ lat: 37.2872, lon: -121.95 }),
  wai: Object.freeze({ lat: 17.95, lon: 73.8833 }),
  mahabaleshwar: Object.freeze({ lat: 17.9167, lon: 73.6667 }),
  panchgani: Object.freeze({ lat: 17.925, lon: 73.8 }),
  phaltan: Object.freeze({ lat: 17.9833, lon: 74.4333 }),
  bouda: Object.freeze({ lat: 27.9833, lon: -0.0833 }),
  tsabit: Object.freeze({ lat: 28.35, lon: 0.2167 }),
  sali: Object.freeze({ lat: 27.1667, lon: 1.0333 }),
  abalessa: Object.freeze({ lat: 23.1167, lon: 4.1667 }),
  petrila: Object.freeze({ lat: 45.45, lon: 23.4167 }),
  uricani: Object.freeze({ lat: 45.35, lon: 23.1167 }),
  aninoasa: Object.freeze({ lat: 45.4, lon: 23.3 }),
  geoagiu: Object.freeze({ lat: 45.9167, lon: 23.2 }),
  saratoga: Object.freeze({ lat: 37.2638, lon: -122.023 }),
  montesereno: Object.freeze({ lat: 37.2364, lon: -121.993 }),
  losaltoshills: Object.freeze({ lat: 37.3797, lon: -122.1375 }),
  newark: Object.freeze({ lat: 37.5297, lon: -122.0408 }),
  koregaon: Object.freeze({ lat: 17.7, lon: 74.15 }),
  dahiwadi: Object.freeze({ lat: 17.7167, lon: 74.55 }),
  mhaswad: Object.freeze({ lat: 17.65, lon: 74.7667 }),
  vaduj: Object.freeze({ lat: 17.5833, lon: 74.4333 }),
  idles: Object.freeze({ lat: 23.8, lon: 5.9 }),
  tazrouk: Object.freeze({ lat: 23.4167, lon: 5.6167 }),
  arak: Object.freeze({ lat: 25.2833, lon: 3.75 }),
  inekker: Object.freeze({ lat: 24.1167, lon: 5.5833 }),
  vinerea: Object.freeze({ lat: 45.95, lon: 23.2667 }),
  sarmizegetusa: Object.freeze({ lat: 45.5167, lon: 22.7833 }),
  pui: Object.freeze({ lat: 45.5, lon: 23.0167 }),
  baru: Object.freeze({ lat: 45.45, lon: 23.15 }),
  unioncity: Object.freeze({ lat: 37.5934, lon: -122.0438 }),
  hillsborough: Object.freeze({ lat: 37.5741, lon: -122.3792 }),
  willowglen: Object.freeze({ lat: 37.307, lon: -121.899 }),
  almaden: Object.freeze({ lat: 37.214, lon: -121.832 }),
  jaysingpur: Object.freeze({ lat: 16.7833, lon: 74.5667 }),
  kurundwad: Object.freeze({ lat: 16.6833, lon: 74.5833 }),
  shirol: Object.freeze({ lat: 16.7333, lon: 74.6 }),
  hatkanangle: Object.freeze({ lat: 16.75, lon: 74.4167 }),
  inamenas: Object.freeze({ lat: 28.05, lon: 9.5667 }),
  ainguezzam: Object.freeze({ lat: 19.5667, lon: 5.7667 }),
  inghar: Object.freeze({ lat: 27.1167, lon: 4.1667 }),
  tit: Object.freeze({ lat: 23.0333, lon: 4.9167 }),
  brezoi: Object.freeze({ lat: 45.35, lon: 24.2667 }),
  calimanesti: Object.freeze({ lat: 45.2333, lon: 24.3333 }),
  baileolanesti: Object.freeze({ lat: 45.2, lon: 24.2333 }),
  voineasa: Object.freeze({ lat: 45.4167, lon: 23.95 }),
  emeraldhills: Object.freeze({ lat: 37.466, lon: -122.261 }),
  ladera: Object.freeze({ lat: 37.415, lon: -122.198 }),
  ranchocanada: Object.freeze({ lat: 37.44, lon: -122.24 }),
  skyline: Object.freeze({ lat: 37.386, lon: -122.28 }),
  gargoti: Object.freeze({ lat: 16.3167, lon: 74.1333 }),
  gadhinglaj: Object.freeze({ lat: 16.2333, lon: 74.35 }),
  ajra: Object.freeze({ lat: 16.1167, lon: 74.2167 }),
  kagal: Object.freeze({ lat: 16.5833, lon: 74.3167 }),
  talebbarakat: Object.freeze({ lat: 21.5, lon: 1.5 }),
  inzegmir: Object.freeze({ lat: 24.5, lon: 6.0 }),
  silet: Object.freeze({ lat: 22.65, lon: 4.4167 }),
  amguid: Object.freeze({ lat: 26.4167, lon: 5.35 }),
  motru: Object.freeze({ lat: 44.8, lon: 23.0167 }),
  rovinari: Object.freeze({ lat: 44.9167, lon: 23.1667 }),
  bumbestijiu: Object.freeze({ lat: 45.15, lon: 23.3833 }),
  novaci: Object.freeze({ lat: 45.1833, lon: 23.6667 }),
  elgranada: Object.freeze({ lat: 37.51, lon: -122.47 }),
  montara: Object.freeze({ lat: 37.543, lon: -122.515 }),
  mossbeach: Object.freeze({ lat: 37.528, lon: -122.517 }),
  pescadero: Object.freeze({ lat: 37.255, lon: -122.383 }),
  panhala: Object.freeze({ lat: 16.8167, lon: 74.1167 }),
  malkapur: Object.freeze({ lat: 16.9, lon: 73.9833 }),
  shirala: Object.freeze({ lat: 17.0333, lon: 73.9 }),
  walwa: Object.freeze({ lat: 17.0833, lon: 74.3333 }),
  ohanet: Object.freeze({ lat: 28.4167, lon: 8.5 }),
  tiguentourine: Object.freeze({ lat: 28.1, lon: 9.6667 }),
  hassimessaoud: Object.freeze({ lat: 31.7, lon: 6.0667 }),
  metlili: Object.freeze({ lat: 32.2667, lon: 3.6333 }),
});

/**
 * Focus request that flies the camera to a region's centre (Fix 5).
 * Returns null for 'featured' and unknown regions — there is no single
 * place to fly to, so the camera stays where it is.
 */
export function webcamRegionFocusTarget(region) {
  const coords = REGION_COORDS[region];
  if (!coords) return null;
  return {
    kind: 'webcam-region',
    id: `osint-webcams:region:${region}`,
    position: Cesium.Cartesian3.fromDegrees(coords.lon, coords.lat),
  };
}

/**
 * Focus request that flies the camera to one camera (Fix 5, row click).
 * Returns null when the camera has no usable position.
 */
export function webcamCameraFocusTarget(cam) {
  if (!cam || !Number.isFinite(cam?.lat) || !Number.isFinite(cam?.lon))
    return null;
  return {
    kind: 'webcam-camera',
    id: `osint-webcams:camera:${cam.id ?? 'unknown'}`,
    position: Cesium.Cartesian3.fromDegrees(cam.lon, cam.lat),
  };
}

// Label maps are functions returning fresh t() calls (literal
// arguments) so the i18n extractor sees every string AND the labels
// follow the active locale at render time. A data map of plain
// English strings passed through t(variable) would do neither:
// extractMessages only reads literal t() arguments.
function regionLabel(region) {
  const labels = {
    featured: t('Featured'),
    london: t('London'),
    reading: t('Reading'),
    birmingham: t('Birmingham'),
    manchester: t('Manchester'),
    leeds: t('Leeds'),
    liverpool: t('Liverpool'),
    sheffield: t('Sheffield'),
    newcastle: t('Newcastle'),
    nottingham: t('Nottingham'),
    leicester: t('Leicester'),
    bristol: t('Bristol'),
    cardiff: t('Cardiff'),
    edinburgh: t('Edinburgh'),
    glasgow: t('Glasgow'),
    aberdeen: t('Aberdeen'),
    belfast: t('Belfast'),
    southampton: t('Southampton'),
    brighton: t('Brighton'),
    oxford: t('Oxford'),
    cambridge: t('Cambridge'),
    york: t('York'),
    exeter: t('Exeter'),
    plymouth: t('Plymouth'),
    swansea: t('Swansea'),
    norwich: t('Norwich'),
    coventry: t('Coventry'),
    inverness: t('Inverness'),
    dundee: t('Dundee'),
    derry: t('Derry'),
    paris: t('Paris'),
    berlin: t('Berlin'),
    amsterdam: t('Amsterdam'),
    newyork: t('New York'),
    losangeles: t('Los Angeles'),
    toronto: t('Toronto'),
    tokyo: t('Tokyo'),
    sydney: t('Sydney'),
    singapore: t('Singapore'),
    dubai: t('Dubai'),
    madrid: t('Madrid'),
    rome: t('Rome'),
    dublin: t('Dublin'),
    vienna: t('Vienna'),
    prague: t('Prague'),
    warsaw: t('Warsaw'),
    chicago: t('Chicago'),
    miami: t('Miami'),
    mexicocity: t('Mexico City'),
    saopaulo: t('São Paulo'),
    seoul: t('Seoul'),
    hongkong: t('Hong Kong'),
    bangkok: t('Bangkok'),
    melbourne: t('Melbourne'),
    cairo: t('Cairo'),
    capetown: t('Cape Town'),
    lisbon: t('Lisbon'),
    stockholm: t('Stockholm'),
    copenhagen: t('Copenhagen'),
    athens: t('Athens'),
    sanfrancisco: t('San Francisco'),
    vancouver: t('Vancouver'),
    buenosaires: t('Buenos Aires'),
    lima: t('Lima'),
    osaka: t('Osaka'),
    mumbai: t('Mumbai'),
    delhi: t('Delhi'),
    auckland: t('Auckland'),
    istanbul: t('Istanbul'),
    johannesburg: t('Johannesburg'),
    nairobi: t('Nairobi'),
    riyadh: t('Riyadh'),
    brussels: t('Brussels'),
    zurich: t('Zurich'),
    oslo: t('Oslo'),
    helsinki: t('Helsinki'),
    montreal: t('Montreal'),
    bogota: t('Bogota'),
    santiago: t('Santiago'),
    atlanta: t('Atlanta'),
    perth: t('Perth'),
    brisbane: t('Brisbane'),
    kualalumpur: t('Kuala Lumpur'),
    jakarta: t('Jakarta'),
    doha: t('Doha'),
    kuwaitcity: t('Kuwait City'),
    accra: t('Accra'),
    casablanca: t('Casablanca'),
    barcelona: t('Barcelona'),
    munich: t('Munich'),
    milan: t('Milan'),
    hamburg: t('Hamburg'),
    houston: t('Houston'),
    seattle: t('Seattle'),
    boston: t('Boston'),
    denver: t('Denver'),
    adelaide: t('Adelaide'),
    hanoi: t('Hanoi'),
    manila: t('Manila'),
    taipei: t('Taipei'),
    algiers: t('Algiers'),
    tunis: t('Tunis'),
    dakar: t('Dakar'),
    luanda: t('Luanda'),
    budapest: t('Budapest'),
    bucharest: t('Bucharest'),
    sofia: t('Sofia'),
    reykjavik: t('Reykjavik'),
    dallas: t('Dallas'),
    phoenix: t('Phoenix'),
    lasvegas: t('Las Vegas'),
    riodejaneiro: t('Rio de Janeiro'),
    beijing: t('Beijing'),
    shanghai: t('Shanghai'),
    bangalore: t('Bangalore'),
    karachi: t('Karachi'),
    lagos: t('Lagos'),
    addisababa: t('Addis Ababa'),
    muscat: t('Muscat'),
    beirut: t('Beirut'),
    zagreb: t('Zagreb'),
    belgrade: t('Belgrade'),
    bratislava: t('Bratislava'),
    riga: t('Riga'),
    washington: t('Washington'),
    sandiego: t('San Diego'),
    calgary: t('Calgary'),
    panamacity: t('Panama City'),
    chennai: t('Chennai'),
    hyderabad: t('Hyderabad'),
    guangzhou: t('Guangzhou'),
    christchurch: t('Christchurch'),
    amman: t('Amman'),
    ankara: t('Ankara'),
    daressalaam: t('Dar es Salaam'),
    maputo: t('Maputo'),
    vilnius: t('Vilnius'),
    ljubljana: t('Ljubljana'),
    naples: t('Naples'),
    porto: t('Porto'),
    ottawa: t('Ottawa'),
    nashville: t('Nashville'),
    guadalajara: t('Guadalajara'),
    montevideo: t('Montevideo'),
    shenzhen: t('Shenzhen'),
    kolkata: t('Kolkata'),
    nagoya: t('Nagoya'),
    wellington: t('Wellington'),
    jeddah: t('Jeddah'),
    kampala: t('Kampala'),
    lusaka: t('Lusaka'),
    harare: t('Harare'),
    sarajevo: t('Sarajevo'),
    skopje: t('Skopje'),
    tirana: t('Tirana'),
    valletta: t('Valletta'),
    portland: t('Portland'),
    edmonton: t('Edmonton'),
    havana: t('Havana'),
    quito: t('Quito'),
    ahmedabad: t('Ahmedabad'),
    pune: t('Pune'),
    canberra: t('Canberra'),
    kathmandu: t('Kathmandu'),
    manama: t('Manama'),
    abidjan: t('Abidjan'),
    kigali: t('Kigali'),
    windhoek: t('Windhoek'),
    podgorica: t('Podgorica'),
    chisinau: t('Chisinau'),
    krakow: t('Krakow'),
    valencia: t('Valencia'),
    minneapolis: t('Minneapolis'),
    detroit: t('Detroit'),
    winnipeg: t('Winnipeg'),
    medellin: t('Medellin'),
    colombo: t('Colombo'),
    dhaka: t('Dhaka'),
    kyoto: t('Kyoto'),
    busan: t('Busan'),
    marrakech: t('Marrakech'),
    alexandria: t('Alexandria'),
    kinshasa: t('Kinshasa'),
    telaviv: t('Tel Aviv'),
    seville: t('Seville'),
    lyon: t('Lyon'),
    turin: t('Turin'),
    gdansk: t('Gdansk'),
    charlotte: t('Charlotte'),
    kansascity: t('Kansas City'),
    sanjose: t('San Jose'),
    asuncion: t('Asuncion'),
    fukuoka: t('Fukuoka'),
    surabaya: t('Surabaya'),
    yangon: t('Yangon'),
    lahore: t('Lahore'),
    durban: t('Durban'),
    mombasa: t('Mombasa'),
    khartoum: t('Khartoum'),
    basra: t('Basra'),
    bologna: t('Bologna'),
    marseille: t('Marseille'),
    cologne: t('Cologne'),
    wroclaw: t('Wroclaw'),
    baltimore: t('Baltimore'),
    stlouis: t('St. Louis'),
    santodomingo: t('Santo Domingo'),
    lapaz: t('La Paz'),
    sapporo: t('Sapporo'),
    bandung: t('Bandung'),
    cebu: t('Cebu'),
    islamabad: t('Islamabad'),
    pretoria: t('Pretoria'),
    tripoli: t('Tripoli'),
    abudhabi: t('Abu Dhabi'),
    antananarivo: t('Antananarivo'),
    florence: t('Florence'),
    nice: t('Nice'),
    stuttgart: t('Stuttgart'),
    genoa: t('Genoa'),
    sacramento: t('Sacramento'),
    guatemalacity: t('Guatemala City'),
    sansalvador: t('San Salvador'),
    caracas: t('Caracas'),
    hochiminhcity: t('Ho Chi Minh City'),
    chiangmai: t('Chiang Mai'),
    jaipur: t('Jaipur'),
    goldcoast: t('Gold Coast'),
    gaborone: t('Gaborone'),
    lilongwe: t('Lilongwe'),
    sharjah: t('Sharjah'),
    rabat: t('Rabat'),
    bordeaux: t('Bordeaux'),
    dortmund: t('Dortmund'),
    leipzig: t('Leipzig'),
    nantes: t('Nantes'),
    elpaso: t('El Paso'),
    tucson: t('Tucson'),
    albuquerque: t('Albuquerque'),
    tulsa: t('Tulsa'),
    danang: t('Da Nang'),
    yogyakarta: t('Yogyakarta'),
    lucknow: t('Lucknow'),
    davao: t('Davao'),
    fez: t('Fez'),
    blantyre: t('Blantyre'),
    bulawayo: t('Bulawayo'),
    kisumu: t('Kisumu'),
    toulouse: t('Toulouse'),
    thessaloniki: t('Thessaloniki'),
    gothenburg: t('Gothenburg'),
    palermo: t('Palermo'),
    orlando: t('Orlando'),
    pittsburgh: t('Pittsburgh'),
    cincinnati: t('Cincinnati'),
    fresno: t('Fresno'),
    hobart: t('Hobart'),
    darwin: t('Darwin'),
    chengdu: t('Chengdu'),
    nagpur: t('Nagpur'),
    bamako: t('Bamako'),
    ouagadougou: t('Ouagadougou'),
    mogadishu: t('Mogadishu'),
    djibouti: t('Djibouti'),
    bergen: t('Bergen'),
    dresden: t('Dresden'),
    zaragoza: t('Zaragoza'),
    bilbao: t('Bilbao'),
    columbus: t('Columbus'),
    memphis: t('Memphis'),
    milwaukee: t('Milwaukee'),
    monterrey: t('Monterrey'),
    wuhan: t('Wuhan'),
    nanjing: t('Nanjing'),
    tianjin: t('Tianjin'),
    hangzhou: t('Hangzhou'),
    oran: t('Oran'),
    abuja: t('Abuja'),
    kano: t('Kano'),
    kumasi: t('Kumasi'),
    salzburg: t('Salzburg'),
    innsbruck: t('Innsbruck'),
    graz: t('Graz'),
    alicante: t('Alicante'),
    louisville: t('Louisville'),
    richmond: t('Richmond'),
    oklahomacity: t('Oklahoma City'),
    saltlakecity: t('Salt Lake City'),
    xian: t('Xian'),
    suzhou: t('Suzhou'),
    changsha: t('Changsha'),
    zhengzhou: t('Zhengzhou'),
    douala: t('Douala'),
    yaounde: t('Yaounde'),
    baghdad: t('Baghdad'),
    kabul: t('Kabul'),
    malaga: t('Malaga'),
    verona: t('Verona'),
    hanover: t('Hanover'),
    malmo: t('Malmo'),
    omaha: t('Omaha'),
    wichita: t('Wichita'),
    curitiba: t('Curitiba'),
    recife: t('Recife'),
    chongqing: t('Chongqing'),
    kunming: t('Kunming'),
    surat: t('Surat'),
    indore: t('Indore'),
    tehran: t('Tehran'),
    baku: t('Baku'),
    tashkent: t('Tashkent'),
    niamey: t('Niamey'),
    granada: t('Granada'),
    trieste: t('Trieste'),
    essen: t('Essen'),
    aarhus: t('Aarhus'),
    raleigh: t('Raleigh'),
    cleveland: t('Cleveland'),
    fortaleza: t('Fortaleza'),
    salvador: t('Salvador'),
    bhopal: t('Bhopal'),
    patna: t('Patna'),
    dalian: t('Dalian'),
    qingdao: t('Qingdao'),
    almaty: t('Almaty'),
    tbilisi: t('Tbilisi'),
    yerevan: t('Yerevan'),
    nouakchott: t('Nouakchott'),
    strasbourg: t('Strasbourg'),
    catania: t('Catania'),
    murcia: t('Murcia'),
    ostrava: t('Ostrava'),
    jacksonville: t('Jacksonville'),
    sanantonio: t('San Antonio'),
    indianapolis: t('Indianapolis'),
    belohorizonte: t('Belo Horizonte'),
    kanpur: t('Kanpur'),
    shenyang: t('Shenyang'),
    harbin: t('Harbin'),
    kaohsiung: t('Kaohsiung'),
    bishkek: t('Bishkek'),
    dushanbe: t('Dushanbe'),
    ashgabat: t('Ashgabat'),
    conakry: t('Conakry'),
    brno: t('Brno'),
    padua: t('Padua'),
    bari: t('Bari'),
    vigo: t('Vigo'),
    portoalegre: t('Porto Alegre'),
    manaus: t('Manaus'),
    mendoza: t('Mendoza'),
    cali: t('Cali'),
    xiamen: t('Xiamen'),
    fuzhou: t('Fuzhou'),
    kochi: t('Kochi'),
    nanchang: t('Nanchang'),
    lome: t('Lome'),
    cotonou: t('Cotonou'),
    libreville: t('Libreville'),
    brazzaville: t('Brazzaville'),
    poznan: t('Poznan'),
    timisoara: t('Timisoara'),
    debrecen: t('Debrecen'),
    plovdiv: t('Plovdiv'),
    cordoba: t('Cordoba'),
    guayaquil: t('Guayaquil'),
    barranquilla: t('Barranquilla'),
    brasilia: t('Brasilia'),
    coimbatore: t('Coimbatore'),
    vadodara: t('Vadodara'),
    shijiazhuang: t('Shijiazhuang'),
    taiyuan: t('Taiyuan'),
    lubumbashi: t('Lubumbashi'),
    ndola: t('Ndola'),
    mwanza: t('Mwanza'),
    portharcourt: t('Port Harcourt'),
    varna: t('Varna'),
    kosice: t('Kosice'),
    szeged: t('Szeged'),
    oulu: t('Oulu'),
    santacruz: t('Santa Cruz'),
    arequipa: t('Arequipa'),
    trujillo: t('Trujillo'),
    cartagena: t('Cartagena'),
    makassar: t('Makassar'),
    palembang: t('Palembang'),
    semarang: t('Semarang'),
    sendai: t('Sendai'),
    juba: t('Juba'),
    bangui: t('Bangui'),
    arusha: t('Arusha'),
    dodoma: t('Dodoma'),
    clujnapoca: t('Cluj-Napoca'),
    split: t('Split'),
    tampere: t('Tampere'),
    trondheim: t('Trondheim'),
    puebla: t('Puebla'),
    tijuana: t('Tijuana'),
    kingston: t('Kingston'),
    rosario: t('Rosario'),
    medan: t('Medan'),
    denpasar: t('Denpasar'),
    phuket: t('Phuket'),
    mandalay: t('Mandalay'),
    nakuru: t('Nakuru'),
    eldoret: t('Eldoret'),
    beira: t('Beira'),
    toamasina: t('Toamasina'),
    iasi: t('Iasi'),
    constanta: t('Constanta'),
    burgas: t('Burgas'),
    maribor: t('Maribor'),
    merida: t('Merida'),
    hermosillo: t('Hermosillo'),
    cancun: t('Cancun'),
    cusco: t('Cusco'),
    kuching: t('Kuching'),
    hue: t('Hue'),
    siemreap: t('Siem Reap'),
    vientiane: t('Vientiane'),
    mutare: t('Mutare'),
    victoriafalls: t('Victoria Falls'),
    bloemfontein: t('Bloemfontein'),
    kitwe: t('Kitwe'),
    tromso: t('Tromso'),
    stavanger: t('Stavanger'),
    odense: t('Odense'),
    uppsala: t('Uppsala'),
    bakersfield: t('Bakersfield'),
    riverside: t('Riverside'),
    stockton: t('Stockton'),
    lexington: t('Lexington'),
    thane: t('Thane'),
    visakhapatnam: t('Visakhapatnam'),
    ludhiana: t('Ludhiana'),
    agra: t('Agra'),
    giza: t('Giza'),
    portsaid: t('Port Said'),
    suez: t('Suez'),
    luxor: t('Luxor'),
    rijeka: t('Rijeka'),
    osijek: t('Osijek'),
    pristina: t('Pristina'),
    plzen: t('Plzen'),
    boise: t('Boise'),
    spokane: t('Spokane'),
    reno: t('Reno'),
    buffalo: t('Buffalo'),
    ghaziabad: t('Ghaziabad'),
    meerut: t('Meerut'),
    rajkot: t('Rajkot'),
    nashik: t('Nashik'),
    aswan: t('Aswan'),
    ismailia: t('Ismailia'),
    faiyum: t('Faiyum'),
    zagazig: t('Zagazig'),
    zadar: t('Zadar'),
    olomouc: t('Olomouc'),
    liberec: t('Liberec'),
    banjaluka: t('Banja Luka'),
    greensboro: t('Greensboro'),
    plano: t('Plano'),
    lincoln: t('Lincoln'),
    anchorage: t('Anchorage'),
    aurangabad: t('Aurangabad'),
    jabalpur: t('Jabalpur'),
    gwalior: t('Gwalior'),
    vijayawada: t('Vijayawada'),
    tanta: t('Tanta'),
    mansoura: t('Mansoura'),
    asyut: t('Asyut'),
    minya: t('Minya'),
    mostar: t('Mostar'),
    tuzla: t('Tuzla'),
    hradeckralove: t('Hradec Kralove'),
    pardubice: t('Pardubice'),
    batonrouge: t('Baton Rouge'),
    littlerock: t('Little Rock'),
    knoxville: t('Knoxville'),
    desmoines: t('Des Moines'),
    varanasi: t('Varanasi'),
    madurai: t('Madurai'),
    mysuru: t('Mysuru'),
    guwahati: t('Guwahati'),
    damietta: t('Damietta'),
    benisuef: t('Beni Suef'),
    sohag: t('Sohag'),
    qena: t('Qena'),
    zenica: t('Zenica'),
    bihac: t('Bihac'),
    trebinje: t('Trebinje'),
    jihlava: t('Jihlava'),
    jackson: t('Jackson'),
    chattanooga: t('Chattanooga'),
    augusta: t('Augusta'),
    mobile: t('Mobile'),
    thiruvananthapuram: t('Thiruvananthapuram'),
    kozhikode: t('Kozhikode'),
    warangal: t('Warangal'),
    guntur: t('Guntur'),
    agadir: t('Agadir'),
    tangier: t('Tangier'),
    meknes: t('Meknes'),
    oujda: t('Oujda'),
    pula: t('Pula'),
    kotor: t('Kotor'),
    ohrid: t('Ohrid'),
    banskabystrica: t('Banska Bystrica'),
    huntsville: t('Huntsville'),
    montgomery: t('Montgomery'),
    shreveport: t('Shreveport'),
    corpuschristi: t('Corpus Christi'),
    tiruchirappalli: t('Tiruchirappalli'),
    tirunelveli: t('Tirunelveli'),
    kollam: t('Kollam'),
    thrissur: t('Thrissur'),
    kenitra: t('Kenitra'),
    tetouan: t('Tetouan'),
    safi: t('Safi'),
    eljadida: t('El Jadida'),
    sibenik: t('Sibenik'),
    budva: t('Budva'),
    bitola: t('Bitola'),
    zilina: t('Zilina'),
    lafayette: t('Lafayette'),
    fortwayne: t('Fort Wayne'),
    greenbay: t('Green Bay'),
    amarillo: t('Amarillo'),
    salem: t('Salem'),
    nellore: t('Nellore'),
    kakinada: t('Kakinada'),
    palakkad: t('Palakkad'),
    mohammedia: t('Mohammedia'),
    khouribga: t('Khouribga'),
    benimellal: t('Beni Mellal'),
    nador: t('Nador'),
    presov: t('Presov'),
    zvolen: t('Zvolen'),
    trnava: t('Trnava'),
    karlovac: t('Karlovac'),
    brownsville: t('Brownsville'),
    modesto: t('Modesto'),
    oxnard: t('Oxnard'),
    fontana: t('Fontana'),
    aligarh: t('Aligarh'),
    moradabad: t('Moradabad'),
    saharanpur: t('Saharanpur'),
    gorakhpur: t('Gorakhpur'),
    laayoune: t('Laayoune'),
    dakhla: t('Dakhla'),
    settat: t('Settat'),
    berrechid: t('Berrechid'),
    nitra: t('Nitra'),
    martin: t('Martin'),
    varazdin: t('Varazdin'),
    sibiu: t('Sibiu'),
    morenovalley: t('Moreno Valley'),
    huntingtonbeach: t('Huntington Beach'),
    glendale: t('Glendale'),
    aurora: t('Aurora'),
    bareilly: t('Bareilly'),
    bhiwandi: t('Bhiwandi'),
    amravati: t('Amravati'),
    jodhpur: t('Jodhpur'),
    taza: t('Taza'),
    larache: t('Larache'),
    ksarelkebir: t('Ksar El Kebir'),
    guelmim: t('Guelmim'),
    targumures: t('Targu Mures'),
    bacau: t('Bacau'),
    oradea: t('Oradea'),
    arad: t('Arad'),
    grandprairie: t('Grand Prairie'),
    sunnyvale: t('Sunnyvale'),
    escondido: t('Escondido'),
    santarosa: t('Santa Rosa'),
    raipur: t('Raipur'),
    cuttack: t('Cuttack'),
    bhubaneswar: t('Bhubaneswar'),
    dehradun: t('Dehradun'),
    errachidia: t('Errachidia'),
    ouarzazate: t('Ouarzazate'),
    ifrane: t('Ifrane'),
    essaouira: t('Essaouira'),
    pitesti: t('Pitesti'),
    galati: t('Galati'),
    ploiesti: t('Ploiesti'),
    craiova: t('Craiova'),
    visalia: t('Visalia'),
    salinas: t('Salinas'),
    hayward: t('Hayward'),
    concord: t('Concord'),
    ranchi: t('Ranchi'),
    jamshedpur: t('Jamshedpur'),
    dhanbad: t('Dhanbad'),
    siliguri: t('Siliguri'),
    blida: t('Blida'),
    batna: t('Batna'),
    setif: t('Setif'),
    annaba: t('Annaba'),
    braila: t('Braila'),
    buzau: t('Buzau'),
    botosani: t('Botosani'),
    satumare: t('Satu Mare'),
    roseville: t('Roseville'),
    elkgrove: t('Elk Grove'),
    corona: t('Corona'),
    lancaster: t('Lancaster'),
    gaya: t('Gaya'),
    bhagalpur: t('Bhagalpur'),
    muzaffarpur: t('Muzaffarpur'),
    bikaner: t('Bikaner'),
    bejaia: t('Bejaia'),
    tlemcen: t('Tlemcen'),
    mostaganem: t('Mostaganem'),
    ouargla: t('Ouargla'),
    suceava: t('Suceava'),
    vaslui: t('Vaslui'),
    deva: t('Deva'),
    hunedoara: t('Hunedoara'),
    palmdale: t('Palmdale'),
    pomona: t('Pomona'),
    torrance: t('Torrance'),
    pasadena: t('Pasadena'),
    ujjain: t('Ujjain'),
    solapur: t('Solapur'),
    belagavi: t('Belagavi'),
    hubballi: t('Hubballi'),
    ghardaia: t('Ghardaia'),
    laghouat: t('Laghouat'),
    biskra: t('Biskra'),
    chlef: t('Chlef'),
    resita: t('Resita'),
    tulcea: t('Tulcea'),
    bistrita: t('Bistrita'),
    calarasi: t('Calarasi'),
    burbank: t('Burbank'),
    inglewood: t('Inglewood'),
    downey: t('Downey'),
    norwalk: t('Norwalk'),
    amritsar: t('Amritsar'),
    prayagraj: t('Prayagraj'),
    srinagar: t('Srinagar'),
    jalandhar: t('Jalandhar'),
    tiaret: t('Tiaret'),
    bechar: t('Bechar'),
    relizane: t('Relizane'),
    mascara: t('Mascara'),
    giurgiu: t('Giurgiu'),
    slobozia: t('Slobozia'),
    zalau: t('Zalau'),
    drobeta: t('Drobeta'),
    fullerton: t('Fullerton'),
    orange: t('Orange'),
    oceanside: t('Oceanside'),
    whittier: t('Whittier'),
    kalyan: t('Kalyan'),
    dombivli: t('Dombivli'),
    vasai: t('Vasai'),
    ulhasnagar: t('Ulhasnagar'),
    skikda: t('Skikda'),
    jijel: t('Jijel'),
    tebessa: t('Tebessa'),
    medea: t('Medea'),
    focsani: t('Focsani'),
    piatra: t('Piatra'),
    baia: t('Baia'),
    alba: t('Alba'),
    irvine: t('Irvine'),
    fremont: t('Fremont'),
    hialeah: t('Hialeah'),
    garland: t('Garland'),
    ambernath: t('Ambernath'),
    badlapur: t('Badlapur'),
    panvel: t('Panvel'),
    jamnagar: t('Jamnagar'),
    adrar: t('Adrar'),
    tamanrasset: t('Tamanrasset'),
    boumerdes: t('Boumerdes'),
    tipaza: t('Tipaza'),
    turda: t('Turda'),
    lugoj: t('Lugoj'),
    medias: t('Medias'),
    onesti: t('Onesti'),
    vallejo: t('Vallejo'),
    berkeley: t('Berkeley'),
    fairfield: t('Fairfield'),
    antioch: t('Antioch'),
    bhavnagar: t('Bhavnagar'),
    durgapur: t('Durgapur'),
    asansol: t('Asansol'),
    nanded: t('Nanded'),
    djelfa: t('Djelfa'),
    msila: t('Msila'),
    saida: t('Saida'),
    guelma: t('Guelma'),
    roman: t('Roman'),
    mangalia: t('Mangalia'),
    petrosani: t('Petrosani'),
    slatina: t('Slatina'),
    milpitas: t('Milpitas'),
    alameda: t('Alameda'),
    sanmateo: t('San Mateo'),
    dalycity: t('Daly City'),
    kolhapur: t('Kolhapur'),
    sangli: t('Sangli'),
    akola: t('Akola'),
    jalgaon: t('Jalgaon'),
    mila: t('Mila'),
    khenchela: t('Khenchela'),
    tindouf: t('Tindouf'),
    illizi: t('Illizi'),
    barlad: t('Barlad'),
    tecuci: t('Tecuci'),
    sighet: t('Sighet'),
    fagaras: t('Fagaras'),
    santaclara: t('Santa Clara'),
    sanleandro: t('San Leandro'),
    redwoodcity: t('Redwood City'),
    mountainview: t('Mountain View'),
    latur: t('Latur'),
    dhule: t('Dhule'),
    ahmednagar: t('Ahmednagar'),
    chandrapur: t('Chandrapur'),
    tiziouzou: t('Tizi Ouzou'),
    eloued: t('El Oued'),
    aintemouchent: t('Ain Temouchent'),
    aindefla: t('Ain Defla'),
    albaiulia: t('Alba Iulia'),
    targoviste: t('Targoviste'),
    campina: t('Campina'),
    medgidia: t('Medgidia'),
    paloalto: t('Palo Alto'),
    cupertino: t('Cupertino'),
    losaltos: t('Los Altos'),
    menlopark: t('Menlo Park'),
    parbhani: t('Parbhani'),
    jalna: t('Jalna'),
    beed: t('Beed'),
    yavatmal: t('Yavatmal'),
    bouira: t('Bouira'),
    bordjbouarreridj: t('Bordj Bou Arreridj'),
    naama: t('Naama'),
    elbayadh: t('El Bayadh'),
    pascani: t('Pascani'),
    reghin: t('Reghin'),
    sfantugheorghe: t('Sfantu Gheorghe'),
    miercureaciuc: t('Miercurea Ciuc'),
    sanrafael: t('San Rafael'),
    walnutcreek: t('Walnut Creek'),
    novato: t('Novato'),
    petaluma: t('Petaluma'),
    wardha: t('Wardha'),
    gondia: t('Gondia'),
    bhandara: t('Bhandara'),
    hingoli: t('Hingoli'),
    soukahras: t('Souk Ahras'),
    eltarf: t('El Tarf'),
    tissemsilt: t('Tissemsilt'),
    touggourt: t('Touggourt'),
    targujiu: t('Targu Jiu'),
    ramnicuvalcea: t('Ramnicu Valcea'),
    moinesti: t('Moinesti'),
    comanesti: t('Comanesti'),
    vacaville: t('Vacaville'),
    gilroy: t('Gilroy'),
    morganhill: t('Morgan Hill'),
    benicia: t('Benicia'),
    washim: t('Washim'),
    buldhana: t('Buldhana'),
    gadchiroli: t('Gadchiroli'),
    osmanabad: t('Osmanabad'),
    djanet: t('Djanet'),
    insalah: t('In Salah'),
    timimoun: t('Timimoun'),
    bordjbadjimokhtar: t('Bordj Badji Mokhtar'),
    lupeni: t('Lupeni'),
    sighisoara: t('Sighisoara'),
    gheorgheni: t('Gheorgheni'),
    toplita: t('Toplita'),
    halfmoonbay: t('Half Moon Bay'),
    pacifica: t('Pacifica'),
    southsanfrancisco: t('South San Francisco'),
    sanbruno: t('San Bruno'),
    satara: t('Satara'),
    ratnagiri: t('Ratnagiri'),
    palghar: t('Palghar'),
    bhusawal: t('Bhusawal'),
    elmenia: t('El Menia'),
    bordjomardriss: t('Bordj Omar Driss'),
    inguezzam: t('In Guezzam'),
    reggane: t('Reggane'),
    ludus: t('Ludus'),
    tarnaveni: t('Tarnaveni'),
    blaj: t('Blaj'),
    sebes: t('Sebes'),
    millbrae: t('Millbrae'),
    burlingame: t('Burlingame'),
    belmont: t('Belmont'),
    sancarlos: t('San Carlos'),
    ichalkaranji: t('Ichalkaranji'),
    miraj: t('Miraj'),
    barshi: t('Barshi'),
    pandharpur: t('Pandharpur'),
    aoulef: t('Aoulef'),
    timiaouine: t('Timiaouine'),
    tinzaouatine: t('Tin Zaouatine'),
    debdeb: t('Debdeb'),
    aiud: t('Aiud'),
    cugir: t('Cugir'),
    orastie: t('Orastie'),
    simeria: t('Simeria'),
    fostercity: t('Foster City'),
    colma: t('Colma'),
    eastpaloalto: t('East Palo Alto'),
    atherton: t('Atherton'),
    karad: t('Karad'),
    islampur: t('Islampur'),
    vita: t('Vita'),
    tasgaon: t('Tasgaon'),
    inamguel: t('In Amguel'),
    fenoughil: t('Fenoughil'),
    zaouietkounta: t('Zaouiet Kounta'),
    akabli: t('Akabli'),
    brad: t('Brad'),
    calan: t('Calan'),
    hateg: t('Hateg'),
    vulcan: t('Vulcan'),
    woodside: t('Woodside'),
    portolavalley: t('Portola Valley'),
    losgatos: t('Los Gatos'),
    campbell: t('Campbell'),
    wai: t('Wai'),
    mahabaleshwar: t('Mahabaleshwar'),
    panchgani: t('Panchgani'),
    phaltan: t('Phaltan'),
    bouda: t('Bouda'),
    tsabit: t('Tsabit'),
    sali: t('Sali'),
    abalessa: t('Abalessa'),
    petrila: t('Petrila'),
    uricani: t('Uricani'),
    aninoasa: t('Aninoasa'),
    geoagiu: t('Geoagiu'),
    saratoga: t('Saratoga'),
    montesereno: t('Monte Sereno'),
    losaltoshills: t('Los Altos Hills'),
    newark: t('Newark'),
    koregaon: t('Koregaon'),
    dahiwadi: t('Dahiwadi'),
    mhaswad: t('Mhaswad'),
    vaduj: t('Vaduj'),
    idles: t('Idles'),
    tazrouk: t('Tazrouk'),
    arak: t('Arak'),
    inekker: t('In Ekker'),
    vinerea: t('Vinerea'),
    sarmizegetusa: t('Sarmizegetusa'),
    pui: t('Pui'),
    baru: t('Baru'),
    unioncity: t('Union City'),
    hillsborough: t('Hillsborough'),
    willowglen: t('Willow Glen'),
    almaden: t('Almaden'),
    jaysingpur: t('Jaysingpur'),
    kurundwad: t('Kurundwad'),
    shirol: t('Shirol'),
    hatkanangle: t('Hatkanangle'),
    inamenas: t('In Amenas'),
    ainguezzam: t('Ain Guezzam'),
    inghar: t('In Ghar'),
    tit: t('Tit'),
    brezoi: t('Brezoi'),
    calimanesti: t('Calimanesti'),
    baileolanesti: t('Baile Olanesti'),
    voineasa: t('Voineasa'),
    emeraldhills: t('Emerald Hills'),
    ladera: t('Ladera'),
    ranchocanada: t('Rancho Canada'),
    skyline: t('Skyline'),
    gargoti: t('Gargoti'),
    gadhinglaj: t('Gadhinglaj'),
    ajra: t('Ajra'),
    kagal: t('Kagal'),
    talebbarakat: t('Taleb Barakat'),
    inzegmir: t('In Zegmir'),
    silet: t('Silet'),
    amguid: t('Amguid'),
    motru: t('Motru'),
    rovinari: t('Rovinari'),
    bumbestijiu: t('Bumbesti Jiu'),
    novaci: t('Novaci'),
    elgranada: t('El Granada'),
    montara: t('Montara'),
    mossbeach: t('Moss Beach'),
    pescadero: t('Pescadero'),
    panhala: t('Panhala'),
    malkapur: t('Malkapur'),
    shirala: t('Shirala'),
    walwa: t('Walwa'),
    ohanet: t('Ohanet'),
    tiguentourine: t('Tiguentourine'),
    hassimessaoud: t('Hassi Messaoud'),
    metlili: t('Metlili'),
  };
  return labels[region] ?? region;
}

function groupLabel(group) {
  const labels = {
    UK: t('UK'),
    Europe: t('Europe'),
    Americas: t('Americas'),
    'Asia-Pacific': t('Asia-Pacific'),
    'Middle East & Africa': t('Middle East & Africa'),
  };
  return labels[group] ?? group;
}

// Reading extras (2026-12-06): cameras Windy does not carry. The
// Caversham Wharf Thames stream is the one camera genuinely inside
// Reading — a public YouTube live stream from WebcamTaxi (channel
// UCXrm54CbMQFZz9HbfuFfZ-A, verified on webcamtaxi.com 2026-12-06:
// their own page embeds this channel's live_stream), so it is
// embedded via the channel's live_stream player. The COUNCIL cameras
// are EMBEDDED too (ordered by $shamz 2026-12-06 19:02 GMT): the
// pictures belong to the council and their terms ban reproduction
// without written permission — he chose to embed anyway. Worst case
// they ask us to take them down and we remove them. No stable direct
// image URL could be found for the council cameras (their TR Live
// page is JS-driven; the 2004 CCTV .aspx paths are 404; Wayback is
// 403), so the council section embeds their live-traffic-cameras
// page itself in an iframe — the framing check in
// cctv-worldwide-build/verify-worldwide.mjs reports whether the
// page allows framing. Oscura and the M4 cameras stay LINK-OUTS
// (no reuse licence / licence application pending).
// See ~/workspace/shamz-eye/cctv-uk-research.md.
const READING_EXTRAS = Object.freeze({
  live: Object.freeze({
    name: 'River Thames, Caversham Wharf',
    embed:
      'https://www.youtube.com/embed/live_stream?channel=UCXrm54CbMQFZz9HbfuFfZ-A&rel=0',
  }),
  council: Object.freeze({
    page: 'https://reading-travelinfo.co.uk/live-traffic-cameras',
  }),
  links: Object.freeze([
    Object.freeze({ key: 'oscura', url: 'https://www.oscura.co.uk/readingcam.php' }),
    Object.freeze({ key: 'm4', url: 'https://www.motorwaycameras.co.uk/' }),
  ]),
});

// Same literal-t() rule as regionLabel: the extractor only sees
// literal arguments, so the extras strings live in this map.
function readingExtrasText() {
  return {
    liveTitle: t('River Thames, Caversham Wharf'),
    liveLine: t('Live stream · WebcamTaxi'),
    councilTitle: t('Reading Borough Council traffic cameras'),
    councilNote: t('Images: Reading Borough Council'),
    alsoHeading: t('Also in Reading'),
    oscura: t('Oscura town centre webcam'),
    m4: t('M4 motorway cameras (J10–J12)'),
  };
}

/**
 * Static HTML for the Reading extras. Built once at init into its own
 * element (not on every render) so the embedded live players are never
 * re-created — rebuilding an iframe would restart the stream.
 */
function readingExtrasHtml() {
  const text = readingExtrasText();
  const live = READING_EXTRAS.live;
  let html = `<div style="margin-top:8px;color:#ffffff">${esc(text.liveTitle)}</div>`;
  html += `<div style="color:#aaaaaa">${esc(text.liveLine)}</div>`;
  html += `<iframe src="${esc(live.embed)}" title="${esc(text.liveTitle)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:4px;margin:6px 0 4px"></iframe>`;
  html += `<div style="margin-top:8px;color:#ffffff">${esc(text.councilTitle)}</div>`;
  html += `<div style="color:#aaaaaa">${esc(text.councilNote)}</div>`;
  html += `<iframe src="${esc(READING_EXTRAS.council.page)}" title="${esc(text.councilTitle)}" loading="lazy" style="display:block;width:100%;height:420px;border:0;border-radius:4px;margin:6px 0 4px"></iframe>`;
  html += `<div style="margin-top:2px"><a href="${esc(READING_EXTRAS.council.page)}" target="_blank" rel="noopener" style="color:#e8c15a">${esc(t('Watch live'))}</a></div>`;
  html += `<div style="color:#aaaaaa;margin-top:8px">${esc(text.alsoHeading)}</div>`;
  for (const link of READING_EXTRAS.links) {
    html += `<div style="margin-top:6px;color:#ffffff">${esc(text[link.key])}<br><a href="${esc(link.url)}" target="_blank" rel="noopener" style="color:#e8c15a">${esc(t('Watch live'))}</a></div>`;
  }
  return html;
}

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the public-webcam layer: gold pins on the globe + watch panel. */
export function createOsintWebcamsLayer({ source } = {}) {
  if (typeof source?.getCameras !== 'function')
    throw new TypeError('Public webcams require a camera source');
  if (typeof source?.getWindyCameras !== 'function')
    throw new TypeError('Public webcams require a Windy camera source');
  let _panel = null;
  let _body = null;
  let _selector = null;
  let _extras = null;
  let _cameras = null;
  let _windy = null;
  let _windyNextOffset = null; // null = no further Windy page (or none loaded)
  let _windyLoadingMore = false;
  let _region = 'featured';
  let _request = null;
  let _lastError = null;
  let _enabled = false;

  function isWindyRegion() {
    return _region !== 'featured';
  }

  function hasExtras(region) {
    return region === 'reading';
  }

  function render() {
    if (!_body) return;
    if (_extras) _extras.style.display = hasExtras(_region) ? '' : 'none';
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('Public Webcams')}</div>`;
    lines += `<div style="color:#aaaaaa;margin-top:4px">${t('Open cameras anyone can watch — no face matching.')}</div>`;
    if (_selector) {
      // The selector wraps: 15 regions can never fit one row, and a
      // single unbreakable row is what clipped on a 390px phone (the
      // panel is fixed-width, so the row must wrap inside it, not
      // widen it). Group headings break the rows by continent.
      let html = '';
      for (const { group, regions } of REGION_GROUPS) {
        if (group) {
          html += `<div style="flex:0 0 100%;color:#888888;font-size:11px;margin-top:6px">${esc(groupLabel(group))}</div>`;
        }
        for (const region of regions) {
          html +=
            `<button data-region="${region}" style="padding:3px 8px;cursor:pointer;border:1px solid #d4af37;border-radius:4px;font-family:monospace;font-size:12px;` +
            (_region === region
              ? 'background:#d4af37;color:#111111;font-weight:bold;'
              : 'background:transparent;color:#e8c15a;') +
            `">${esc(regionLabel(region))}</button>`;
        }
      }
      _selector.innerHTML = html;
    }
    if (isWindyRegion()) {
      lines += `<div style="color:#aaaaaa;margin-top:6px">${t('Webcams provided by windy.com')}</div>`;
      if (!_windy && !_lastError) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Loading cameras…')}</div>`;
      } else if (_windy && _windy.cameras.length === 0) {
        // "No cameras available" only when the region truly has
        // nothing — not when the extras above it are showing.
        if (hasExtras(_region)) {
          lines += `<div style="color:#888888;margin-top:6px">${t('No Windy cameras in this region')}</div>`;
        } else {
          lines += `<div style="margin-top:6px;color:#ffffff">${t('No cameras available')}</div>`;
        }
      } else if (_windy) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Showing {shown} of {total} cameras', { shown: _windy.cameras.length, total: _windy.total })}</div>`;
        for (const cam of _windy.cameras) {
          // data-cam-* marks the row clickable: clicking the title flies
          // the camera to that camera (Fix 5). The Watch live link
          // inside keeps its own behaviour — see the _body handler.
          lines += `<div data-cam-id="${esc(cam.id)}" data-cam-lat="${cam.lat}" data-cam-lon="${cam.lon}" style="margin-top:8px;color:#ffffff;cursor:pointer">`;
          if (cam.imageUrl) {
            lines += `<img src="${esc(cam.imageUrl)}" alt="${esc(cam.title)}" loading="lazy" style="display:block;width:100%;max-height:90px;object-fit:cover;border-radius:4px;margin-bottom:4px">`;
          }
          lines += `${esc(cam.title)} <span style="color:#888888">(${esc(cam.city)})</span>`;
          if (cam.pageUrl) {
            lines += `<br><a href="${esc(cam.pageUrl)}" target="_blank" rel="noopener" style="color:#e8c15a">${t('Watch live')}</a>`;
          }
          lines += `</div>`;
        }
        // Load more: shown only while the server says another page
        // exists (nextOffset !== null). It appends the next 50 rows
        // and pins; it hides itself on the last page.
        if (_windyNextOffset !== null) {
          lines +=
            `<button data-load-more ${_windyLoadingMore ? 'disabled' : ''} style="display:block;margin:10px 0 0;padding:5px 10px;cursor:pointer;border:1px solid #d4af37;border-radius:4px;font-family:monospace;font-size:12px;background:transparent;color:#e8c15a;` +
            (_windyLoadingMore ? 'opacity:0.5;cursor:default;' : '') +
            `">${esc(t('Load more'))}</button>`;
        }
      }
    } else if (!_cameras && !_lastError) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Loading cameras…')}</div>`;
    } else if (_cameras && _cameras.length === 0) {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('No cameras available')}</div>`;
    } else if (_cameras) {
      for (const cam of _cameras) {
        lines += `<div data-cam-id="${esc(cam.id)}" data-cam-lat="${cam.lat}" data-cam-lon="${cam.lon}" style="margin-top:6px;color:#ffffff;cursor:pointer">${esc(cam.name)} <span style="color:#888888">(${esc(cam.city)})</span><br><a href="${esc(cam.url)}" target="_blank" rel="noopener" style="color:#e8c15a">${t('Watch live')}</a></div>`;
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
  }

  function showPins() {
    if (isWindyRegion()) {
      if (!_windy) return;
      setOverlayEntries(
        OVERLAY_SOURCE_ID,
        _windy.cameras.map((cam) => ({
          id: `osint-webcams:windy:${_region}:${cam.id}`,
          position: Cesium.Cartesian3.fromDegrees(cam.lon, cam.lat),
          variant: 'label',
          title: cam.title,
          details: [],
          accent: '#ffd76a',
          horizonCull: true,
        })),
      );
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
      return;
    }
    if (!_cameras) return;
    setOverlayEntries(
      OVERLAY_SOURCE_ID,
      _cameras.map((cam) => ({
        id: `osint-webcams:${cam.id}`,
        position: Cesium.Cartesian3.fromDegrees(cam.lon, cam.lat),
        variant: 'label',
        title: cam.name,
        details: [],
        accent: '#ffd76a',
        horizonCull: true,
      })),
    );
    setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
  }

  function hidePins() {
    setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
    clearOverlaySource(OVERLAY_SOURCE_ID);
  }

  async function loadFeatured() {
    if (_cameras || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    render();
    try {
      const payload = await source.getCameras({ signal: request.signal });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _cameras = payload.cameras;
      render();
      showPins();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintWebcams] Load error:', e);
      _lastError = e?.message || t('Cameras unavailable');
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  async function loadWindy(region, { append = false } = {}) {
    if (!_enabled) return;
    // Append only makes sense with a loaded page and another page
    // to fetch; the button is disabled while one is in flight.
    if (append && (!_windy || _windyNextOffset === null || _windyLoadingMore)) {
      return;
    }
    // Windy is always a fresh call: free-tier image URLs expire after
    // 10 minutes, so a cached payload would serve dead thumbnails.
    _request?.abort();
    const request = new AbortController();
    _request = request;
    if (append) {
      _windyLoadingMore = true;
    } else {
      _lastError = null;
      _windyNextOffset = null;
    }
    render();
    try {
      const payload = await source.getWindyCameras(region, {
        signal: request.signal,
        offset: append ? _windyNextOffset : 0,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      if (_region !== region) return;
      if (append) {
        // Append rows and keep the accumulated list — the pins and
        // the "Showing X of Y" line both read _windy.cameras.
        // _windyNextOffset is the single source of truth for whether
        // the button shows, so it moves with the payload.
        _windy = {
          ..._windy,
          cameras: [..._windy.cameras, ...payload.cameras],
          total: payload.total,
          nextOffset: payload.nextOffset ?? null,
        };
        _windyNextOffset = payload.nextOffset ?? null;
        _windyLoadingMore = false;
      } else {
        _windy = payload;
        _windyNextOffset = payload.nextOffset ?? null;
      }
      render();
      showPins();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      if (_region !== region) return;
      console.warn('[Data:OsintWebcams] Windy load error:', e);
      _lastError = e?.message || t('Windy cameras unavailable');
      // A failed append keeps the cameras already shown and re-enables
      // the button so the user can retry; a failed fresh load shows
      // the error line only (as before).
      _windyLoadingMore = false;
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  function loadMoreWindy() {
    if (!_enabled || !isWindyRegion() || !_windy) return;
    if (_windyNextOffset === null || _windyLoadingMore) return;
    void loadWindy(_region, { append: true });
  }

  function load() {
    if (!_enabled) return;
    if (isWindyRegion()) void loadWindy(_region);
    else void loadFeatured();
  }

  function selectRegion(region) {
    if (!REGIONS.includes(region) || region === _region) return;
    // Switching region unloads the old one: abort its request, drop
    // its pins and its data, reset the paging state, then load the
    // new region fresh.
    _request?.abort();
    _request = null;
    _windy = null;
    _windyNextOffset = null;
    _windyLoadingMore = false;
    hidePins();
    _region = region;
    _lastError = null;
    render();
    // Fix 5: fly the camera to the new region's centre BEFORE loading —
    // the pins are placed at the region's coordinates, so without the
    // flight they stay off-screen. The flight must not wait on the
    // Windy fetch (seconds on live, unavailable on a dev server with
    // no Windy egress). Featured has no centre and never flies.
    const target = webcamRegionFocusTarget(region);
    if (target) requestWorldFocus(target);
    load();
  }

  const layer = {
    id: 'osint-webcams',
    name: 'Public Webcams',
    icon: '◉',
    source: 'EarthCam · Windy',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('Public webcams layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-webcams-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:1596px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('Public Webcams');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _selector = document.createElement('div');
      // Flex + wrap + gap: the selector must wrap inside the panel's
      // fixed width (300px desktop, full sheet width on a phone), never
      // overflow it. The old single-row buttons had no wrap point and
      // clipped off the right edge on mobile.
      _selector.style.cssText =
        'display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px;';
      _selector.addEventListener('click', (event) => {
        const button = event.target?.closest?.('button[data-region]');
        if (button) selectRegion(button.dataset.region);
      });
      _extras = document.createElement('div');
      _extras.innerHTML = readingExtrasHtml();
      _body = document.createElement('div');
      _body.addEventListener('click', (event) => {
        const button = event.target?.closest?.('button[data-load-more]');
        if (button) {
          loadMoreWindy();
          return;
        }
        // Fix 5: clicking a camera row title flies the camera to that
        // camera. Links ("Watch live") and buttons keep their own
        // behaviour — the click must not yank the camera when the user
        // only opens a stream.
        if (event.target?.closest?.('a, button')) return;
        const row = event.target?.closest?.('[data-cam-lat]');
        if (!row?.getAttribute) return;
        const target = webcamCameraFocusTarget({
          id: row.getAttribute('data-cam-id'),
          lat: Number.parseFloat(row.getAttribute('data-cam-lat')),
          lon: Number.parseFloat(row.getAttribute('data-cam-lon')),
        });
        if (target) requestWorldFocus(target);
      });
      _panel.append(header, _selector, _extras, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 4);
      bindOsintPanelLayout();
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintWebcams] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      // A Windy region always reloads on open — its image tokens
      // expire after 10 minutes. Featured keeps its cached list.
      if (isWindyRegion()) void loadWindy(_region);
      else {
        void loadFeatured();
        if (_cameras) showPins();
      }
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      hidePins();
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      // Alive means enabled — not "cameras loaded yet". The panel is
      // opened in order to GET the cameras; returning false here would
      // make the lifecycle reject the enable (see lifecycle.js). The
      // panel renders its own "Loading…" state until load() delivers.
      return true;
    },

    destroy() {
      _request?.abort();
      _request = null;
      _cameras = null;
      _windy = null;
      _windyNextOffset = null;
      _windyLoadingMore = false;
      _region = 'featured';
      hidePins();
      _panel?.remove();
      _panel = null;
      _selector = null;
      _extras = null;
      _body = null;
      _enabled = false;
    },
  };

  return layer;
}
