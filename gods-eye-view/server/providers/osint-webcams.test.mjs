import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WINDY_REGIONS,
  mapWindyWebcam,
  mapWindyWebcams,
  osintWebcamsProxy,
  parseWindyOffset,
} from './osint-webcams.js';

// A realistic Windy v3 list payload (shape per the v3 client reference:
// api.windy.com/webcams/api/v3, include=location,images,urls). Titles
// and coordinates are real public places; image/page URLs are
// placeholders — the mapping only checks they pass through, and no
// live Windy call is ever made here (this VM's egress denies
// api.windy.com; see cctv-windy-build/NOTES.md).
const CANNED = {
  total: 873,
  has_more: true,
  webcams: [
    {
      webcamId: 1515017464,
      title: 'London: Trafalgar Square',
      status: 'active',
      viewCount: 123456,
      location: {
        latitude: 51.508,
        longitude: -0.128,
        city: 'London',
        country: 'United Kingdom',
      },
      images: {
        current: { url: 'https://img.example/current/1515017464.jpg' },
      },
      urls: { detail: 'https://www.windy.com/webcams/1515017464' },
    },
    {
      webcamId: 1515017001,
      title: 'London: Abbey Road',
      status: 'active',
      location: {
        latitude: 51.5321,
        longitude: -0.1774,
        city: 'London',
        country: 'United Kingdom',
      },
      images: {
        current: { preview: 'https://img.example/preview/1515017001.jpg' },
      },
      urls: { detail: 'https://www.windy.com/webcams/1515017001' },
    },
    {
      webcamId: 1515017999,
      title: 'Closed camera',
      status: 'inactive',
      location: { latitude: 51.5, longitude: -0.12, city: 'London' },
    },
    {
      webcamId: 1515018000,
      title: '',
      status: 'active',
      location: { latitude: 51.5, longitude: -0.12, city: 'London' },
    },
    {
      webcamId: 1515018001,
      title: 'No position',
      status: 'active',
      location: { city: 'London' },
    },
  ],
};

function captureHandler() {
  let handler;
  osintWebcamsProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq({ url, method }) {
  return { url, method };
}

function mockRes() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function callHandler(handler, opts) {
  const res = mockRes();
  await handler(mockReq(opts), res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

test('Windy regions are the UK, Europe, Americas, Asia-Pacific and Dubai set', () => {
  assert.deepEqual(Object.keys(WINDY_REGIONS).sort(), [
    'aarhus',
    'abalessa',
    'aberdeen',
    'abidjan',
    'abiramam',
    'abraham',
    'abudhabi',
    'abuja',
    'accra',
    'adalur',
    'addisababa',
    'adelaide',
    'adelanto',
    'adimali',
    'adonkia',
    'adoor',
    'adrar',
    'adukkam',
    'aerodrom',
    'agadez',
    'agadir',
    'agaram',
    'agastheeswaram',
    'agra',
    'ahmedabad',
    'ahmednagar',
    'aindefla',
    'ainguezzam',
    'aintemouchent',
    'aiud',
    'ajra',
    'akabli',
    'akola',
    'alagankulam',
    'alagapuri',
    'alameda',
    'alamo',
    'alanganallur',
    'alangulam',
    'alappuzha',
    'alba',
    'albaiulia',
    'albuquerque',
    'alexandria',
    'algiers',
    'alicante',
    'aligarh',
    'alikalia',
    'aliko',
    'allentown',
    'allinagaram',
    'almaden',
    'almaty',
    'alpine',
    'alta',
    'alton',
    'alunu',
    'aluva',
    'alwarthirunagari',
    'amalga',
    'amargosavalley',
    'amarillo',
    'ambalappuzha',
    'ambasamudram',
    'ambernath',
    'americanfork',
    'amguid',
    'ammachiyapuram',
    'amman',
    'ammapatti',
    'ammayanaickanur',
    'amravati',
    'amritsar',
    'amsterdam',
    'anaemalit',
    'anaikaraipatti',
    'anaiyur',
    'anchorage',
    'andersonjunction',
    'andipatti',
    'anina',
    'aninoasa',
    'ankalkhop',
    'ankara',
    'annaba',
    'antananarivo',
    'antigonea',
    'antimony',
    'antioch',
    'anumanthanpatti',
    'aougrout',
    'aoulef',
    'apollonia',
    'appipatti',
    'applevalley',
    'aptos',
    'aracinovo',
    'arad',
    'arag',
    'arak',
    'aralvaimozhi',
    'arandjelovac',
    'aranitas',
    'arasanoor',
    'arequipa',
    'ariyakudi',
    'ariyaman',
    'ariyankundu',
    'armen',
    'aromas',
    'arras',
    'arren',
    'arroyogrande',
    'arumuganeri',
    'aruppukkottai',
    'arusha',
    'arvin',
    'asansol',
    'ashgabat',
    'ashsprings',
    'ashta',
    'asuncion',
    'aswan',
    'asyut',
    'atascadero',
    'athangaraipatti',
    'athangudi',
    'athani',
    'athens',
    'atherton',
    'athoor',
    'athur',
    'atlanta',
    'atpadi',
    'attingal',
    'attuvampatti',
    'auckland',
    'augusta',
    'aundipatti',
    'aurangabad',
    'aurora',
    'authoor',
    'avaniyapuram',
    'avon',
    'ayakudi',
    'ayarkunnam',
    'ayyalur',
    'ayyampalayam',
    'ayyampatti',
    'ayyanarkulam',
    'azhagapuri',
    'babeni',
    'bacau',
    'badjia',
    'badlapur',
    'bafata',
    'bafodia',
    'bafoulabe',
    'bagalkot',
    'bagbwe',
    'baghdad',
    'bagruwa',
    'baia',
    'baiadearama',
    'baileolanesti',
    'bailesti',
    'baima',
    'bajramcurri',
    'bakel',
    'baker',
    'bakersfield',
    'baku',
    'balakombai',
    'balasamudram',
    'balcesti',
    'baldushk',
    'ballaban',
    'balldre',
    'balldren',
    'ballsh',
    'bals',
    'baltimore',
    'bamako',
    'bambadinca',
    'bambey',
    'bamoi',
    'bandajuma',
    'bandiagara',
    'bandung',
    'banfora',
    'bangalore',
    'bangkok',
    'bangui',
    'banjaluka',
    'bankass',
    'banskabystrica',
    'banta',
    'baoma',
    'baomahun',
    'barbatesti',
    'barbullush',
    'barcelona',
    'bardhoc',
    'bareilly',
    'bargny',
    'bari',
    'barlad',
    'barmoi',
    'barranquilla',
    'barri',
    'barshi',
    'barstow',
    'baru',
    'basra',
    'basse',
    'bathore',
    'bathurst',
    'batkanu',
    'batlagundu',
    'batna',
    'batonrouge',
    'battlemountain',
    'bauya',
    'baz',
    'bearrivercity',
    'beatty',
    'beaver',
    'beaverdam',
    'bechar',
    'bedanda',
    'beed',
    'begampur',
    'beijing',
    'beira',
    'beirut',
    'bejaia',
    'belagavi',
    'belfast',
    'belgrade',
    'belmont',
    'belohorizonte',
    'belsh',
    'bendu',
    'bendugu',
    'benicia',
    'beniisguen',
    'benimellal',
    'benisuef',
    'benjamin',
    'benlomond',
    'benson',
    'benton',
    'benty',
    'beowawe',
    'berane',
    'berat',
    'berbesti',
    'berdice',
    'bergen',
    'berijam',
    'berkeley',
    'berlin',
    'berovo',
    'berrechid',
    'berriane',
    'bersnik',
    'beryl',
    'berzhite',
    'bestrove',
    'beyla',
    'bhagalpur',
    'bhandara',
    'bhavnagar',
    'bhiwandi',
    'bhopal',
    'bhubaneswar',
    'bhusawal',
    'bicaj',
    'bicknell',
    'bidar',
    'bigcottonwood',
    'bigene',
    'bignona',
    'bigpine',
    'bihac',
    'bijeljina',
    'bijelopolje',
    'bikaner',
    'bilbao',
    'bilisht',
    'binkolo',
    'biriwa',
    'birkelane',
    'birmingham',
    'bishkek',
    'bishop',
    'biskra',
    'bissau',
    'bissikrima',
    'bissora',
    'bistrice',
    'bistrita',
    'bitola',
    'bla',
    'blaj',
    'blama',
    'blantyre',
    'blida',
    'blinisht',
    'bloemfontein',
    'bloomington',
    'bluecreek',
    'bluediamond',
    'bluffdale',
    'bo',
    'boajibu',
    'bobodioulasso',
    'boboshtice',
    'bodinayakanur',
    'boffa',
    'boga',
    'bogalur',
    'bogdanci',
    'bogota',
    'bogovinje',
    'boise',
    'boke',
    'bolama',
    'bologna',
    'bombalishebora',
    'bommayagoundanpatti',
    'bomminaickanpatti',
    'bonnydoon',
    'bonthe',
    'boothapandi',
    'boothipuram',
    'bor',
    'bordeaux',
    'bordjbadjimokhtar',
    'bordjbouarreridj',
    'bordjomardriss',
    'borje',
    'boron',
    'borsh',
    'bosilovo',
    'boston',
    'bothwell',
    'botosani',
    'bouda',
    'bougouni',
    'bouhraoua',
    'bouira',
    'boulder',
    'bouldercity',
    'bouldercreek',
    'boumerdes',
    'bounkiling',
    'bounoura',
    'bountiful',
    'brad',
    'bradashesh',
    'bradford',
    'bradley',
    'braila',
    'brasilia',
    'bratislava',
    'brazzaville',
    'brezoi',
    'brianhead',
    'bridgeport',
    'brighamcity',
    'brighton',
    'brikama',
    'brisbane',
    'bristol',
    'brno',
    'broje',
    'brookdale',
    'brookfields',
    'brookside',
    'brownsville',
    'brussels',
    'brvenica',
    'brycecanyon',
    'buba',
    'bubaque',
    'bubullime',
    'bucharest',
    'budapest',
    'budhgaon',
    'budva',
    'buedu',
    'buellton',
    'buenosaires',
    'buffalo',
    'bujan',
    'bula',
    'bulawayo',
    'buldhana',
    'bulgarec',
    'bullfrog',
    'bulqize',
    'bum',
    'bumbestijiu',
    'bumbuna',
    'bumpe',
    'bunesti',
    'bunkerville',
    'bunumbu',
    'burbank',
    'burgas',
    'burlingame',
    'burrel',
    'busan',
    'bushat',
    'bushkash',
    'bushtrice',
    'butel',
    'butrint',
    'buttonwillow',
    'buzau',
    'bytyc',
    'cacak',
    'cacheu',
    'cacine',
    'caineville',
    'cairo',
    'cakran',
    'calaba',
    'calafat',
    'calan',
    'calarasi',
    'calgary',
    'cali',
    'caliente',
    'californiacity',
    'calimanesti',
    'callao',
    'calnevari',
    'camarillo',
    'cambridge',
    'campbell',
    'campina',
    'canberra',
    'canchungo',
    'cancun',
    'cannonville',
    'capetown',
    'capitola',
    'caracal',
    'caracas',
    'caransebes',
    'cardiff',
    'carlin',
    'carpinteria',
    'cartagena',
    'casablanca',
    'caska',
    'castroville',
    'catania',
    'catio',
    'causey',
    'cebu',
    'cedarcity',
    'cedarhills',
    'centar',
    'centarzupa',
    'centerville',
    'central',
    'cerrik',
    'cesinovooblesevo',
    'cha',
    'chair',
    'chalakudy',
    'chamarajanagar',
    'chandrapur',
    'changanassery',
    'changsha',
    'charleston',
    'charlotte',
    'charouine',
    'chatrapatti',
    'chattanooga',
    'chavara',
    'chekkanurani',
    'chengannur',
    'chengdu',
    'chennai',
    'cheranmahadevi',
    'cherrycreek',
    'chettinaickenpatti',
    'chiangmai',
    'chicago',
    'chikkamagaluru',
    'chikodi',
    'chinnakanal',
    'chinnalapatti',
    'chinnamanur',
    'chinnaovulapuram',
    'chisinau',
    'chittarkottai',
    'chlef',
    'chongqing',
    'christchurch',
    'chuchersandevo',
    'cincinnati',
    'circleville',
    'clarkston',
    'clearfield',
    'cleveland',
    'clinetown',
    'clinton',
    'clujnapoca',
    'coaldale',
    'coalville',
    'coimbatore',
    'colachel',
    'coldcreek',
    'collinston',
    'colma',
    'cologne',
    'colombo',
    'columbus',
    'comanesti',
    'conakry',
    'concord',
    'congotown',
    'constanta',
    'contuboel',
    'copenhagen',
    'corabia',
    'corcoran',
    'cordoba',
    'corinne',
    'cornish',
    'corona',
    'corovode',
    'corpuschristi',
    'corralitos',
    'cosse',
    'costesti',
    'cotonou',
    'cottonwoodheights',
    'courtallam',
    'cove',
    'coventry',
    'coyah',
    'craiova',
    'crescentvalley',
    'crowleylake',
    'croydon',
    'crystalbay',
    'cugir',
    'cumbum',
    'cupertino',
    'cuprija',
    'curitiba',
    'curlew',
    'currant',
    'currie',
    'cusco',
    'cutler',
    'cuttack',
    'dabola',
    'dagana',
    'dahiwadi',
    'dahra',
    'dajc',
    'dakar',
    'dakhla',
    'dalaba',
    'dalian',
    'dallas',
    'dalycity',
    'damietta',
    'dammeronvalley',
    'danang',
    'danicei',
    'daniel',
    'dardhe',
    'daressalaam',
    'daru',
    'darwin',
    'dasse',
    'davanagere',
    'davao',
    'davenport',
    'dayabendahoua',
    'dayton',
    'dea',
    'debar',
    'debarca',
    'debdeb',
    'debrecen',
    'dedaj',
    'dedougou',
    'deeth',
    'dehradun',
    'delano',
    'delcevo',
    'delhi',
    'delle',
    'delta',
    'delvine',
    'dema',
    'demirhisar',
    'demirkapija',
    'denio',
    'denpasar',
    'denver',
    'derjan',
    'dermish',
    'derry',
    'deseret',
    'desmoines',
    'detroit',
    'deva',
    'devadanapatti',
    'devakottai',
    'devikulam',
    'devilsslide',
    'devipattinam',
    'deweyville',
    'dhaka',
    'dhalgaon',
    'dhanbad',
    'dhanushkodi',
    'dharwad',
    'dhermi',
    'dhoksat',
    'dhule',
    'dia',
    'diamondvalley',
    'diang',
    'diapaga',
    'dibia',
    'diecke',
    'diema',
    'dimal',
    'dindigul',
    'dinguiraye',
    'dinuba',
    'diourbel',
    'divjake',
    'dixon',
    'djanet',
    'djelfa',
    'djenne',
    'djibo',
    'djibouti',
    'doboj',
    'dodo',
    'dodoma',
    'doha',
    'dojran',
    'doko',
    'dolneni',
    'dombivli',
    'dombuchery',
    'dorez',
    'dori',
    'dortmund',
    'douala',
    'downey',
    'dragasani',
    'draper',
    'drenove',
    'dresden',
    'drobeta',
    'drobetaturnuseverin',
    'dropull',
    'drugovo',
    'drymades',
    'dubai',
    'dublin',
    'dubreka',
    'ducaj',
    'duckcreekvillage',
    'duckwater',
    'ducor',
    'dugway',
    'dukas',
    'dukat',
    'dundee',
    'dunkan',
    'dunphy',
    'duraisamypuram',
    'durban',
    'durgapur',
    'durres',
    'dushanbe',
    'dushkarak',
    'dyer',
    'eaglemountain',
    'earlimart',
    'eastcanyon',
    'eastpaloalto',
    'echo',
    'eden',
    'edinburgh',
    'edmonton',
    'elatteuf',
    'elbasan',
    'elbayadh',
    'elberta',
    'eldoret',
    'elgranada',
    'eljadida',
    'elkgrove',
    'elko',
    'elkridge',
    'elmansoura',
    'elmenia',
    'eloued',
    'elpaso',
    'eltarf',
    'elumalai',
    'elwood',
    'ely',
    'emaneswaram',
    'emeraldhills',
    'emigrationcanyon',
    'empada',
    'empire',
    'encheia',
    'endapuli',
    'enoch',
    'enterprise',
    'eral',
    'eraniel',
    'erasakkanaickanur',
    'erattupetta',
    'erind',
    'eriodu',
    'errachidia',
    'erseke',
    'erumalainaickenpatti',
    'erumely',
    'erwadi',
    'escalante',
    'escondido',
    'eskdale',
    'essaouira',
    'essen',
    'ethakovil',
    'ettayapuram',
    'ettumanoor',
    'eureka',
    'exeter',
    'fadangourma',
    'fadugu',
    'fagaras',
    'fairfield',
    'fairo',
    'faiyum',
    'fajze',
    'fakunya',
    'falaba',
    'fallon',
    'fana',
    'farafenni',
    'faranah',
    'farim',
    'farke',
    'farmersville',
    'farmington',
    'farrwest',
    'fatick',
    'faust',
    'felton',
    'fenoughil',
    'fernley',
    'ferras',
    'ferryjunction',
    'fez',
    'fiama',
    'fielding',
    'fier',
    'fierze',
    'filiasi',
    'fillmore',
    'finiq',
    'fintonia',
    'fishta',
    'florence',
    'flowell',
    'focsani',
    'fontana',
    'forecariah',
    'foredugu',
    'fortaleza',
    'fortwayne',
    'fostercity',
    'foundiougne',
    'fourahbay',
    'fowler',
    'frakull',
    'francesti',
    'francis',
    'frasher',
    'fratar',
    'freedom',
    'fremont',
    'fresno',
    'fria',
    'fruitheights',
    'fukuoka',
    'fulacunda',
    'fullerton',
    'funar',
    'fushearrez',
    'fushebulqize',
    'fushecidhen',
    'fushekruje',
    'fushekuqe',
    'fuzhou',
    'gabbs',
    'gaborone',
    'gabu',
    'gadag',
    'gadchiroli',
    'gadhinglaj',
    'galati',
    'gallinesperi',
    'gandy',
    'gangavathi',
    'ganguvarpatti',
    'gao',
    'gaoua',
    'gaoual',
    'gardencity',
    'gardnerville',
    'gargoti',
    'garland',
    'garrison',
    'gaura',
    'gaya',
    'gazibaba',
    'gbalahun',
    'gbalamuya',
    'gbamgbama',
    'gbane',
    'gbangbaia',
    'gbangbatok',
    'gbangbatoke',
    'gbantikamaranka',
    'gbap',
    'gbendembu',
    'gbendembungowahun',
    'gbense',
    'gbinti',
    'gbo',
    'gbokobana',
    'gbondapi',
    'gbonge',
    'gdansk',
    'gendema',
    'genoa',
    'genola',
    'geoagiu',
    'gerihun',
    'gerlach',
    'gevgelija',
    'ghardaia',
    'ghaziabad',
    'gheorgheni',
    'giehun',
    'gilroy',
    'giurgiu',
    'giza',
    'gjader',
    'gjegjan',
    'gjergjan',
    'gjinaj',
    'gjinar',
    'gjirokaster',
    'gjorcepetrov',
    'gjorice',
    'gjuras',
    'glasgow',
    'glenbrook',
    'glendale',
    'gloucester',
    'gobaru',
    'goderich',
    'gokak',
    'golaj',
    'golconda',
    'goldcoast',
    'goldfield',
    'goldhill',
    'goldpoint',
    'golem',
    'golesti',
    'goleta',
    'gondama',
    'gondia',
    'gonzales',
    'goodsprings',
    'gopalapuram',
    'gorahun',
    'gorakhpur',
    'goramakono',
    'goramamende',
    'goshen',
    'gossas',
    'gostivar',
    'gothenburg',
    'goudiry',
    'goudomp',
    'govindanagaram',
    'govora',
    'grabian',
    'grabom',
    'grabove',
    'gracen',
    'gradiska',
    'gradsko',
    'grafton',
    'gramsh',
    'granada',
    'grandprairie',
    'grantsville',
    'graz',
    'greenbay',
    'greenfield',
    'greensboro',
    'greenville',
    'gribe',
    'grousecreek',
    'grover',
    'groverbeach',
    'grykecaje',
    'guadalajara',
    'guadalupe',
    'guangzhou',
    'guatemalacity',
    'guayaquil',
    'gudalur',
    'gueckedou',
    'guelma',
    'guelmim',
    'guerrara',
    'gujiliamparai',
    'gullapuram',
    'gundupatti',
    'gunlock',
    'guntur',
    'gurre',
    'guwahati',
    'gwalior',
    'hajmel',
    'halfmoonbay',
    'halleck',
    'hamblin',
    'hamburg',
    'hamilton',
    'hanford',
    'hangha',
    'hangzhou',
    'hanksville',
    'hanoi',
    'hanover',
    'hanselvalley',
    'hanumanthanpatti',
    'harare',
    'harbin',
    'haripad',
    'haripur',
    'harrisburg',
    'harrisville',
    'hassan',
    'hassilefhal',
    'hassimessaoud',
    'hastings',
    'hatch',
    'hateg',
    'hatkanangle',
    'havana',
    'haveri',
    'hawthorne',
    'hayward',
    'hazen',
    'hebercity',
    'hekal',
    'helshan',
    'helsinki',
    'henefer',
    'henrieville',
    'hercegnovi',
    'heremakono',
    'hermosillo',
    'herriman',
    'hesperia',
    'hialeah',
    'hideout',
    'highland',
    'hiko',
    'hillsborough',
    'hillstation',
    'himara',
    'himare',
    'hinckley',
    'hingoli',
    'hobart',
    'hochiminhcity',
    'holden',
    'holladay',
    'holtas',
    'holte',
    'homesh',
    'honeyville',
    'hongkong',
    'hooper',
    'horezu',
    'hoti',
    'hotolisht',
    'houston',
    'howell',
    'hoytsville',
    'hradeckralove',
    'hubballi',
    'hue',
    'hunedoara',
    'huntingtonbeach',
    'huntsville',
    'hydepark',
    'hyderabad',
    'hyrum',
    'iasi',
    'ibapah',
    'ichalkaranji',
    'idles',
    'ifrane',
    'ilayangudi',
    'ilinden',
    'illizi',
    'imlay',
    'imperi',
    'inamenas',
    'inamguel',
    'inclinevillage',
    'independence',
    'indianapolis',
    'indiansprings',
    'indore',
    'inekker',
    'inghar',
    'inglewood',
    'ingore',
    'inguezzam',
    'innsbruck',
    'insalah',
    'interlaken',
    'inverness',
    'inzegmir',
    'ione',
    'irvine',
    'islamabad',
    'islampur',
    'ismailia',
    'istanbul',
    'ivins',
    'jabalpur',
    'jackpot',
    'jackson',
    'jacksonville',
    'jagodina',
    'jahn',
    'jaiama',
    'jaipur',
    'jakarta',
    'jalandhar',
    'jale',
    'jalgaon',
    'jalna',
    'jamnagar',
    'jamshedpur',
    'jangalpatti',
    'jarbidge',
    'jath',
    'jawie',
    'jaysingpur',
    'jean',
    'jeddah',
    'jegunovce',
    'jeyamangalam',
    'jiggs',
    'jihlava',
    'jijel',
    'jimmi',
    'joalfadiouth',
    'jodhpur',
    'johannesburg',
    'jojoima',
    'jong',
    'jorgucat',
    'jorhun',
    'joru',
    'juba',
    'juban',
    'jui',
    'junction',
    'junelake',
    'kabala',
    'kabash',
    'kabul',
    'kacinar',
    'kadaladi',
    'kadamalaikundu',
    'kadambur',
    'kadayam',
    'kadayanallur',
    'kadegaon',
    'kaduthuruthy',
    'kafesimiria',
    'kaffrine',
    'kaffubullom',
    'kagal',
    'kagbere',
    'kagboro',
    'kailahun',
    'kailasapatti',
    'kaiyamba',
    'kakinada',
    'kakua',
    'kalaburagi',
    'kalaedodes',
    'kalaiyarkoil',
    'kalaje',
    'kalakkad',
    'kalanivasal',
    'kalimankundu',
    'kalis',
    'kallal',
    'kallapuram',
    'kallidaikurichi',
    'kallimandayam',
    'kallipatti',
    'kallmet',
    'kallupatti',
    'kalpetta',
    'kalyan',
    'kamabai',
    'kamajei',
    'kamakwie',
    'kamalo',
    'kamara',
    'kamarajapuram',
    'kamas',
    'kamasondo',
    'kamatchipuram',
    'kamayagoundanpatti',
    'kambaia',
    'kambam',
    'kambia',
    'kampala',
    'kamsar',
    'kamuthi',
    'kamza',
    'kamze',
    'kanab',
    'kanadukathan',
    'kanakkanpatti',
    'kanalkadu',
    'kanarraville',
    'kandamanur',
    'kandanur',
    'kandaramanickam',
    'kanduleppiama',
    'kanel',
    'kangama',
    'kanjirankudi',
    'kanjirappally',
    'kankan',
    'kannangudi',
    'kanniservaipatti',
    'kannur',
    'kano',
    'kanosh',
    'kanpur',
    'kansascity',
    'kanthalloor',
    'kanyakumari',
    'kaohsiung',
    'kaolack',
    'karachi',
    'karad',
    'karaikudi',
    'karavasta',
    'karbinci',
    'kardhiq',
    'kariapatti',
    'karine',
    'karisalkulam',
    'kariyampatti',
    'karlovac',
    'karpos',
    'karunagappally',
    'karungal',
    'karungalakudi',
    'karungulam',
    'kasaragod',
    'kashar',
    'kasiri',
    'kassirie',
    'kastrat',
    'kastriot',
    'kasunko',
    'kathmandu',
    'kattappana',
    'kavadarci',
    'kavaje',
    'kavatheekand',
    'kavthemahankal',
    'kavunji',
    'kaya',
    'kayalpattinam',
    'kayamkulam',
    'kayathar',
    'kayes',
    'kayima',
    'kaysville',
    'kearns',
    'kebemer',
    'kedougou',
    'keelakarai',
    'keelapoongudi',
    'keelasevalpatti',
    'keelavaippar',
    'keeler',
    'keeranur',
    'kelcyre',
    'kelton',
    'kenema',
    'kenitra',
    'kent',
    'kernville',
    'kerouane',
    'khanapur',
    'khartoum',
    'khenchela',
    'kholifa',
    'khombole',
    'khouribga',
    'kicevo',
    'kidal',
    'kidangoor',
    'kidira',
    'kigali',
    'kikinda',
    'kilakarai',
    'kilavarai',
    'kindia',
    'kingcity',
    'kingsburg',
    'kingston',
    'kingtom',
    'kinshasa',
    'kintinian',
    'kiselavoda',
    'kissibendu',
    'kissidougou',
    'kissikama',
    'kissiteng',
    'kissitongi',
    'kissy',
    'kisumu',
    'kita',
    'kitwe',
    'klos',
    'knolls',
    'knoxville',
    'kocani',
    'kochani',
    'kochi',
    'kodaikanal',
    'kodangipatti',
    'kodovjat',
    'koduvilarpatti',
    'koidu',
    'koinadugu',
    'koindu',
    'kolaboui',
    'kolda',
    'kolhapur',
    'kolkata',
    'kollam',
    'kolsh',
    'koman',
    'kombai',
    'konce',
    'kondamanaickenpatti',
    'kondembaia',
    'kongoussi',
    'konispol',
    'konni',
    'koodalur',
    'kookal',
    'koosharem',
    'koplik',
    'koppal',
    'korce',
    'koregaon',
    'kori',
    'koribondo',
    'koro',
    'kosice',
    'kossoh',
    'kotor',
    'kottagudi',
    'kottaiyur',
    'kottampatti',
    'kottarakkara',
    'kottaram',
    'kottayam',
    'kottur',
    'koubia',
    'koudougou',
    'koumpentoum',
    'koundara',
    'koungheul',
    'koupela',
    'kouroussa',
    'koussanar',
    'koutiala',
    'kovashice',
    'kovilpatti',
    'kowa',
    'koya',
    'kozhencherry',
    'kozhikode',
    'kpaka',
    'kpandakemoh',
    'kpangakabonde',
    'kpeje',
    'kpetema',
    'kpetewoma',
    'kragujevac',
    'krahes',
    'krajn',
    'krakow',
    'kraljevo',
    'krane',
    'kratovo',
    'krivapalanka',
    'krivogastani',
    'krrabe',
    'krubola',
    'kruje',
    'kruma',
    'krume',
    'krusevo',
    'ksamil',
    'ksarelkebir',
    'ksarkaddour',
    'kthelle',
    'kualalumpur',
    'kuchanur',
    'kuching',
    'kucove',
    'kudhes',
    'kukes',
    'kukkal',
    'kukuna',
    'kukur',
    'kulasekarapattinam',
    'kulasekharam',
    'kulasekharapatnam',
    'kulathur',
    'kullappagoundanpatti',
    'kumala',
    'kumanovo',
    'kumasi',
    'kumbakarai',
    'kumily',
    'kundal',
    'kundara',
    'kundrakudi',
    'kunike',
    'kunming',
    'kunnur',
    'kuppampatti',
    'kupwad',
    'kurangani',
    'kuravilangad',
    'kurbnesh',
    'kurru',
    'kurubonla',
    'kurumbur',
    'kurundwad',
    'kushove',
    'kuwaitcity',
    'kuzhithurai',
    'kychom',
    'kyoto',
    'laayoune',
    'labe',
    'labinot',
    'labove',
    'lac',
    'ladera',
    'lafayette',
    'laghouat',
    'lagos',
    'lahonda',
    'lahore',
    'lakeisabella',
    'lakeshore',
    'laketown',
    'lakka',
    'lakshmipuram',
    'lamoille',
    'lamont',
    'lancaster',
    'langrama',
    'lapaz',
    'larache',
    'largo',
    'laselvabeach',
    'lasvegas',
    'latur',
    'laughlin',
    'laverkin',
    'layton',
    'lazarat',
    'leamington',
    'leeds',
    'leevining',
    'lehi',
    'lei',
    'leicester',
    'leipzig',
    'lekbibaj',
    'lelouma',
    'lemoore',
    'lenie',
    'lepushe',
    'leskovac',
    'leskovik',
    'levan',
    'levuma',
    'lewiston',
    'lexington',
    'lezhe',
    'libeisaygahun',
    'liberec',
    'liberty',
    'libohove',
    'librazhd',
    'libreville',
    'lilongwe',
    'lima',
    'lincoln',
    'lindon',
    'lindsay',
    'linguere',
    'linze',
    'lipkovo',
    'lis',
    'lisbon',
    'littlecottonwood',
    'littlerock',
    'livadh',
    'livadhja',
    'liverpool',
    'livezi',
    'ljubljana',
    'llogara',
    'loa',
    'lofgreen',
    'logan',
    'logandale',
    'lokomasama',
    'lola',
    'lomamar',
    'lome',
    'lompico',
    'lompoc',
    'london',
    'lonepine',
    'losaltos',
    'losaltoshills',
    'losangeles',
    'losgatos',
    'lostcreek',
    'losthills',
    'louga',
    'louisville',
    'lovelock',
    'lowerbambara',
    'loznica',
    'lozovo',
    'luanda',
    'luawa',
    'lubumbashi',
    'lucin',
    'lucknow',
    'ludhiana',
    'ludus',
    'lugbu',
    'lugoj',
    'lukove',
    'lumley',
    'lund',
    'lungi',
    'luning',
    'lunsar',
    'lupeni',
    'lure',
    'lusaka',
    'lushnje',
    'luxor',
    'luzni',
    'lyman',
    'lynndyl',
    'lyon',
    'mabang',
    'mabole',
    'mabonto',
    'macenta',
    'macina',
    'macukull',
    'madagupatti',
    'madikeri',
    'madrid',
    'madurai',
    'mafindor',
    'maforki',
    'magbema',
    'magburaka',
    'magna',
    'mahabaleshwar',
    'makali',
    'makassar',
    'makedonskakamenica',
    'makedonskibrod',
    'makeni',
    'makpele',
    'makump',
    'malaga',
    'malappuram',
    'malegohun',
    'malema',
    'malemhodar',
    'malen',
    'mali',
    'maliq',
    'malkapur',
    'mallankinaru',
    'mallappally',
    'malmo',
    'malzi',
    'mambolo',
    'mamez',
    'maminas',
    'mammothlakes',
    'mamou',
    'mamurras',
    'manama',
    'manamadurai',
    'mananthavady',
    'manarcad',
    'manati',
    'manaus',
    'manchester',
    'mandalay',
    'mandapam',
    'mandiana',
    'mandu',
    'mandya',
    'mangalia',
    'mangaluru',
    'manhattan',
    'maniakaranpatti',
    'manila',
    'maniyachi',
    'manjeri',
    'mannavanur',
    'mano',
    'manosakrim',
    'mansaba',
    'mansoa',
    'mansoura',
    'mantua',
    'manur',
    'manze',
    'mapaki',
    'mapleton',
    'maputo',
    'maqellare',
    'maradi',
    'marampa',
    'marayoor',
    'margegaj',
    'maribor',
    'maricopa',
    'marikaj',
    'marina',
    'markala',
    'markayankottai',
    'marrakech',
    'marriott',
    'marriottslaterville',
    'marseille',
    'martanesh',
    'marthandam',
    'martin',
    'marysvale',
    'mascara',
    'mashan',
    'masiaka',
    'masimera',
    'masingbi',
    'massam',
    'masungbala',
    'matam',
    'matotoka',
    'mattru',
    'mattrujong',
    'mavelikara',
    'mavelikkara',
    'mavrovo',
    'mayiladumparai',
    'mbacke',
    'mbour',
    'mbrostar',
    'mcdermitt',
    'mcfarland',
    'mcgill',
    'mckittrick',
    'meadow',
    'medan',
    'medea',
    'medellin',
    'medgidia',
    'medias',
    'medinayorofoulah',
    'meerut',
    'megamalai',
    'meknes',
    'melachokkanathapuram',
    'melakidaram',
    'melan',
    'melapalayam',
    'melapatti',
    'melavaippar',
    'melbourne',
    'melgushe',
    'melika',
    'melmangalam',
    'melur',
    'memaliaj',
    'memphis',
    'menaka',
    'mendon',
    'mendoza',
    'menlopark',
    'merida',
    'mesopotam',
    'mesquite',
    'metlili',
    'metoq',
    'mexicocity',
    'mhaswad',
    'miami',
    'midas',
    'midvale',
    'midway',
    'miercureaciuc',
    'mihaesti',
    'mila',
    'milan',
    'milford',
    'millbrae',
    'millcreek',
    'millville',
    'milot',
    'milpitas',
    'milton',
    'milwaukee',
    'mina',
    'minden',
    'minersville',
    'minneapolis',
    'minya',
    'miraj',
    'moapa',
    'mobai',
    'mobile',
    'modena',
    'modesto',
    'mogadishu',
    'mogila',
    'mohammedia',
    'moinesti',
    'mojave',
    'mokelle',
    'mokonde',
    'mollas',
    'mombasa',
    'mona',
    'mongere',
    'mongo',
    'mongobendugu',
    'montara',
    'montello',
    'monterrey',
    'montesereno',
    'montevideo',
    'montgomery',
    'montreal',
    'moorpark',
    'mopti',
    'moradabad',
    'morenovalley',
    'morgan',
    'morganhill',
    'moribatown',
    'morrobay',
    'mossbeach',
    'mosslanding',
    'mostaganem',
    'mostar',
    'motema',
    'motoqua',
    'motru',
    'mottanuthu',
    'moundhouse',
    'mountaincity',
    'mountaingreen',
    'mountainview',
    'mountcarmel',
    'mountcharleston',
    'mounthermon',
    'moyamba',
    'msila',
    'mudukulathur',
    'muhurr',
    'mukkani',
    'mullet',
    'mumbai',
    'mundakayam',
    'munich',
    'munnar',
    'murcia',
    'murray',
    'murraytown',
    'mursi',
    'musaia',
    'muscat',
    'mutare',
    'muthulingapuram',
    'muthuthevanpatti',
    'muzaffarpur',
    'mwanza',
    'myladumparai',
    'mysuru',
    'naama',
    'nachandupatti',
    'nador',
    'nagaj',
    'nagercoil',
    'nagoya',
    'nagpur',
    'nainarkoil',
    'nairobi',
    'nakuru',
    'nambuthalai',
    'nanchang',
    'nanded',
    'nandre',
    'nanguneri',
    'nanjing',
    'nantes',
    'naples',
    'narikkalpatti',
    'narikudi',
    'narippaiyur',
    'nashik',
    'nashville',
    'natham',
    'nattarasankottai',
    'nazareth',
    'ndioum',
    'ndola',
    'ndroq',
    'nedumangad',
    'nedumkandam',
    'negotin',
    'negotino',
    'neikarapatti',
    'nellore',
    'nelson',
    'nenshat',
    'nephi',
    'nerkuppai',
    'newark',
    'newcastle',
    'newharmony',
    'newton',
    'newyork',
    'ngelehun',
    'nhacra',
    'niamey',
    'niawa',
    'nibley',
    'nice',
    'nieni',
    'nikc',
    'niksic',
    'nilakottai',
    'nilambur',
    'nimikoro',
    'nimiyama',
    'niono',
    'nioro',
    'niorodurip',
    'nipani',
    'nipomo',
    'nis',
    'nitra',
    'nivice',
    'nixon',
    'njala',
    'njaluahun',
    'nomo',
    'nongobabullom',
    'nongowa',
    'norassoba',
    'northlogan',
    'northogden',
    'northsaltlake',
    'norwalk',
    'norwich',
    'notom',
    'nottingham',
    'nouakchott',
    'noumerate',
    'novaci',
    'novato',
    'novipazar',
    'novisad',
    'novosej',
    'novosele',
    'novoselo',
    'nyandehun',
    'nzerekore',
    'oakcity',
    'oakley',
    'oasis',
    'oblika',
    'oceanside',
    'ochira',
    'ocnelemari',
    'odaipatti',
    'oddanchatram',
    'odense',
    'ogden',
    'ohanet',
    'ohrid',
    'oildale',
    'ojai',
    'okkur',
    'oklahomacity',
    'olancha',
    'olanu',
    'olomouc',
    'omaha',
    'onesti',
    'ophir',
    'oradea',
    'oran',
    'orange',
    'orangecove',
    'orastie',
    'oravita',
    'orderville',
    'orem',
    'orgjost',
    'orikum',
    'orlando',
    'orosh',
    'orovada',
    'orsova',
    'osaka',
    'osijek',
    'osino',
    'oslo',
    'osmanabad',
    'ostrava',
    'ostren',
    'othakadai',
    'ottapidaram',
    'ottawa',
    'ouagadougou',
    'ouahigouya',
    'ouargla',
    'ouarzazate',
    'ouednechou',
    'oujda',
    'ouledsaid',
    'oulu',
    'ourossogui',
    'overton',
    'owyhee',
    'oxford',
    'oxnard',
    'pachalur',
    'pacifica',
    'padua',
    'paganeri',
    'pahrump',
    'painavu',
    'pajove',
    'pakisht',
    'pala',
    'palakkad',
    'palakombai',
    'palani',
    'palanichettipatti',
    'palase',
    'palayamkottai',
    'palembang',
    'palermo',
    'palghar',
    'pallangi',
    'pallathur',
    'palliyadi',
    'palmdale',
    'palmyra',
    'paloalto',
    'palus',
    'pamban',
    'pampady',
    'panaca',
    'panagudi',
    'panaikulam',
    'panaja',
    'panamacity',
    'panangudi',
    'pancevo',
    'panchgani',
    'pandalam',
    'pandalejmon',
    'pandharpur',
    'pandrimalai',
    'pangakrim',
    'panguitch',
    'panguma',
    'panhala',
    'panjampatti',
    'panlap',
    'pannaikadu',
    'pannaipuram',
    'panvel',
    'paper',
    'paracin',
    'paradisevalley',
    'paragonah',
    'paramakudi',
    'paravai',
    'parbhani',
    'pardubice',
    'paris',
    'parkcity',
    'parkvalley',
    'parleyscanyon',
    'parlier',
    'parowan',
    'partoun',
    'pasadena',
    'pascani',
    'paskuqan',
    'pasorobles',
    'passy',
    'pathanamthitta',
    'patna',
    'patok',
    'patos',
    'pattinamarudur',
    'pattiveeranpatti',
    'pausesti',
    'pavoorchatram',
    'payson',
    'peerumade',
    'pehcevo',
    'pejebongre',
    'pejewest',
    'pendembu',
    'penguia',
    'penrose',
    'peoa',
    'pepel',
    'peqin',
    'peraiyur',
    'perinthalmanna',
    'periyakulam',
    'periyapatti',
    'periyapattinam',
    'periyathalai',
    'permet',
    'perparim',
    'perry',
    'perth',
    'perumalmalai',
    'perumparai',
    'perungulam',
    'peruvayal',
    'pescadero',
    'peshkopi',
    'petaluma',
    'petersboro',
    'peterson',
    'pethuparai',
    'petrele',
    'petrila',
    'petrosani',
    'petrovec',
    'peze',
    'phaltan',
    'phoenix',
    'phuket',
    'piatra',
    'picar',
    'pietrari',
    'pillayarpatti',
    'pilur',
    'pinevalley',
    'pintura',
    'pioche',
    'piqeras',
    'pirada',
    'pirot',
    'pishaj',
    'pismobeach',
    'pistull',
    'pita',
    'pitche',
    'pitesti',
    'pittsburgh',
    'pixley',
    'plaincity',
    'plano',
    'plasnica',
    'pleasantgrove',
    'pleasantview',
    'pljevlja',
    'ploiesti',
    'plovdiv',
    'plymouth',
    'plzen',
    'po',
    'podgorica',
    'podor',
    'pogradec',
    'polican',
    'polis',
    'pomona',
    'ponkunnam',
    'poolankurichi',
    'poolathur',
    'poomalaikundu',
    'poombarai',
    'poondi',
    'poredaka',
    'porocan',
    'portage',
    'portee',
    'porterville',
    'portharcourt',
    'porthueneme',
    'portland',
    'portloko',
    'porto',
    'portoalegre',
    'portolavalley',
    'portopalermo',
    'portsaid',
    'potoru',
    'pottagavayal',
    'pottipuram',
    'pozarevac',
    'poznan',
    'prabis',
    'pragasapuram',
    'prague',
    'prayagraj',
    'presov',
    'pretoria',
    'preze',
    'prijedor',
    'prilep',
    'primm',
    'pristina',
    'probistip',
    'promontory',
    'providence',
    'provo',
    'prrenjas',
    'prunedale',
    'pudur',
    'puduvayal',
    'puebla',
    'pui',
    'pujehun',
    'puke',
    'pula',
    'puliyangudi',
    'punalur',
    'pune',
    'puthumadam',
    'qatrom',
    'qena',
    'qeparo',
    'qerret',
    'qingdao',
    'quebo',
    'quinhamel',
    'quito',
    'qukes',
    'rabat',
    'rachel',
    'radhapuram',
    'radhime',
    'radomire',
    'radovis',
    'radovish',
    'raftriver',
    'raichur',
    'raipur',
    'rajadhani',
    'rajakkad',
    'rajakkamangalam',
    'rajapalayam',
    'rajasingamangalam',
    'rajkot',
    'raleigh',
    'ramanagara',
    'ramanathapuram',
    'ramapuram',
    'rameswaram',
    'ramnicuvalcea',
    'ranchi',
    'ranchocanada',
    'randolph',
    'ranebennuru',
    'ranerou',
    'rankovce',
    'ranni',
    'ratnagiri',
    'rayappanpatti',
    'razem',
    'reading',
    'recife',
    'reddiarchatram',
    'redwoodcity',
    'reedley',
    'regent',
    'reggane',
    'reghin',
    'regunathapuram',
    'relizane',
    'remas',
    'reno',
    'resen',
    'resita',
    'reykjavik',
    'ribbi',
    'richardtoll',
    'richmond',
    'richville',
    'ridgecrest',
    'riga',
    'rijeka',
    'rinas',
    'riodejaneiro',
    'riodelmar',
    'riverdale',
    'riverheights',
    'riverside',
    'riverton',
    'riyadh',
    'rockport',
    'rockville',
    'rogbere',
    'rokel',
    'rokonta',
    'rokupa',
    'rokupr',
    'roman',
    'rome',
    'rosamond',
    'rosario',
    'rosette',
    'roseville',
    'roskovec',
    'rosoman',
    'rotifunk',
    'roundmountain',
    'rovinari',
    'rowalla',
    'roy',
    'royanka',
    'royappanpatti',
    'rozaje',
    'rrapshe',
    'rrapun',
    'rrashbull',
    'rreshen',
    'rrile',
    'rrogozhine',
    'rsmangalam',
    'rubik',
    'rubyvalley',
    'rufisque',
    'rushvalley',
    'ruth',
    'ryepatch',
    'saama',
    'sabac',
    'sacramento',
    'safi',
    'safim',
    'saharanpur',
    'sahn',
    'saida',
    'saintlouis',
    'sakkottai',
    'sakkudi',
    'sakleshpur',
    'salaigramam',
    'salem',
    'sali',
    'salinas',
    'saltlakecity',
    'salvador',
    'salzburg',
    'samathuvapuram',
    'samayanallur',
    'sambaia',
    'samdoli',
    'samu',
    'sanantonio',
    'sanardo',
    'sanarpatty',
    'sanbruno',
    'sancarlos',
    'sanda',
    'sandiego',
    'sandor',
    'sandy',
    'sandyvalley',
    'sanfrancisco',
    'sangaredi',
    'sanger',
    'sangli',
    'sanjose',
    'sankarankovil',
    'sankaranpatti',
    'sankarapuram',
    'sanleandro',
    'sanluisobispo',
    'sanmateo',
    'sanmiguel',
    'sanrafael',
    'sansalvador',
    'santabarbara',
    'santaclara',
    'santaclarita',
    'santacruz',
    'santamaria',
    'santapaula',
    'santaquin',
    'santarosa',
    'santaynez',
    'santhanpara',
    'santiago',
    'santodomingo',
    'saodomingos',
    'saopaulo',
    'sapporo',
    'saraj',
    'sarajevo',
    'sarande',
    'saratoga',
    'saratogasprings',
    'saraya',
    'sarmizegetusa',
    'sasthamcotta',
    'satara',
    'sathankulam',
    'satharasankottai',
    'sattur',
    'satumare',
    'sawyerpuram',
    'sayalkudi',
    'schurz',
    'scipio',
    'scornicesti',
    'scottsvalley',
    'searchlight',
    'seaside',
    'seattle',
    'sebes',
    'sebseb',
    'sedapatti',
    'sedhiou',
    'seelayampatti',
    'seepalakottai',
    'sefadu',
    'segarcea',
    'segbwema',
    'segou',
    'selce',
    'selenga',
    'selenice',
    'selishte',
    'sellalimba',
    'selma',
    'seman',
    'semarang',
    'sembanoor',
    'sembatti',
    'sembehun',
    'sempatti',
    'sendai',
    'senehun',
    'sengbe',
    'seoul',
    'serabu',
    'seredou',
    'serekolia',
    'serekunda',
    'setif',
    'settat',
    'sevaster',
    'seville',
    'sevugampatti',
    'sewafe',
    'seydunganallur',
    'sfantugheorghe',
    'shafter',
    'shanarpatti',
    'shanghai',
    'sharjah',
    'sheffield',
    'shenge',
    'shengjergj',
    'shengjin',
    'shenkoll',
    'shenkottai',
    'shenyang',
    'shenzhen',
    'sheze',
    'shijak',
    'shijiazhuang',
    'shirala',
    'shirgjan',
    'shiroke',
    'shirol',
    'shishtavec',
    'shivamogga',
    'shivwits',
    'shkinak',
    'shkoder',
    'shkopet',
    'shkrel',
    'sholavandan',
    'shoshaj',
    'shreveport',
    'shtiqen',
    'shupenze',
    'shushice',
    'sibenik',
    'sibiu',
    'siemreap',
    'sighet',
    'sighisoara',
    'siguiri',
    'sikasso',
    'sikkal',
    'silamalai',
    'silet',
    'siliguri',
    'sillamarathupatti',
    'silvarpatti',
    'silvercity',
    'silverfork',
    'silverpeak',
    'silversprings',
    'simbaru',
    'simeria',
    'simivalley',
    'singampunari',
    'singapore',
    'sinko',
    'sinkunia',
    'sirumalai',
    'sithayankottai',
    'sivaganga',
    'sivakasi',
    'sivalingapuram',
    'skenderbegas',
    'skikda',
    'skopje',
    'skrapar',
    'skuraj',
    'skyline',
    'slatina',
    'slatioara',
    'sllatine',
    'sllove',
    'slobozia',
    'smallbo',
    'smederevo',
    'smith',
    'smithfield',
    'snosem',
    'snowbird',
    'snowcanyon',
    'snowville',
    'soa',
    'sofia',
    'sogbini',
    'sohag',
    'sojnik',
    'sokone',
    'solandur',
    'solapur',
    'soledad',
    'solima',
    'solitude',
    'solvang',
    'sombor',
    'sonaco',
    'songo',
    'sonyal',
    'sopiste',
    'soquel',
    'soukahras',
    'southampton',
    'southjordan',
    'southogden',
    'southsaltlake',
    'southsanfrancisco',
    'southweber',
    'spanishfork',
    'spathar',
    'spille',
    'split',
    'spokane',
    'springcreek',
    'springdale',
    'springlake',
    'springville',
    'spudur',
    'srinagar',
    'srivaikuntam',
    'srivilliputhur',
    'stagecoach',
    'stajke',
    'staronagoricane',
    'stateline',
    'stavanger',
    'stip',
    'stlouis',
    'stockholm',
    'stockton',
    'stoddard',
    'strasbourg',
    'stravaj',
    'strehaia',
    'struga',
    'strumica',
    'studenicani',
    'stuttgart',
    'subotica',
    'suc',
    'suceava',
    'suchindram',
    'suez',
    'sugarville',
    'sukth',
    'sulima',
    'sult',
    'sultanbathery',
    'sumbuya',
    'summit',
    'sunnyvale',
    'sunset',
    'surabaya',
    'surandai',
    'surat',
    'surroj',
    'surulipatti',
    'sussex',
    'sutcliffe',
    'sutherland',
    'sutoorizari',
    'suzhou',
    'svetnikole',
    'swansea',
    'sydney',
    'syracuse',
    'szeged',
    'taft',
    'taggart',
    'tahoua',
    'taiama',
    'taipei',
    'taiyuan',
    'tale',
    'talebbarakat',
    'tamanrasset',
    'tamare',
    'tambacounda',
    'tamentit',
    'tampere',
    'tane',
    'tanene',
    'tanezrouft',
    'tangier',
    'tankoro',
    'tanta',
    'targoviste',
    'targujiu',
    'targumures',
    'tarnaveni',
    'tasgaon',
    'tashkent',
    'tawuya',
    'taylor',
    'taylorsville',
    'taza',
    'tazrouk',
    'tbilisi',
    'tearce',
    'teasdale',
    'tebessa',
    'tecuci',
    'tehachapi',
    'tehran',
    'telaviv',
    'telimele',
    'templeton',
    'tengbehtown',
    'tenkasi',
    'tenkodogo',
    'tepelene',
    'terra',
    'terrabella',
    'terthore',
    'tervol',
    'tetouan',
    'tetovo',
    'thadicombu',
    'thadiyankudisai',
    'thalayolaparambu',
    'thandikudi',
    'thane',
    'thangachimadam',
    'thangammalpuram',
    'thanneerpandal',
    'thappukundu',
    'tharuvaikulam',
    'thatcher',
    'theni',
    'theppampatti',
    'thessaloniki',
    'theth',
    'thevaram',
    'thies',
    'thilogne',
    'thinaikulam',
    'thirukoshtiyur',
    'thirumalapuram',
    'thirumangalam',
    'thiruparankundram',
    'thirupathur',
    'thiruppullani',
    'thiruppuvanam',
    'thiruvadanai',
    'thiruvalla',
    'thiruvananthapuram',
    'thiruvattar',
    'thiruvegampathu',
    'thisayanvilai',
    'thodupuzha',
    'thondi',
    'thoothukudi',
    'thoppampatti',
    'thousandoaks',
    'thovalai',
    'thrissur',
    'thuckalay',
    'thumane',
    'tianjin',
    'tiaret',
    'ticaboo',
    'ticleni',
    'tiguentourine',
    'tihun',
    'tijuana',
    'tikonko',
    'timbimadina',
    'timbo',
    'timbuktu',
    'timiaouine',
    'timimoun',
    'timisoara',
    'tindouf',
    'tinkatupa',
    'tinzaouatine',
    'tipaza',
    'tirana',
    'tiruchendur',
    'tiruchirappalli',
    'tiruchuli',
    'tirunelveli',
    'tirur',
    'tissemsilt',
    'tit',
    'tite',
    'tivaouane',
    'tiziouzou',
    'tlemcen',
    'toamasina',
    'tokeh',
    'tokyo',
    'toli',
    'tombo',
    'tombodu',
    'tomin',
    'tongo',
    'tonkolimba',
    'tonopah',
    'tooele',
    'topazlake',
    'toplita',
    'topojan',
    'toquerville',
    'tormabum',
    'toronto',
    'torovice',
    'torrance',
    'torrey',
    'toshkez',
    'touba',
    'touggourt',
    'tougue',
    'toulouse',
    'tragjas',
    'trebinje',
    'tregan',
    'tremonton',
    'trenton',
    'tresh',
    'trieste',
    'tripoli',
    'trnava',
    'tromso',
    'trondheim',
    'tropic',
    'tropoje',
    'troutcreek',
    'trujillo',
    'trush',
    'tsabit',
    'tsubbulapuram',
    'tucson',
    'tulare',
    'tulcea',
    'tulsa',
    'tumakuru',
    'tunis',
    'tunje',
    'tunkia',
    'turaj',
    'turceni',
    'turda',
    'turin',
    'tuscarora',
    'tuzla',
    'uchippuli',
    'udangudi',
    'udumbanchola',
    'udupi',
    'uintah',
    'ujjain',
    'ujmisht',
    'ulez',
    'ulhasnagar',
    'ulze',
    'umadi',
    'ungrej',
    'unioncity',
    'unjampatti',
    'upperbambara',
    'uppsala',
    'uppukottai',
    'uravajgurore',
    'uricani',
    'usilampatti',
    'uthamapalayam',
    'uthamapuram',
    'uthangudi',
    'uthirakosamangai',
    'uzhavoor',
    'uzice',
    'vacaville',
    'vadamadurai',
    'vadapudupatti',
    'vadipatti',
    'vadodara',
    'vadugapatti',
    'vaduj',
    'vaideeni',
    'vaigai',
    'vaigaidam',
    'vaikom',
    'vaippar',
    'vairavanpatti',
    'vajze',
    'valandovo',
    'valbone',
    'valencia',
    'valinokkam',
    'valjevo',
    'vallalnathi',
    'vallejo',
    'valletta',
    'valliyur',
    'valmy',
    'valunia',
    'vancouver',
    'vandiperiyar',
    'vandiyur',
    'vanjumare',
    'varanasi',
    'varazdin',
    'varela',
    'varkala',
    'varna',
    'varusanadu',
    'vasai',
    'vasilevo',
    'vaslui',
    'vasudevanallur',
    'vathalagundu',
    'vauidejes',
    'vayalogam',
    'vedalai',
    'vedasandur',
    'veerapandi',
    'velayuthapuram',
    'velcan',
    'veles',
    'velingara',
    'velipoje',
    'vellagavi',
    'vellaimalaipatti',
    'vembakottai',
    'vembar',
    'venkatachalapuram',
    'ventura',
    'veppampatti',
    'verdi',
    'vermosh',
    'vernon',
    'verona',
    'vevcani',
    'veyo',
    'victoriafalls',
    'victorville',
    'vidhas',
    'vienna',
    'vientiane',
    'vigo',
    'vijayapura',
    'vijayawada',
    'vikramasingapuram',
    'vilangudi',
    'vilathikulam',
    'vilnius',
    'vilpatti',
    'vinerea',
    'vinica',
    'virgin',
    'virginiacity',
    'virudhunagar',
    'visakhapatnam',
    'visalia',
    'vita',
    'vithkuq',
    'vlahna',
    'vllahine',
    'vlore',
    'voineasa',
    'vore',
    'voskopoje',
    'vranisht',
    'vranje',
    'vrapciste',
    'vrine',
    'vrsac',
    'vukel',
    'vulcan',
    'vuno',
    'wadsworth',
    'wai',
    'wallsburg',
    'walnutcreek',
    'walwa',
    'wandor',
    'wanship',
    'warangal',
    'wardha',
    'warmsprings',
    'warren',
    'warsaw',
    'wasco',
    'washakie',
    'washim',
    'washington',
    'washingtonterrace',
    'waterloo',
    'watrap',
    'watsonville',
    'weedpatch',
    'wellington',
    'wells',
    'wellsville',
    'wendover',
    'westbountiful',
    'westhaven',
    'westjordan',
    'westpoint',
    'westvalleycity',
    'westwendover',
    'whittier',
    'wichita',
    'wilberforce',
    'willard',
    'willowglen',
    'winchesterhills',
    'windhoek',
    'winnemucca',
    'winnipeg',
    'wonde',
    'woodlake',
    'woodland',
    'woodlandhills',
    'woodruff',
    'woodscross',
    'woodside',
    'wroclaw',
    'wuhan',
    'xarre',
    'xhafzotaj',
    'xiamen',
    'xian',
    'xiber',
    'xitole',
    'yadgir',
    'yangon',
    'yaounde',
    'yargoi',
    'yavatmal',
    'yawei',
    'yele',
    'yelimane',
    'yengema',
    'yerevan',
    'yerington',
    'yiffin',
    'yifin',
    'yogomaia',
    'yogyakarta',
    'yomou',
    'yonibana',
    'yonni',
    'york',
    'yost',
    'youngward',
    'zadar',
    'zagazig',
    'zagreb',
    'zajas',
    'zajecar',
    'zalau',
    'zalldardhe',
    'zallrec',
    'zaouietkounta',
    'zapod',
    'zaragoza',
    'zatreni',
    'zayante',
    'zdrajsh',
    'zejmen',
    'zelenikovo',
    'zelfana',
    'zelino',
    'zenica',
    'zephyrcove',
    'zerqan',
    'zhengzhou',
    'zhupan',
    'ziguinchor',
    'zilina',
    'zimmi',
    'zinder',
    'ziniare',
    'zogaj',
    'zrenjanin',
    'zrnovci',
    'zurich',
    'zvernec',
    'zvolen',
  ]);
  assert.deepEqual(WINDY_REGIONS.london, { lat: 51.5074, lon: -0.1278, radius: 50 });
  // Reading is back at 50 km (2026-12-06): the 10 km radius made the
  // region empty (0 cameras — the nearest Windy camera is 15.1 km out
  // at White Waltham) and the order is comprehensive, not narrower.
  // At 50 km the circle covers Reading and its real neighbours; every
  // row is labelled with its city.
  assert.deepEqual(WINDY_REGIONS.reading, { lat: 51.4543, lon: -0.9781, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.newyork, { lat: 40.7128, lon: -74.006, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tokyo, { lat: 35.6762, lon: 139.6503, radius: 50 });
  // UK expansion 2026-12-11: spot-pin two of the 16 new centres
  // (the loop below pins every region's radius/finite coords).
  assert.deepEqual(WINDY_REGIONS.edinburgh, { lat: 55.9533, lon: -3.1883, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.belfast, { lat: 54.5973, lon: -5.9301, radius: 50 });
  // UK completion 2026-12-11: spot-pin two of the 9 new centres.
  assert.deepEqual(WINDY_REGIONS.inverness, { lat: 57.4778, lon: -4.2247, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.derry, { lat: 54.9966, lon: -7.3086, radius: 50 });
  // Worldwide expansion 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.madrid, { lat: 40.4168, lon: -3.7038, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.saopaulo, { lat: -23.5505, lon: -46.6333, radius: 50 });
  // Worldwide batch 3 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.lisbon, { lat: 38.7223, lon: -9.1393, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.riyadh, { lat: 24.7136, lon: 46.6753, radius: 50 });
  // Worldwide batch 4 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.brussels, { lat: 50.8503, lon: 4.3517, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.casablanca, { lat: 33.5731, lon: -7.5898, radius: 50 });
  // Worldwide batch 5 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.barcelona, { lat: 41.3874, lon: 2.1686, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.luanda, { lat: -8.8383, lon: 13.2344, radius: 50 });
  // Worldwide batch 6 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.budapest, { lat: 47.4979, lon: 19.0402, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.beirut, { lat: 33.8938, lon: 35.5016, radius: 50 });
  // Worldwide batch 7 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.zagreb, { lat: 45.815, lon: 15.9819, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.maputo, { lat: -25.9692, lon: 32.5732, radius: 50 });
  // Worldwide batch 8 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.vilnius, { lat: 54.6872, lon: 25.2797, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.harare, { lat: -17.8252, lon: 31.0335, radius: 50 });
  // Worldwide batch 9 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.sarajevo, { lat: 43.8563, lon: 18.4131, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.windhoek, { lat: -22.5609, lon: 17.0658, radius: 50 });
  // Worldwide batch 10 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.podgorica, { lat: 42.4304, lon: 19.2594, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.telaviv, { lat: 32.0853, lon: 34.7818, radius: 50 });
  // Worldwide batch 11 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.seville, { lat: 37.3891, lon: -5.9845, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.basra, { lat: 30.5085, lon: 47.7804, radius: 50 });
  // Worldwide batch 12 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bologna, { lat: 44.4949, lon: 11.3426, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.antananarivo, { lat: -18.8792, lon: 47.5079, radius: 50 });
  // Worldwide batch 13 2026-12-11: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.florence, { lat: 43.7696, lon: 11.2558, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.rabat, { lat: 34.0209, lon: -6.8416, radius: 50 });
  // Worldwide batch 14 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bordeaux, { lat: 44.8378, lon: -0.5792, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kisumu, { lat: -0.0917, lon: 34.768, radius: 50 });
  // Worldwide batch 15 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.toulouse, { lat: 43.6047, lon: 1.4442, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.djibouti, { lat: 11.5721, lon: 43.1456, radius: 50 });
  // Worldwide batch 16 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bergen, { lat: 60.393, lon: 5.3232, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kumasi, { lat: 6.6885, lon: -1.6244, radius: 50 });
  // Worldwide batch 17 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.salzburg, { lat: 47.8095, lon: 13.055, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kabul, { lat: 34.5553, lon: 69.2075, radius: 50 });
  // Worldwide batch 18 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.malaga, { lat: 36.7213, lon: -4.4214, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.niamey, { lat: 13.5126, lon: 2.1128, radius: 50 });
  // Worldwide batch 19 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.granada, { lat: 37.1773, lon: -3.5986, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nouakchott, { lat: 18.0858, lon: -15.9785, radius: 50 });
  // Worldwide batch 20 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.strasbourg, { lat: 48.5734, lon: 7.7521, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.conakry, { lat: 9.6412, lon: -13.5784, radius: 50 });
  // Worldwide batch 21 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.brno, { lat: 49.1951, lon: 16.6068, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.brazzaville, { lat: -4.2634, lon: 15.2429, radius: 50 });
  // Worldwide batch 22 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.poznan, { lat: 52.4064, lon: 16.9252, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.portharcourt, { lat: 5.0159, lon: 6.9728, radius: 50 });
  // Worldwide batch 23 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.varna, { lat: 43.2141, lon: 27.9147, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dodoma, { lat: -6.163, lon: 35.7516, radius: 50 });
  // Worldwide batch 24 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.clujnapoca, { lat: 46.7712, lon: 23.6236, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.toamasina, { lat: -18.1492, lon: 49.4023, radius: 50 });
  // Worldwide batch 25 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.iasi, { lat: 47.1585, lon: 27.6014, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kitwe, { lat: -12.8024, lon: 28.2132, radius: 50 });
  // Worldwide batch 26 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.tromso, { lat: 69.6492, lon: 18.9553, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.luxor, { lat: 25.6872, lon: 32.6396, radius: 50 });
  // Worldwide batch 27 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.rijeka, { lat: 45.3271, lon: 14.4422, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.zagazig, { lat: 30.5877, lon: 31.502, radius: 50 });
  // Worldwide batch 28 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.zadar, { lat: 44.1194, lon: 15.2314, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.minya, { lat: 28.1099, lon: 30.7503, radius: 50 });
  // Worldwide batch 29 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.mostar, { lat: 43.3438, lon: 17.8078, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.qena, { lat: 26.1642, lon: 32.7267, radius: 50 });
  // Worldwide batch 30 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.zenica, { lat: 44.2034, lon: 17.9077, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.oujda, { lat: 34.6814, lon: -1.9086, radius: 50 });
  // Worldwide batch 31 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pula, { lat: 44.8666, lon: 13.8496, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.eljadida, { lat: 33.2316, lon: -8.5007, radius: 50 });
  // Worldwide batch 32 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.sibenik, { lat: 43.735, lon: 15.8952, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nador, { lat: 35.1688, lon: -2.9287, radius: 50 });
  // Worldwide batch 33 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.presov, { lat: 48.9984, lon: 21.2393, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.berrechid, { lat: 33.2656, lon: -7.5874, radius: 50 });
  // Worldwide batch 34 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.nitra, { lat: 48.3069, lon: 18.0764, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.guelmim, { lat: 28.9869, lon: -10.0574, radius: 50 });
  // Worldwide batch 35 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.targumures, { lat: 46.5456, lon: 24.5615, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.essaouira, { lat: 31.5085, lon: -9.7595, radius: 50 });
  // Worldwide batch 36 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pitesti, { lat: 44.8565, lon: 24.8692, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.annaba, { lat: 36.9, lon: 7.7667, radius: 50 });
  // Worldwide batch 37 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.braila, { lat: 45.2692, lon: 27.9575, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ouargla, { lat: 31.95, lon: 5.3167, radius: 50 });
  // Worldwide batch 38 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.suceava, { lat: 47.6514, lon: 26.2556, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.chlef, { lat: 36.1667, lon: 1.3333, radius: 50 });
  // Worldwide batch 39 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.resita, { lat: 45.3, lon: 21.8833, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.mascara, { lat: 35.4, lon: 0.1333, radius: 50 });
  // Worldwide batch 40 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.giurgiu, { lat: 43.9, lon: 25.9667, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.medea, { lat: 36.2675, lon: 2.7539, radius: 50 });
  // Worldwide batch 41 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.focsani, { lat: 45.6967, lon: 27.1833, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tipaza, { lat: 36.5897, lon: 2.4472, radius: 50 });
  // Worldwide batch 42 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.turda, { lat: 46.5667, lon: 23.7833, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.guelma, { lat: 36.4622, lon: 7.4261, radius: 50 });
  // Worldwide batch 43 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.roman, { lat: 46.9167, lon: 26.9167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.illizi, { lat: 26.5, lon: 8.4667, radius: 50 });
  // Worldwide batch 44 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.barlad, { lat: 46.2333, lon: 27.6667, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.aindefla, { lat: 36.2667, lon: 1.9667, radius: 50 });
  // Worldwide batch 45 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.albaiulia, { lat: 46.0667, lon: 23.5667, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.elbayadh, { lat: 33.6833, lon: 1.0167, radius: 50 });
  // Worldwide batch 46 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pascani, { lat: 47.25, lon: 26.7167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.touggourt, { lat: 33.1, lon: 6.0667, radius: 50 });
  // Worldwide batch 47 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.targujiu, { lat: 45.05, lon: 23.2833, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bordjbadjimokhtar, { lat: 21.3289, lon: 0.9556, radius: 50 });
  // Worldwide batch 48 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.lupeni, { lat: 45.3667, lon: 23.2167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.reggane, { lat: 26.7167, lon: 0.1667, radius: 50 });
  // Worldwide batch 49 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.ludus, { lat: 46.4833, lon: 24.1, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.debdeb, { lat: 29.6667, lon: 9.3833, radius: 50 });
  // Worldwide batch 50 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.aiud, { lat: 46.3167, lon: 23.7167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.akabli, { lat: 27.25, lon: 0.9167, radius: 50 });
  // Worldwide batch 51 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.brad, { lat: 46.1333, lon: 22.7833, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.abalessa, { lat: 23.1167, lon: 4.1667, radius: 50 });
  // Worldwide batch 52 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.petrila, { lat: 45.45, lon: 23.4167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.inekker, { lat: 24.1167, lon: 5.5833, radius: 50 });
  // Worldwide batch 53 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.vinerea, { lat: 45.95, lon: 23.2667, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tit, { lat: 23.0333, lon: 4.9167, radius: 50 });
  // Worldwide batch 54 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.brezoi, { lat: 45.35, lon: 24.2667, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.amguid, { lat: 26.4167, lon: 5.35, radius: 50 });
  // Worldwide batch 55 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.motru, { lat: 44.8, lon: 23.0167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.metlili, { lat: 32.2667, lon: 3.6333, radius: 50 });
  // Worldwide batch 56 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.turceni, { lat: 44.6833, lon: 23.4167, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bounoura, { lat: 32.47, lon: 3.7, radius: 50 });
  // Worldwide batch 57 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.horezu, { lat: 45.15, lon: 23.98, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.elmansoura, { lat: 32.62, lon: 3.68, radius: 50 });
  // Worldwide batch 58 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.balcesti, { lat: 44.62, lon: 24.05, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.melika, { lat: 32.47, lon: 3.67, radius: 50 });
  // Worldwide batch 59 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pausesti, { lat: 45.08, lon: 24.32, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.aougrout, { lat: 29.02, lon: 0.33, radius: 50 });
  // Worldwide batch 60 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.mihaesti, { lat: 44.98, lon: 24.25, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tanezrouft, { lat: 25.5, lon: 0.5, radius: 50 });
  // Worldwide batch 61 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pietrari, { lat: 45.13, lon: 24.12, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.menaka, { lat: 15.92, lon: 2.4, radius: 50 });
  // Worldwide batch 62 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.scornicesti, { lat: 44.58, lon: 24.55, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.mopti, { lat: 14.49, lon: -4.2, radius: 50 });
  // Worldwide batch 63 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.filiasi, { lat: 44.55, lon: 23.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.fana, { lat: 12.79, lon: -7.41, radius: 50 });
  // Worldwide batch 64 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.strehaia, { lat: 44.63, lon: 23.19, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.yelimane, { lat: 15.12, lon: -10.57, radius: 50 });
  // Worldwide batch 65 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.drobetaturnuseverin, { lat: 44.63, lon: 22.66, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.niono, { lat: 14.25, lon: -5.99, radius: 50 });
  // Worldwide batch 66 2026-12-12: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.vrsac, { lat: 45.12, lon: 21.3, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bankass, { lat: 14.08, lon: -3.52, radius: 50 });
  // Worldwide batch 67 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.subotica, { lat: 46.1, lon: 19.66, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tahoua, { lat: 14.89, lon: 5.27, radius: 50 });
  // Worldwide batch 68 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.nis, { lat: 43.32, lon: 21.9, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ouahigouya, { lat: 13.58, lon: -2.42, radius: 50 });
  // Worldwide batch 69 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.smederevo, { lat: 44.66, lon: 20.93, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gaoua, { lat: 10.33, lon: -3.18, radius: 50 });
  // Worldwide batch 70 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pirot, { lat: 43.15, lon: 22.59, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.diapaga, { lat: 12.07, lon: 1.79, radius: 50 });
  // Worldwide batch 71 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.jagodina, { lat: 43.98, lon: 21.26, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ziniare, { lat: 12.58, lon: -1.30, radius: 50 });
  // Worldwide batch 72 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.loznica, { lat: 44.53, lon: 19.22, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ziguinchor, { lat: 12.57, lon: -16.27, radius: 50 });
  // Worldwide batch 73 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bijeljina, { lat: 44.76, lon: 19.22, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.louga, { lat: 15.62, lon: -16.22, radius: 50 });
  // Worldwide batch 74 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.niksic, { lat: 42.77, lon: 18.94, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.sedhiou, { lat: 12.71, lon: -15.56, radius: 50 });
  // Worldwide batch 75 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.pljevlja, { lat: 43.36, lon: 19.36, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.richardtoll, { lat: 16.46, lon: -15.69, radius: 50 });
  // Worldwide batch 76 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.prilep, { lat: 41.35, lon: 21.55, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dahra, { lat: 15.35, lon: -15.48, radius: 50 });
  // Worldwide batch 77 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gostivar, { lat: 41.80, lon: 20.91, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.khombole, { lat: 14.77, lon: -16.69, radius: 50 });
  // Worldwide batch 78 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.resen, { lat: 41.09, lon: 21.01, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bignona, { lat: 12.81, lon: -16.23, radius: 50 });
  // Worldwide batch 79 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kavadarci, { lat: 41.43, lon: 22.01, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.foundiougne, { lat: 14.13, lon: -16.47, radius: 50 });
  // Worldwide batch 80 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.probistip, { lat: 42.0, lon: 22.18, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ndioum, { lat: 16.51, lon: -14.64, radius: 50 });
  // Worldwide batch 81 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.krivapalanka, { lat: 42.2, lon: 22.33, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.koussanar, { lat: 13.88, lon: -14.42, radius: 50 });
  // Worldwide batch 82 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kocani, { lat: 41.92, lon: 22.41, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kebemer, { lat: 15.37, lon: -16.45, radius: 50 });
  // Worldwide batch 83 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.demirkapija, { lat: 41.41, lon: 22.24, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.birkelane, { lat: 14.12, lon: -15.75, radius: 50 });
  // Worldwide batch 84 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.rosoman, { lat: 41.55, lon: 22.23, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.thilogne, { lat: 15.97, lon: -13.58, radius: 50 });
  // Worldwide batch 85 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bosilovo, { lat: 41.48, lon: 22.79, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.basse, { lat: 13.31, lon: -14.22, radius: 50 });
  // Worldwide batch 86 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.caska, { lat: 41.67, lon: 21.67, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.cacheu, { lat: 12.27, lon: -16.17, radius: 50 });
  // Worldwide batch 87 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.aracinovo, { lat: 42.02, lon: 21.57, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.farim, { lat: 12.48, lon: -15.22, radius: 50 });
  // Worldwide batch 88 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.lipkovo, { lat: 42.2, lon: 21.57, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.saodomingos, { lat: 12.4, lon: -16.2, radius: 50 });
  // Worldwide batch 89 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.tearce, { lat: 42.12, lon: 21.08, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.pirada, { lat: 12.38, lon: -14.15, radius: 50 });
  // Worldwide batch 90 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.sopiste, { lat: 41.93, lon: 21.37, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.sonaco, { lat: 12.28, lon: -14.35, radius: 50 });
  // Worldwide batch 91 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.staronagoricane, { lat: 42.19, lon: 21.83, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.cacine, { lat: 11.09, lon: -15.09, radius: 50 });
  // Worldwide batch 92 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.makedonskakamenica, { lat: 42.01, lon: 22.59, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.fulacunda, { lat: 11.47, lon: -15.19, radius: 50 });
  // Worldwide batch 93 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gazibaba, { lat: 42.0, lon: 21.47, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.varela, { lat: 12.32, lon: -16.55, radius: 50 });
  // Worldwide batch 94 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.centar, { lat: 41.99, lon: 21.43, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.encheia, { lat: 12.42, lon: -15.83, radius: 50 });
  // Worldwide batch 95 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.drugovo, { lat: 41.48, lon: 20.94, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kankan, { lat: 10.38, lon: -9.3, radius: 50 });
  // Worldwide batch 96 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shkoder, { lat: 42.07, lon: 19.51, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kissidougou, { lat: 9.18, lon: -10.11, radius: 50 });
  // Worldwide batch 97 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.fier, { lat: 40.72, lon: 19.56, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.siguiri, { lat: 11.42, lon: -9.17, radius: 50 });
  // Worldwide batch 98 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gjirokaster, { lat: 40.08, lon: 20.14, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.lola, { lat: 7.8, lon: -8.52, radius: 50 });
  // Worldwide batch 99 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kukes, { lat: 42.08, lon: 20.42, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dalaba, { lat: 10.7, lon: -12.25, radius: 50 });
  // Worldwide batch 100 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gramsh, { lat: 40.87, lon: 20.18, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gaoual, { lat: 11.75, lon: -13.2, radius: 50 });
  // Worldwide batch 101 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.rreshen, { lat: 41.77, lon: 19.87, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.boffa, { lat: 10.17, lon: -14.03, radius: 50 });
  // Worldwide batch 102 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.fushekruje, { lat: 41.47, lon: 19.72, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kamsar, { lat: 10.65, lon: -14.62, radius: 50 });
  // Worldwide batch 103 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bajramcurri, { lat: 42.36, lon: 20.08, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.timbo, { lat: 10.62, lon: -11.83, radius: 50 });
  // Worldwide batch 104 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.delvine, { lat: 39.93, lon: 20.1, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.benty, { lat: 9.17, lon: -13.26, radius: 50 });
  // Worldwide batch 105 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.patos, { lat: 40.73, lon: 19.62, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.seredou, { lat: 8.38, lon: -9.3, radius: 50 });
  // Worldwide batch 106 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.roskovec, { lat: 40.74, lon: 19.7, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tanene, { lat: 10.05, lon: -13.85, radius: 50 });
  // Worldwide batch 107 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.dropull, { lat: 39.85, lon: 20.42, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kambia, { lat: 9.12, lon: -12.92, radius: 50 });
  // Worldwide batch 108 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.peqin, { lat: 41.05, lon: 19.75, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.moyamba, { lat: 8.16, lon: -12.43, radius: 50 });
  // Worldwide batch 109 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kamze, { lat: 41.38, lon: 19.76, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.waterloo, { lat: 8.34, lon: -13.07, radius: 50 });
  // Worldwide batch 110 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.prrenjas, { lat: 41.07, lon: 20.55, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kamakwie, { lat: 9.48, lon: -12.23, radius: 50 });
  // Worldwide batch 111 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shengjin, { lat: 41.81, lon: 19.59, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.blama, { lat: 7.87, lon: -11.33, radius: 50 });
  // Worldwide batch 112 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.theth, { lat: 42.4, lon: 19.77, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bendugu, { lat: 9.28, lon: -11.75, radius: 50 });
  // Worldwide batch 113 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.golem, { lat: 41.24, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.buedu, { lat: 8.65, lon: -10.65, radius: 50 });
  // Worldwide batch 114 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.uravajgurore, { lat: 40.77, lon: 19.87, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.zimmi, { lat: 7.16, lon: -11.58, radius: 50 });
  // Worldwide batch 115 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.leskovik, { lat: 40.15, lon: 20.6, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.goderich, { lat: 8.42, lon: -13.28, radius: 50 });
  // Worldwide batch 116 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.palase, { lat: 40.16, lon: 19.59, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.mambolo, { lat: 8.83, lon: -13.05, radius: 50 });
  // Worldwide batch 117 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.piqeras, { lat: 40.02, lon: 19.88, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bumpe, { lat: 8.02, lon: -12.13, radius: 50 });
  // Worldwide batch 118 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.portopalermo, { lat: 39.87, lon: 19.79, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tihun, { lat: 7.92, lon: -11.91, radius: 50 });
  // Worldwide batch 119 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.himare, { lat: 40.1, lon: 19.74, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.sulima, { lat: 7.05, lon: -11.58, radius: 50 });
  // Worldwide batch 120 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.butrint, { lat: 39.75, lon: 20.02, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gbense, { lat: 8.58, lon: -11.0, radius: 50 });
  // Worldwide batch 121 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shiroke, { lat: 42.06, lon: 19.36, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gbane, { lat: 8.75, lon: -10.65, radius: 50 });
  // Worldwide batch 122 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bushat, { lat: 41.93, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kamalo, { lat: 9.05, lon: -12.35, radius: 50 });
  // Worldwide batch 123 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.sukth, { lat: 41.42, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gbendembu, { lat: 9.15, lon: -12.05, radius: 50 });
  // Worldwide batch 124 2026-12-13: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.manze, { lat: 41.48, lon: 19.58, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.yele, { lat: 8.62, lon: -12.08, radius: 50 });
  // Worldwide batch 125 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.berzhite, { lat: 41.25, lon: 19.87, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.masingbi, { lat: 8.75, lon: -11.85, radius: 50 });
  // Worldwide batch 126 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.krrabe, { lat: 41.22, lon: 19.99, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kagbere, { lat: 8.95, lon: -11.9, radius: 50 });
  // Worldwide batch 127 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.marikaj, { lat: 41.42, lon: 19.69, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.rogbere, { lat: 8.88, lon: -12.78, radius: 50 });
  // Worldwide batch 128 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.tale, { lat: 41.73, lon: 19.59, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ribbi, { lat: 8.13, lon: -12.65, radius: 50 });
  // Worldwide batch 129 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.zejmen, { lat: 41.84, lon: 19.63, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bandajuma, { lat: 7.63, lon: -11.58, radius: 50 });
  // Worldwide batch 130 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.barbullush, { lat: 42.03, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.jojoima, { lat: 8.13, lon: -10.75, radius: 50 });
  // Worldwide batch 131 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.dardhe, { lat: 40.52, lon: 20.83, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nongowa, { lat: 7.88, lon: -11.19, radius: 50 });
  // Worldwide batch 132 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.drenove, { lat: 40.6, lon: 20.8, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bafodia, { lat: 9.55, lon: -11.93, radius: 50 });
  // Worldwide batch 133 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.ulze, { lat: 41.68, lon: 20.13, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.royanka, { lat: 8.95, lon: -12.05, radius: 50 });
  // Worldwide batch 134 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.lepushe, { lat: 42.53, lon: 19.68, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.calaba, { lat: 8.38, lon: -13.15, radius: 50 });
  // Worldwide batch 135 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.boga, { lat: 42.4, lon: 19.63, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.sussex, { lat: 8.21, lon: -13.19, radius: 50 });
  // Worldwide batch 136 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.broje, { lat: 42.48, lon: 19.62, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.wilberforce, { lat: 8.47, lon: -13.28, radius: 50 });
  // Worldwide batch 137 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shkrel, { lat: 42.27, lon: 19.46, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.adonkia, { lat: 8.38, lon: -13.2, radius: 50 });
  // Worldwide batch 138 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.fishta, { lat: 41.88, lon: 19.68, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.brookfields, { lat: 8.48, lon: -13.25, radius: 50 });
  // Worldwide batch 139 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.trush, { lat: 41.98, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.portee, { lat: 8.48, lon: -13.21, radius: 50 });
  // Worldwide batch 140 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.berdice, { lat: 42.03, lon: 19.52, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.allentown, { lat: 8.45, lon: -13.19, radius: 50 });
  // Worldwide batch 141 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.stajke, { lat: 42.03, lon: 19.5, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.fintonia, { lat: 9.75, lon: -12.35, radius: 50 });
  // Worldwide batch 142 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kamza, { lat: 41.38, lon: 19.76, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.yogomaia, { lat: 9.58, lon: -11.62, radius: 50 });
  // Worldwide batch 143 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.fajze, { lat: 42.22, lon: 20.4, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dunkan, { lat: 9.46, lon: -11.35, radius: 50 });
  // Worldwide batch 144 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.lekbibaj, { lat: 42.32, lon: 19.98, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.sengbe, { lat: 9.62, lon: -11.92, radius: 50 });
  // Worldwide batch 145 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bicaj, { lat: 42.03, lon: 20.44, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dixon, { lat: 8.75, lon: -13.15, radius: 50 });
  // Worldwide batch 146 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gjegjan, { lat: 42.02, lon: 20.37, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bamoi, { lat: 9.05, lon: -12.82, radius: 50 });
  // Worldwide batch 147 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bushtrice, { lat: 42.03, lon: 20.55, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tonkolimba, { lat: 9.05, lon: -12.9, radius: 50 });
  // Worldwide batch 148 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.orgjost, { lat: 42.14, lon: 20.55, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kaffubullom, { lat: 8.65, lon: -13.15, radius: 50 });
  // Worldwide batch 149 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.malzi, { lat: 42.03, lon: 20.43, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tinkatupa, { lat: 8.9, lon: -12.95, radius: 50 });
  // Worldwide batch 150 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.arren, { lat: 41.9, lon: 20.2, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.biriwa, { lat: 9.25, lon: -12.15, radius: 50 });
  // Worldwide batch 151 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.fushecidhen, { lat: 41.72, lon: 20.42, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.libeisaygahun, { lat: 8.85, lon: -12.2, radius: 50 });
  // Worldwide batch 152 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.muhurr, { lat: 41.63, lon: 20.43, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.mabole, { lat: 8.62, lon: -12.1, radius: 50 });
  // Worldwide batch 153 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.tomin, { lat: 41.62, lon: 20.43, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tane, { lat: 8.65, lon: -12.0, radius: 50 });
  // Worldwide batch 154 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shupenze, { lat: 41.53, lon: 20.25, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.smallbo, { lat: 7.95, lon: -11.55, radius: 50 });
  // Worldwide batch 155 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gjorice, { lat: 41.52, lon: 20.32, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.malegohun, { lat: 7.9, lon: -11.6, radius: 50 });
  // Worldwide batch 156 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.xiber, { lat: 41.65, lon: 20.12, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nomo, { lat: 8.05, lon: -11.0, radius: 50 });
  // Worldwide batch 157 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.derjan, { lat: 41.63, lon: 20.05, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.yawei, { lat: 8.2, lon: -10.65, radius: 50 });
  // Worldwide batch 158 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.zallrec, { lat: 41.68, lon: 20.34, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kissikama, { lat: 8.42, lon: -10.3, radius: 50 });
  // Worldwide batch 159 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.shushice, { lat: 41.08, lon: 20.02, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kissikama, { lat: 8.42, lon: -10.3, radius: 50 });
  // Worldwide batch 160 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.gracen, { lat: 41.15, lon: 20.28, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kayima, { lat: 9.08, lon: -10.92, radius: 50 });
  // Worldwide batch 161 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.hotolisht, { lat: 41.18, lon: 20.3, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nimiyama, { lat: 8.78, lon: -11.05, radius: 50 });
  // Worldwide batch 162 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.rrapun, { lat: 41.22, lon: 20.28, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.jahn, { lat: 8.2, lon: -10.65, radius: 50 });
  // Worldwide batch 163 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kodovjat, { lat: 40.87, lon: 20.18, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.dia, { lat: 8.02, lon: -10.78, radius: 50 });
  // Worldwide batch 164 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.skenderbegas, { lat: 40.83, lon: 20.28, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.upperbambara, { lat: 8.2, lon: -10.55, radius: 50 });
  // Worldwide batch 165 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.holte, { lat: 40.72, lon: 20.35, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kissibendu, { lat: 8.45, lon: -10.45, radius: 50 });
  // Worldwide batch 166 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.kushove, { lat: 40.78, lon: 20.18, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.malen, { lat: 7.42, lon: -11.92, radius: 50 });
  // Worldwide batch 167 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bersnik, { lat: 40.88, lon: 20.12, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.makpele, { lat: 7.05, lon: -11.75, radius: 50 });
  // Worldwide batch 168 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.sult, { lat: 40.83, lon: 20.32, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.pangakrim, { lat: 7.08, lon: -11.95, radius: 50 });
  // Worldwide batch 169 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.karine, { lat: 41.02, lon: 19.73, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kpangakabonde, { lat: 7.28, lon: -11.52, radius: 50 });
  // Worldwide batch 170 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.bubullime, { lat: 40.95, lon: 19.58, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gondama, { lat: 7.88, lon: -11.78, radius: 50 });
  // Worldwide batch 171 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.levan, { lat: 40.64, lon: 19.42, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.ngelehun, { lat: 7.72, lon: -12.18, radius: 50 });
  // Worldwide batch 172 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.hekal, { lat: 40.62, lon: 19.72, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gbangbatoke, { lat: 7.95, lon: -12.45, radius: 50 });
  // Worldwide batch 173 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.ballaban, { lat: 40.42, lon: 20.08, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kamajei, { lat: 8.15, lon: -12.25, radius: 50 });
  // Worldwide batch 174 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.armen, { lat: 40.52, lon: 19.63, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kowa, { lat: 8, lon: -12.35, radius: 50 });
  // Worldwide batch 175 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.novosele, { lat: 40.72, lon: 19.45, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.nongobabullom, { lat: 7.75, lon: -12.55, radius: 50 });
  // Worldwide batch 176 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.radhime, { lat: 40.34, lon: 19.45, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.bum, { lat: 7.5, lon: -12.42, radius: 50 });
  // Worldwide batch 177 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.xarre, { lat: 39.78, lon: 20.05, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.tikonko, { lat: 7.83, lon: -11.92, radius: 50 });
  // Worldwide batch 178 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.mesopotam, { lat: 39.92, lon: 20.09, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.kpetewoma, { lat: 7.92, lon: -11.95, radius: 50 });
  // Worldwide batch 179 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.krane, { lat: 39.84, lon: 20.14, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.yonni, { lat: 7.98, lon: -12.25, radius: 50 });
  // Worldwide batch 180 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.dhoksat, { lat: 40.13, lon: 20.06, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.gbo, { lat: 7.76, lon: -11.94, radius: 50 });
  // Worldwide batch 181 2026-12-14: spot-pin two of the 16 new centres.
  assert.deepEqual(WINDY_REGIONS.picar, { lat: 40.08, lon: 19.98, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.banta, { lat: 7.85, lon: -12.05, radius: 50 });
  // Every region is a fixed 50 km circle with finite coordinates.
  for (const [key, region] of Object.entries(WINDY_REGIONS)) {
    assert.equal(Number.isFinite(region.lat), true, `${key} lat`);
    assert.equal(Number.isFinite(region.lon), true, `${key} lon`);
    assert.equal(region.radius, 50, `${key} radius`);
  }
});

test('parseWindyOffset accepts 0 and positive integers, rejects the rest', () => {
  assert.equal(parseWindyOffset(null), 0);
  assert.equal(parseWindyOffset(undefined), 0);
  assert.equal(parseWindyOffset(''), 0);
  assert.equal(parseWindyOffset('0'), 0);
  assert.equal(parseWindyOffset('50'), 50);
  assert.equal(parseWindyOffset('10000'), 10000);
  assert.equal(parseWindyOffset('-1'), null);
  assert.equal(parseWindyOffset('1.5'), null);
  assert.equal(parseWindyOffset('abc'), null);
  assert.equal(parseWindyOffset('50x'), null);
  assert.equal(parseWindyOffset('10001'), null);
  assert.equal(parseWindyOffset('99999999999999999999'), null);
});

test('mapWindyWebcam maps a full entry and falls back to preview image', () => {
  assert.deepEqual(mapWindyWebcam(CANNED.webcams[0]), {
    id: '1515017464',
    title: 'London: Trafalgar Square',
    city: 'London',
    country: 'United Kingdom',
    lat: 51.508,
    lon: -0.128,
    imageUrl: 'https://img.example/current/1515017464.jpg',
    pageUrl: 'https://www.windy.com/webcams/1515017464',
  });
  const second = mapWindyWebcam(CANNED.webcams[1]);
  assert.equal(second.imageUrl, 'https://img.example/preview/1515017001.jpg');
  assert.equal(second.city, 'London');
});

test('mapWindyWebcam drops inactive, untitled and position-less entries', () => {
  assert.equal(mapWindyWebcam(CANNED.webcams[2]), null);
  assert.equal(mapWindyWebcam(CANNED.webcams[3]), null);
  assert.equal(mapWindyWebcam(CANNED.webcams[4]), null);
  assert.equal(mapWindyWebcam(null), null);
  assert.equal(mapWindyWebcam('nope'), null);
});

test('mapWindyWebcams keeps the API total and caps at 50', () => {
  const mapped = mapWindyWebcams(CANNED);
  assert.equal(mapped.total, 873);
  assert.equal(mapped.cameras.length, 2);
  assert.deepEqual(mapWindyWebcams(null), { total: 0, cameras: [] });
  assert.deepEqual(mapWindyWebcams({ total: 5, webcams: 'nope' }), {
    total: 5,
    cameras: [],
  });
  const many = {
    total: 900,
    webcams: Array.from({ length: 60 }, (_, i) => ({
      webcamId: 1000 + i,
      title: `Cam ${i}`,
      status: 'active',
      location: { latitude: 51.5, longitude: -0.12 },
    })),
  };
  assert.equal(mapWindyWebcams(many).cameras.length, 50);
});

test('webcams provider still serves the curated list at the base path', async () => {
  const handler = captureHandler();
  const res = await callHandler(handler, { url: '/', method: 'GET' });
  assert.equal(res.status, 200);
  assert.equal(res.body.cameras.length, 9);
  assert.equal(res.body.cameras[0].id, 'times-square');
});

test('webcams provider rejects bad regions and wrong methods', async () => {
  const handler = captureHandler();
  const missing = await callHandler(handler, {
    url: '/windy',
    method: 'GET',
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'invalid_region');
  const unknown = await callHandler(handler, {
    url: '/windy?region=nowhere',
    method: 'GET',
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, 'invalid_region');
  const post = await callHandler(handler, { url: '/', method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.body.error, 'method_not_allowed');
  const unknownPath = await callHandler(handler, {
    url: '/nope',
    method: 'GET',
  });
  assert.equal(unknownPath.status, 404);
  assert.equal(unknownPath.body.error, 'not_found');
});

test('webcams provider returns 503 when no Windy key is configured', async () => {
  const handler = captureHandler();
  const saved = process.env.WINDY_API_KEY;
  delete process.env.WINDY_API_KEY;
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=london',
      method: 'GET',
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'windy_unavailable');
  } finally {
    if (saved !== undefined) process.env.WINDY_API_KEY = saved;
  }
});

test('webcams provider maps a stubbed Windy response and never leaks the key', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  let seenUrl = null;
  let seenHeaders = null;
  globalThis.fetch = async (url, options) => {
    seenUrl = String(url);
    seenHeaders = options?.headers ?? null;
    return {
      ok: true,
      json: async () => CANNED,
    };
  };
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=london',
      method: 'GET',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.region, 'london');
    assert.equal(res.body.total, 873);
    assert.equal(res.body.shown, 2);
    assert.equal(res.body.offset, 0);
    assert.equal(res.body.nextOffset, 50);
    assert.equal(res.body.cameras[0].title, 'London: Trafalgar Square');
    assert.equal(typeof res.body.fetchedAt, 'string');
    assert.ok(seenUrl.includes('nearby=51.5074,-0.1278,50'));
    assert.ok(seenUrl.includes('limit=50'));
    assert.ok(seenUrl.includes('offset=0'));
    assert.ok(seenUrl.includes('include=location,images,urls'));
    assert.equal(seenHeaders?.['x-windy-api-key'], 'test-key');
    assert.ok(!JSON.stringify(res.body).includes('test-key'));
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});

test('webcams provider serves a world region through the same stubbed path', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  let seenUrl = null;
  globalThis.fetch = async (url) => {
    seenUrl = String(url);
    return {
      ok: true,
      json: async () => CANNED,
    };
  };
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=tokyo',
      method: 'GET',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.region, 'tokyo');
    assert.ok(seenUrl.includes('nearby=35.6762,139.6503,50'));
    assert.ok(!JSON.stringify(res.body).includes('test-key'));
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});

test('every expansion region flows through the stubbed handler', async () => {
  // 2026-12-11 UK batch: each new region must be accepted by the enum
  // and query Windy at its own centre — a typo'd key or centre would
  // 400 or silently serve the wrong city.
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  let seenUrl = null;
  globalThis.fetch = async (url) => {
    seenUrl = String(url);
    return { ok: true, json: async () => CANNED };
  };
  try {
    for (const key of [
      'leeds', 'liverpool', 'sheffield', 'newcastle', 'nottingham',
      'leicester', 'bristol', 'cardiff', 'edinburgh', 'glasgow',
      'aberdeen', 'belfast', 'southampton', 'brighton', 'oxford',
      'cambridge',
      // UK completion 2026-12-11 (push 77 candidate).
      'york', 'exeter', 'plymouth', 'swansea', 'norwich',
      'coventry', 'inverness', 'dundee', 'derry',
      // Worldwide expansion 2026-12-11 (push 78 candidate).
      'madrid', 'rome', 'dublin', 'vienna', 'prague', 'warsaw',
      'chicago', 'miami', 'mexicocity', 'saopaulo', 'seoul',
      'hongkong', 'bangkok', 'melbourne', 'cairo', 'capetown',
      // Worldwide batch 3 2026-12-11 (push 80 candidate).
      'lisbon', 'stockholm', 'copenhagen', 'athens',
      'sanfrancisco', 'vancouver', 'buenosaires', 'lima',
      'osaka', 'mumbai', 'delhi', 'auckland', 'istanbul',
      'johannesburg', 'nairobi', 'riyadh',
      // Worldwide batch 4 2026-12-11 (push 82 candidate).
      'brussels', 'zurich', 'oslo', 'helsinki',
      'montreal', 'bogota', 'santiago', 'atlanta',
      'perth', 'brisbane', 'kualalumpur', 'jakarta',
      'doha', 'kuwaitcity', 'accra', 'casablanca',
      // Worldwide batch 5 2026-12-11 (push 83 candidate).
      'barcelona', 'munich', 'milan', 'hamburg',
      'houston', 'seattle', 'boston', 'denver',
      'adelaide', 'hanoi', 'manila', 'taipei',
      'algiers', 'tunis', 'dakar', 'luanda',
      // Worldwide batch 6 2026-12-11 (push 84 candidate).
      'budapest', 'bucharest', 'sofia', 'reykjavik',
      'dallas', 'phoenix', 'lasvegas', 'riodejaneiro',
      'beijing', 'shanghai', 'bangalore', 'karachi',
      'lagos', 'addisababa', 'muscat', 'beirut',
      // Worldwide batch 7 2026-12-11 (push 85 candidate).
      'zagreb', 'belgrade', 'bratislava', 'riga',
      'washington', 'sandiego', 'calgary', 'panamacity',
      'chennai', 'hyderabad', 'guangzhou', 'christchurch',
      'amman', 'ankara', 'daressalaam', 'maputo',
      // Worldwide batch 8 2026-12-11 (push 86 candidate).
      'vilnius', 'ljubljana', 'naples', 'porto',
      'ottawa', 'nashville', 'guadalajara', 'montevideo',
      'shenzhen', 'kolkata', 'nagoya', 'wellington',
      'jeddah', 'kampala', 'lusaka', 'harare',
      // Worldwide batch 9 2026-12-11 (push 87 candidate).
      'sarajevo', 'skopje', 'tirana', 'valletta',
      'portland', 'edmonton', 'havana', 'quito',
      'ahmedabad', 'pune', 'canberra', 'kathmandu',
      'manama', 'abidjan', 'kigali', 'windhoek',
      // Worldwide batch 10 2026-12-11 (push 88 candidate).
      'podgorica', 'chisinau', 'krakow', 'valencia',
      'minneapolis', 'detroit', 'winnipeg', 'medellin',
      'colombo', 'dhaka', 'kyoto', 'busan',
      'marrakech', 'alexandria', 'kinshasa', 'telaviv',
      // Worldwide batch 11 2026-12-11 (push 89 candidate).
      'seville', 'lyon', 'turin', 'gdansk',
      'charlotte', 'kansascity', 'sanjose', 'asuncion',
      'fukuoka', 'surabaya', 'yangon', 'lahore',
      'durban', 'mombasa', 'khartoum', 'basra',
      // Worldwide batch 12 2026-12-11 (push 90 candidate).
      'bologna', 'marseille', 'cologne', 'wroclaw',
      'baltimore', 'stlouis', 'santodomingo', 'lapaz',
      'sapporo', 'bandung', 'cebu', 'islamabad',
      'pretoria', 'tripoli', 'abudhabi', 'antananarivo',
      // Worldwide batch 13 2026-12-11 (push 91 candidate).
      'florence', 'nice', 'stuttgart', 'genoa',
      'sacramento', 'guatemalacity', 'sansalvador', 'caracas',
      'hochiminhcity', 'chiangmai', 'jaipur', 'goldcoast',
      'gaborone', 'lilongwe', 'sharjah', 'rabat',
      // Worldwide batch 14 2026-12-12 (push 92 candidate).
      'bordeaux', 'dortmund', 'leipzig', 'nantes',
      'elpaso', 'tucson', 'albuquerque', 'tulsa',
      'danang', 'yogyakarta', 'lucknow', 'davao',
      'fez', 'blantyre', 'bulawayo', 'kisumu',
      // Worldwide batch 15 2026-12-12 (push 93 candidate).
      'toulouse', 'thessaloniki', 'gothenburg', 'palermo',
      'orlando', 'pittsburgh', 'cincinnati', 'fresno',
      'hobart', 'darwin', 'chengdu', 'nagpur',
      'bamako', 'ouagadougou', 'mogadishu', 'djibouti',
      // Worldwide batch 16 2026-12-12 (push 94 candidate).
      'bergen', 'dresden', 'zaragoza', 'bilbao',
      'columbus', 'memphis', 'milwaukee', 'monterrey',
      'wuhan', 'nanjing', 'tianjin', 'hangzhou',
      'oran', 'abuja', 'kano', 'kumasi',
      // Worldwide batch 17 2026-12-12 (push 95 candidate).
      'salzburg', 'innsbruck', 'graz', 'alicante',
      'louisville', 'richmond', 'oklahomacity', 'saltlakecity',
      'xian', 'suzhou', 'changsha', 'zhengzhou',
      'douala', 'yaounde', 'baghdad', 'kabul',
      // Worldwide batch 18 2026-12-12 (push 96 candidate).
      'malaga', 'verona', 'hanover', 'malmo',
      'omaha', 'wichita', 'curitiba', 'recife',
      'chongqing', 'kunming', 'surat', 'indore',
      'tehran', 'baku', 'tashkent', 'niamey',
      // Worldwide batch 19 2026-12-12 (push 97 candidate).
      'granada', 'trieste', 'essen', 'aarhus',
      'raleigh', 'cleveland', 'fortaleza', 'salvador',
      'bhopal', 'patna', 'dalian', 'qingdao',
      'almaty', 'tbilisi', 'yerevan', 'nouakchott',
      // Worldwide batch 20 2026-12-12 (push 98 candidate).
      'strasbourg', 'catania', 'murcia', 'ostrava',
      'jacksonville', 'sanantonio', 'indianapolis', 'belohorizonte',
      'kanpur', 'shenyang', 'harbin', 'kaohsiung',
      'bishkek', 'dushanbe', 'ashgabat', 'conakry',
      // Worldwide batch 21 2026-12-12 (push 99 candidate).
      'brno', 'padua', 'bari', 'vigo',
      'portoalegre', 'manaus', 'mendoza', 'cali',
      'xiamen', 'fuzhou', 'kochi', 'nanchang',
      'lome', 'cotonou', 'libreville', 'brazzaville',
      // Worldwide batch 22 2026-12-12 (push 100 candidate).
      'poznan', 'timisoara', 'debrecen', 'plovdiv',
      'cordoba', 'guayaquil', 'barranquilla', 'brasilia',
      'coimbatore', 'vadodara', 'shijiazhuang', 'taiyuan',
      'lubumbashi', 'ndola', 'mwanza', 'portharcourt',
      // Worldwide batch 23 2026-12-12 (push 101 candidate).
      'varna', 'kosice', 'szeged', 'oulu',
      'santacruz', 'arequipa', 'trujillo', 'cartagena',
      'makassar', 'palembang', 'semarang', 'sendai',
      'juba', 'bangui', 'arusha', 'dodoma',
      // Worldwide batch 24 2026-12-12 (push 102 candidate).
      'clujnapoca', 'split', 'tampere', 'trondheim',
      'puebla', 'tijuana', 'kingston', 'rosario',
      'medan', 'denpasar', 'phuket', 'mandalay',
      'nakuru', 'eldoret', 'beira', 'toamasina',
      // Worldwide batch 25 2026-12-12 (push 103 candidate).
      'iasi', 'constanta', 'burgas', 'maribor',
      'merida', 'hermosillo', 'cancun', 'cusco',
      'kuching', 'hue', 'siemreap', 'vientiane',
      'mutare', 'victoriafalls', 'bloemfontein', 'kitwe',
      // Worldwide batch 26 2026-12-12 (push 104 candidate).
      'tromso', 'stavanger', 'odense', 'uppsala',
      'bakersfield', 'riverside', 'stockton', 'lexington',
      'thane', 'visakhapatnam', 'ludhiana', 'agra',
      'giza', 'portsaid', 'suez', 'luxor',
      // Worldwide batch 27 2026-12-12 (push 105 candidate).
      'rijeka', 'osijek', 'pristina', 'plzen',
      'boise', 'spokane', 'reno', 'buffalo',
      'ghaziabad', 'meerut', 'rajkot', 'nashik',
      'aswan', 'ismailia', 'faiyum', 'zagazig',
      // Worldwide batch 28 2026-12-12 (push 106 candidate).
      'zadar', 'olomouc', 'liberec', 'banjaluka',
      'greensboro', 'plano', 'lincoln', 'anchorage',
      'aurangabad', 'jabalpur', 'gwalior', 'vijayawada',
      'tanta', 'mansoura', 'asyut', 'minya',
      // Worldwide batch 29 2026-12-12 (push 107 candidate).
      'mostar', 'tuzla', 'hradeckralove', 'pardubice',
      'batonrouge', 'littlerock', 'knoxville', 'desmoines',
      'varanasi', 'madurai', 'mysuru', 'guwahati',
      'damietta', 'benisuef', 'sohag', 'qena',
      // Worldwide batch 30 2026-12-12 (push 108 candidate).
      'zenica', 'bihac', 'trebinje', 'jihlava',
      'jackson', 'chattanooga', 'augusta', 'mobile',
      'thiruvananthapuram', 'kozhikode', 'warangal', 'guntur',
      'agadir', 'tangier', 'meknes', 'oujda',
      // Worldwide batch 31 2026-12-12 (push 109 candidate).
      'pula', 'kotor', 'ohrid', 'banskabystrica',
      'huntsville', 'montgomery', 'shreveport', 'corpuschristi',
      'tiruchirappalli', 'tirunelveli', 'kollam', 'thrissur',
      'kenitra', 'tetouan', 'safi', 'eljadida',
      // Worldwide batch 32 2026-12-12 (push 110 candidate).
      'sibenik', 'budva', 'bitola', 'zilina',
      'lafayette', 'fortwayne', 'greenbay', 'amarillo',
      'salem', 'nellore', 'kakinada', 'palakkad',
      'mohammedia', 'khouribga', 'benimellal', 'nador',
      // Worldwide batch 33 2026-12-12 (push 111 candidate).
      'presov', 'zvolen', 'trnava', 'karlovac',
      'brownsville', 'modesto', 'oxnard', 'fontana',
      'aligarh', 'moradabad', 'saharanpur', 'gorakhpur',
      'laayoune', 'dakhla', 'settat', 'berrechid',
      // Worldwide batch 34 2026-12-12 (push 112 candidate).
      'nitra', 'martin', 'varazdin', 'sibiu',
      'morenovalley', 'huntingtonbeach', 'glendale', 'aurora',
      'bareilly', 'bhiwandi', 'amravati', 'jodhpur',
      'taza', 'larache', 'ksarelkebir', 'guelmim',
      // Worldwide batch 35 2026-12-12 (push 113 candidate).
      'targumures', 'bacau', 'oradea', 'arad',
      'grandprairie', 'sunnyvale', 'escondido', 'santarosa',
      'raipur', 'cuttack', 'bhubaneswar', 'dehradun',
      'errachidia', 'ouarzazate', 'ifrane', 'essaouira',
      // Worldwide batch 36 2026-12-12 (push 114 candidate).
      'pitesti', 'galati', 'ploiesti', 'craiova',
      'visalia', 'salinas', 'hayward', 'concord',
      'ranchi', 'jamshedpur', 'dhanbad', 'siliguri',
      'blida', 'batna', 'setif', 'annaba',
      // Worldwide batch 37 2026-12-12 (push 115 candidate).
      'braila', 'buzau', 'botosani', 'satumare',
      'roseville', 'elkgrove', 'corona', 'lancaster',
      'gaya', 'bhagalpur', 'muzaffarpur', 'bikaner',
      'bejaia', 'tlemcen', 'mostaganem', 'ouargla',
      // Worldwide batch 38 2026-12-12 (push 116 candidate).
      'suceava', 'vaslui', 'deva', 'hunedoara',
      'palmdale', 'pomona', 'torrance', 'pasadena',
      'ujjain', 'solapur', 'belagavi', 'hubballi',
      'ghardaia', 'laghouat', 'biskra', 'chlef',
      // Worldwide batch 39 2026-12-12 (push 117 candidate).
      'resita', 'tulcea', 'bistrita', 'calarasi',
      'burbank', 'inglewood', 'downey', 'norwalk',
      'amritsar', 'prayagraj', 'srinagar', 'jalandhar',
      'tiaret', 'bechar', 'relizane', 'mascara',
      // Worldwide batch 40 2026-12-12 (push 118 candidate).
      'giurgiu', 'slobozia', 'zalau', 'drobeta',
      'fullerton', 'orange', 'oceanside', 'whittier',
      'kalyan', 'dombivli', 'vasai', 'ulhasnagar',
      'skikda', 'jijel', 'tebessa', 'medea',
      // Worldwide batch 41 2026-12-12 (push 119 candidate).
      'focsani', 'piatra', 'baia', 'alba',
      'irvine', 'fremont', 'hialeah', 'garland',
      'ambernath', 'badlapur', 'panvel', 'jamnagar',
      'adrar', 'tamanrasset', 'boumerdes', 'tipaza',
      // Worldwide batch 42 2026-12-12 (push 120 candidate).
      'turda', 'lugoj', 'medias', 'onesti',
      'vallejo', 'berkeley', 'fairfield', 'antioch',
      'bhavnagar', 'durgapur', 'asansol', 'nanded',
      'djelfa', 'msila', 'saida', 'guelma',
      // Worldwide batch 43 2026-12-12 (push 121 candidate).
      'roman', 'mangalia', 'petrosani', 'slatina',
      'milpitas', 'alameda', 'sanmateo', 'dalycity',
      'kolhapur', 'sangli', 'akola', 'jalgaon',
      'mila', 'khenchela', 'tindouf', 'illizi',
      // Worldwide batch 44 2026-12-12 (push 122 candidate).
      'barlad', 'tecuci', 'sighet', 'fagaras',
      'santaclara', 'sanleandro', 'redwoodcity', 'mountainview',
      'latur', 'dhule', 'ahmednagar', 'chandrapur',
      'tiziouzou', 'eloued', 'aintemouchent', 'aindefla',
      // Worldwide batch 45 2026-12-12 (push 123 candidate).
      'albaiulia', 'targoviste', 'campina', 'medgidia',
      'paloalto', 'cupertino', 'losaltos', 'menlopark',
      'parbhani', 'jalna', 'beed', 'yavatmal',
      'bouira', 'bordjbouarreridj', 'naama', 'elbayadh',
      // Worldwide batch 46 2026-12-12 (push 124 candidate).
      'pascani', 'reghin', 'sfantugheorghe', 'miercureaciuc',
      'sanrafael', 'walnutcreek', 'novato', 'petaluma',
      'wardha', 'gondia', 'bhandara', 'hingoli',
      'soukahras', 'eltarf', 'tissemsilt', 'touggourt',
      // Worldwide batch 47 2026-12-12 (push 125 candidate).
      'targujiu', 'ramnicuvalcea', 'moinesti', 'comanesti',
      'vacaville', 'gilroy', 'morganhill', 'benicia',
      'washim', 'buldhana', 'gadchiroli', 'osmanabad',
      'djanet', 'insalah', 'timimoun', 'bordjbadjimokhtar',
      // Worldwide batch 48 2026-12-12 (push 126 candidate).
      'lupeni', 'sighisoara', 'gheorgheni', 'toplita',
      'halfmoonbay', 'pacifica', 'southsanfrancisco', 'sanbruno',
      'satara', 'ratnagiri', 'palghar', 'bhusawal',
      'elmenia', 'bordjomardriss', 'inguezzam', 'reggane',
      // Worldwide batch 49 2026-12-12 (push 127 candidate).
      'ludus', 'tarnaveni', 'blaj', 'sebes',
      'millbrae', 'burlingame', 'belmont', 'sancarlos',
      'ichalkaranji', 'miraj', 'barshi', 'pandharpur',
      'aoulef', 'timiaouine', 'tinzaouatine', 'debdeb',
      // Worldwide batch 50 2026-12-12 (push 128 candidate).
      'aiud', 'cugir', 'orastie', 'simeria',
      'fostercity', 'colma', 'eastpaloalto', 'atherton',
      'karad', 'islampur', 'vita', 'tasgaon',
      'inamguel', 'fenoughil', 'zaouietkounta', 'akabli',
      // Worldwide batch 51 2026-12-12 (push 129 candidate).
      'brad', 'calan', 'hateg', 'vulcan',
      'woodside', 'portolavalley', 'losgatos', 'campbell',
      'wai', 'mahabaleshwar', 'panchgani', 'phaltan',
      'bouda', 'tsabit', 'sali', 'abalessa',
      // Worldwide batch 52 2026-12-12 (push 130 candidate).
      'petrila', 'uricani', 'aninoasa', 'geoagiu',
      'saratoga', 'montesereno', 'losaltoshills', 'newark',
      'koregaon', 'dahiwadi', 'mhaswad', 'vaduj',
      'idles', 'tazrouk', 'arak', 'inekker',
      // Worldwide batch 53 2026-12-12 (push 131 candidate).
      'vinerea', 'sarmizegetusa', 'pui', 'baru',
      'unioncity', 'hillsborough', 'willowglen', 'almaden',
      'jaysingpur', 'kurundwad', 'shirol', 'hatkanangle',
      'inamenas', 'ainguezzam', 'inghar', 'tit',
      // Worldwide batch 54 2026-12-12 (push 132 candidate).
      'brezoi', 'calimanesti', 'baileolanesti', 'voineasa',
      'emeraldhills', 'ladera', 'ranchocanada', 'skyline',
      'gargoti', 'gadhinglaj', 'ajra', 'kagal',
      'talebbarakat', 'inzegmir', 'silet', 'amguid',
      // Worldwide batch 55 2026-12-12 (push 133 candidate).
      'motru', 'rovinari', 'bumbestijiu', 'novaci',
      'elgranada', 'montara', 'mossbeach', 'pescadero',
      'panhala', 'malkapur', 'shirala', 'walwa',
      'ohanet', 'tiguentourine', 'hassimessaoud', 'metlili',
      // Worldwide batch 56 2026-12-12 (push 134 candidate).
      'turceni', 'ticleni', 'dragasani', 'babeni',
      'lahonda', 'lomamar', 'davenport', 'bonnydoon',
      'ashta', 'palus', 'kundal', 'kavthemahankal',
      'berriane', 'guerrara', 'zelfana', 'bounoura',
      // Worldwide batch 57 2026-12-12 (push 135 candidate).
      'horezu', 'govora', 'ocnelemari', 'berbesti',
      'felton', 'benlomond', 'bouldercreek', 'brookdale',
      'kadegaon', 'khanapur', 'atpadi', 'kupwad',
      'elatteuf', 'dayabendahoua', 'sebseb', 'elmansoura',
      // Worldwide batch 58 2026-12-12 (push 136 candidate).
      'balcesti', 'francesti', 'zatreni', 'livezi',
      'lompico', 'zayante', 'mounthermon', 'scottsvalley',
      'jath', 'kavatheekand', 'budhgaon', 'nandre',
      'hassilefhal', 'ouednechou', 'beniisguen', 'melika',
      // Worldwide batch 59 2026-12-12 (push 137 candidate).
      'pausesti', 'vaideeni', 'slatioara', 'alunu',
      'soquel', 'aptos', 'capitola', 'freedom',
      'arag', 'haripur', 'samdoli', 'ankalkhop',
      'noumerate', 'bouhraoua', 'charouine', 'aougrout',
      // Worldwide batch 60 2026-12-12 (push 138 candidate).
      'mihaesti', 'danicei', 'golesti', 'bunesti',
      'watsonville', 'corralitos', 'laselvabeach', 'riodelmar',
      'umadi', 'dhalgaon', 'nagaj', 'sonyal',
      'tamentit', 'ksarkaddour', 'ouledsaid', 'tanezrouft',
      // Worldwide batch 61 2026-12-12 (push 139 candidate).
      'pietrari', 'barbatesti', 'costesti', 'olanu',
      'mosslanding', 'castroville', 'prunedale', 'aromas',
      'nipani', 'chikodi', 'athani', 'gokak',
      'kidal', 'gao', 'timbuktu', 'menaka',
      // Worldwide batch 62 2026-12-12 (push 140 candidate).
      'scornicesti', 'caracal', 'corabia', 'bals',
      'seaside', 'marina', 'gonzales', 'soledad',
      'dharwad', 'gadag', 'haveri', 'ranebennuru',
      'segou', 'sikasso', 'kayes', 'mopti',
      // Worldwide batch 63 2026-12-12 (push 141 candidate).
      'filiasi', 'bailesti', 'calafat', 'segarcea',
      'kingcity', 'greenfield', 'sanardo', 'bradley',
      'bagalkot', 'vijayapura', 'bidar', 'kalaburagi',
      'koutiala', 'bougouni', 'kita', 'fana',
      // Worldwide batch 64 2026-12-12 (push 142 candidate).
      'strehaia', 'vanjumare', 'orsova', 'baiadearama',
      'sanmiguel', 'pasorobles', 'atascadero', 'templeton',
      'raichur', 'yadgir', 'koppal', 'gangavathi',
      'bafoulabe', 'diema', 'nioro', 'yelimane',
      // Worldwide batch 65 2026-12-12 (push 143 candidate).
      'drobetaturnuseverin', 'caransebes', 'anina', 'oravita',
      'sanluisobispo', 'morrobay', 'pismobeach', 'arroyogrande',
      'davanagere', 'shivamogga', 'hassan', 'tumakuru',
      'bandiagara', 'djenne', 'markala', 'niono',
      // Worldwide batch 66 2026-12-12 (push 144 candidate).
      'vrsac', 'pancevo', 'zrenjanin', 'kikinda',
      'santamaria', 'nipomo', 'guadalupe', 'buellton',
      'mandya', 'ramanagara', 'chamarajanagar', 'madikeri',
      'bla', 'macina', 'koro', 'bankass',
      // Worldwide batch 67 2026-12-13 (push 145 candidate).
      'subotica', 'novisad', 'sombor', 'leskovac',
      'solvang', 'lompoc', 'groverbeach', 'santaynez',
      'mangaluru', 'udupi', 'chikkamagaluru', 'sakleshpur',
      'maradi', 'zinder', 'agadez', 'tahoua',
      // Worldwide batch 68 2026-12-13 (push 146 candidate).
      'nis', 'kragujevac', 'cacak', 'kraljevo',
      'santabarbara', 'goleta', 'carpinteria', 'ventura',
      'kannur', 'kasaragod', 'alappuzha', 'kottayam',
      'bobodioulasso', 'koudougou', 'banfora', 'ouahigouya',
      // Worldwide batch 69 2026-12-13 (push 147 candidate).
      'smederevo', 'valjevo', 'sabac', 'uzice',
      'camarillo', 'thousandoaks', 'simivalley', 'moorpark',
      'malappuram', 'manjeri', 'perinthalmanna', 'tirur',
      'kaya', 'tenkodogo', 'dedougou', 'gaoua',
      // Worldwide batch 70 2026-12-13 (push 148 candidate).
      'pirot', 'zajecar', 'vranje', 'novipazar',
      'porthueneme', 'santapaula', 'fillmore', 'ojai',
      'pathanamthitta', 'thodupuzha', 'aluva', 'chalakudy',
      'koupela', 'fadangourma', 'po', 'diapaga',
      // Worldwide batch 71 2026-12-13 (push 149 candidate).
      'jagodina', 'paracin', 'cuprija', 'pozarevac',
      'santaclarita', 'victorville', 'barstow', 'ridgecrest',
      'kalpetta', 'mananthavady', 'sultanbathery', 'nilambur',
      'dori', 'djibo', 'kongoussi', 'ziniare',
      // Worldwide batch 72 2026-12-13 (push 150 candidate).
      'loznica', 'bor', 'negotin', 'arandjelovac',
      'hesperia', 'adelanto', 'applevalley', 'tehachapi',
      'attingal', 'nedumangad', 'varkala', 'kayamkulam',
      'thies', 'kaolack', 'saintlouis', 'ziguinchor',
      // Worldwide batch 73 2026-12-13 (push 151 candidate).
      'bijeljina', 'doboj', 'prijedor', 'gradiska',
      'delano', 'wasco', 'shafter', 'porterville',
      'kottarakkara', 'punalur', 'chengannur', 'mavelikkara',
      'tambacounda', 'kolda', 'matam', 'louga',
      // Worldwide batch 74 2026-12-13 (push 152 candidate).
      'niksic', 'hercegnovi', 'tetovo', 'kumanovo',
      'tulare', 'hanford', 'lemoore', 'corcoran',
      'adoor', 'karunagappally', 'haripad', 'ambalappuzha',
      'fatick', 'kaffrine', 'kedougou', 'sedhiou',
      // Worldwide batch 75 2026-12-13 (push 153 candidate).
      'pljevlja', 'bijelopolje', 'berane', 'rozaje',
      'farmersville', 'lindsay', 'dinuba', 'reedley',
      'mavelikara', 'thiruvalla', 'changanassery', 'pandalam',
      'velingara', 'linguere', 'podor', 'richardtoll',
      // Worldwide batch 76 2026-12-13 (push 154 candidate).
      'prilep', 'strumica', 'veles', 'stip',
      'selma', 'kingsburg', 'parlier', 'orangecove',
      'ochira', 'sasthamcotta', 'kundara', 'chavara',
      'diourbel', 'bambey', 'mbacke', 'dahra',
      // Worldwide batch 77 2026-12-13 (push 155 candidate).
      'gostivar', 'kicevo', 'debar', 'struga',
      'sanger', 'fowler', 'woodlake', 'cutler',
      'kanjirappally', 'pala', 'vaikom', 'ettumanoor',
      'touba', 'mbour', 'tivaouane', 'khombole',
      // Worldwide batch 78 2026-12-13 (push 156 candidate).
      'resen', 'delcevo', 'berovo', 'vinica',
      'pixley', 'earlimart', 'ducor', 'terrabella',
      'erattupetta', 'ponkunnam', 'mundakayam', 'kumily',
      'dagana', 'bakel', 'kidira', 'bignona',
      // Worldwide batch 79 2026-12-13 (push 157 candidate).
      'kavadarci', 'gevgelija', 'negotino', 'radovis',
      'mcfarland', 'arvin', 'lamont', 'buttonwillow',
      'ranni', 'konni', 'kozhencherry', 'mallappally',
      'koungheul', 'niorodurip', 'gossas', 'foundiougne',
      // Worldwide batch 80 2026-12-13 (push 158 candidate).
      'probistip', 'kratovo', 'valandovo', 'bogdanci',
      'taft', 'maricopa', 'mckittrick', 'losthills',
      'pampady', 'manarcad', 'ayarkunnam', 'kidangoor',
      'ourossogui', 'kanel', 'ranerou', 'ndioum',
      // Worldwide batch 81 2026-12-13 (push 159 candidate).
      'krivapalanka', 'svetnikole', 'makedonskibrod', 'krusevo',
      'oildale', 'weedpatch', 'mojave', 'californiacity',
      'kaduthuruthy', 'kuravilangad', 'ramapuram', 'thalayolaparambu',
      'saraya', 'goudomp', 'bounkiling', 'koussanar',
      // Worldwide batch 82 2026-12-13 (push 160 candidate).
      'kocani', 'pehcevo', 'demirhisar', 'dojran',
      'rosamond', 'boron', 'lakeisabella', 'kernville',
      'uzhavoor', 'erumely', 'kattappana', 'adimali',
      'rufisque', 'bargny', 'joalfadiouth', 'kebemer',
      // Worldwide batch 83 2026-12-13 (push 161 candidate).
      'demirkapija', 'vasilevo', 'novoselo', 'mogila',
      'bishop', 'bigpine', 'independence', 'lonepine',
      'munnar', 'devikulam', 'nedumkandam', 'vandiperiyar',
      'sokone', 'passy', 'malemhodar', 'birkelane',
      // Worldwide batch 84 2026-12-13 (push 162 candidate).
      'rosoman', 'gradsko', 'karbinci', 'lozovo',
      'leevining', 'mammothlakes', 'bridgeport', 'junelake',
      'peerumade', 'rajakkad', 'santhanpara', 'udumbanchola',
      'goudiry', 'koumpentoum', 'medinayorofoulah', 'thilogne',
      // Worldwide batch 85 2026-12-13 (push 163 candidate).
      'bosilovo', 'konce', 'zrnovci', 'vevcani',
      'crowleylake', 'benton', 'keeler', 'olancha',
      'marayoor', 'kanthalloor', 'chinnakanal', 'painavu',
      'brikama', 'serekunda', 'farafenni', 'basse',
      // Worldwide batch 86 2026-12-13 (push 164 candidate).
      'caska', 'dolneni', 'debarca', 'plasnica',
      'tonopah', 'beatty', 'goldfield', 'hawthorne',
      'theni', 'bodinayakanur', 'cumbum', 'uthamapalayam',
      'bissau', 'gabu', 'bafata', 'cacheu',
      // Worldwide batch 87 2026-12-13 (push 165 candidate).
      'aracinovo', 'bogovinje', 'brvenica', 'ilinden',
      'ely', 'pioche', 'caliente', 'winnemucca',
      'periyakulam', 'chinnamanur', 'andipatti', 'palani',
      'buba', 'catio', 'bolama', 'farim',
      // Worldwide batch 88 2026-12-13 (push 166 candidate).
      'lipkovo', 'rankovce', 'jegunovce', 'zelino',
      'elko', 'battlemountain', 'lovelock', 'fallon',
      'kodaikanal', 'oddanchatram', 'vedasandur', 'nilakottai',
      'mansoa', 'bissora', 'canchungo', 'saodomingos',
      // Worldwide batch 89 2026-12-13 (push 167 candidate).
      'tearce', 'vrapciste', 'zelenikovo', 'petrovec',
      'fernley', 'yerington', 'dayton', 'minden',
      'batlagundu', 'usilampatti', 'melur', 'karaikudi',
      'bubaque', 'quinhamel', 'nhacra', 'pirada',
      // Worldwide batch 90 2026-12-13 (push 168 candidate).
      'sopiste', 'studenicani', 'saraj', 'krivogastani',
      'gardnerville', 'silversprings', 'pahrump', 'mesquite',
      'devakottai', 'sivaganga', 'manamadurai', 'paramakudi',
      'bambadinca', 'xitole', 'contuboel', 'sonaco',
      // Worldwide batch 91 2026-12-13 (push 169 candidate).
      'staronagoricane', 'centarzupa', 'chuchersandevo', 'cesinovooblesevo',
      'bouldercity', 'laughlin', 'westwendover', 'carlin',
      'ramanathapuram', 'rameswaram', 'aruppukkottai', 'virudhunagar',
      'bigene', 'ingore', 'quebo', 'cacine',
      // Worldwide batch 92 2026-12-13 (push 170 candidate).
      'makedonskakamenica', 'karpos', 'aerodrom', 'butel',
      'wells', 'jackpot', 'owyhee', 'mcdermitt',
      'sattur', 'kovilpatti', 'rajapalayam', 'sankarankovil',
      'bedanda', 'empada', 'tite', 'fulacunda',
      // Worldwide batch 93 2026-12-13 (push 171 candidate).
      'gazibaba', 'gjorcepetrov', 'kiselavoda', 'sutoorizari',
      'eureka', 'denio', 'gerlach', 'gabbs',
      'tenkasi', 'thoothukudi', 'nagercoil', 'kanyakumari',
      'bula', 'mansaba', 'pitche', 'varela',
      // Worldwide batch 94 2026-12-13 (push 172 candidate).
      'centar', 'chair', 'radovish', 'kochani',
      'searchlight', 'goodsprings', 'indiansprings', 'amargosavalley',
      'marthandam', 'kulasekharam', 'kuzhithurai', 'colachel',
      'safim', 'prabis', 'cosse', 'encheia',
      // Worldwide batch 95 2026-12-13 (push 173 candidate).
      'drugovo', 'mavrovo', 'zajas', 'durres',
      'alamo', 'bluediamond', 'jean', 'overton',
      'thuckalay', 'karungal', 'suchindram', 'aralvaimozhi',
      'kindia', 'labe', 'mamou', 'kankan',
      // Worldwide batch 96 2026-12-13 (push 174 candidate).
      'shkoder', 'vlore', 'elbasan', 'korce',
      'logandale', 'moapa', 'panaca', 'rachel',
      'thiruvattar', 'palliyadi', 'eraniel', 'kottaram',
      'nzerekore', 'gueckedou', 'macenta', 'kissidougou',
      // Worldwide batch 97 2026-12-13 (push 175 candidate).
      'fier', 'berat', 'lushnje', 'pogradec',
      'mina', 'schurz', 'primm', 'sandyvalley',
      'boothapandi', 'thovalai', 'agastheeswaram', 'rajakkamangalam',
      'faranah', 'dabola', 'dinguiraye', 'siguiri',
      // Worldwide batch 98 2026-12-13 (push 176 candidate).
      'gjirokaster', 'sarande', 'kavaje', 'lezhe',
      'goldpoint', 'silverpeak', 'dyer', 'crescentvalley',
      'ambasamudram', 'cheranmahadevi', 'kalakkad', 'valliyur',
      'kouroussa', 'kerouane', 'beyla', 'lola',
      // Worldwide batch 99 2026-12-13 (push 177 candidate).
      'kukes', 'peshkopi', 'kruje', 'permet',
      'duckwater', 'roundmountain', 'baker', 'lund',
      'nanguneri', 'radhapuram', 'thisayanvilai', 'panagudi',
      'boke', 'fria', 'pita', 'dalaba',
      // Worldwide batch 100 2026-12-13 (push 178 candidate).
      'gramsh', 'librazhd', 'bulqize', 'burrel',
      'nixon', 'wadsworth', 'stagecoach', 'virginiacity',
      'alangulam', 'pavoorchatram', 'surandai', 'kadayam',
      'koubia', 'lelouma', 'tougue', 'gaoual',
      // Worldwide batch 101 2026-12-13 (push 179 candidate).
      'rreshen', 'lac', 'cerrik', 'divjake',
      'empire', 'imlay', 'golconda', 'beowawe',
      'shenkottai', 'kadayanallur', 'puliyangudi', 'vasudevanallur',
      'forecariah', 'coyah', 'dubreka', 'boffa',
      // Worldwide batch 102 2026-12-13 (push 180 candidate).
      'fushekruje', 'mamurras', 'rubik', 'puke',
      'mcgill', 'ruth', 'cherrycreek', 'jarbidge',
      'alwarthirunagari', 'srivaikuntam', 'sathankulam', 'udangudi',
      'telimele', 'koundara', 'sangaredi', 'kamsar',
      // Worldwide batch 103 2026-12-13 (push 181 candidate).
      'bajramcurri', 'kelcyre', 'tepelene', 'himara',
      'paradisevalley', 'orovada', 'montello', 'tuscarora',
      'kayathar', 'ottapidaram', 'vilathikulam', 'ettayapuram',
      'yomou', 'mandiana', 'bissikrima', 'timbo',
      // Worldwide batch 104 2026-12-13 (push 182 candidate).
      'delvine', 'konispol', 'erseke', 'bilisht',
      'manhattan', 'ione', 'currant', 'hiko',
      'tiruchendur', 'kayalpattinam', 'manur', 'melapalayam',
      'mali', 'sinko', 'kolaboui', 'benty',
      // Worldwide batch 105 2026-12-13 (push 183 candidate).
      'patos', 'ballsh', 'selenice', 'orikum',
      'warmsprings', 'luning', 'ashsprings', 'coaldale',
      'palayamkottai', 'vikramasingapuram', 'kallidaikurichi', 'courtallam',
      'poredaka', 'timbimadina', 'kintinian', 'seredou',
      // Worldwide batch 106 2026-12-13 (push 184 candidate).
      'roskovec', 'kucove', 'polican', 'maliq',
      'moundhouse', 'verdi', 'dunphy', 'valmy',
      'eral', 'arumuganeri', 'nazareth', 'kulasekarapattinam',
      'diecke', 'norassoba', 'doko', 'tanene',
      // Worldwide batch 107 2026-12-13 (push 185 candidate).
      'dropull', 'finiq', 'klos', 'libohove',
      'silvercity', 'zephyrcove', 'glenbrook', 'inclinevillage',
      'srivilliputhur', 'watrap', 'kariapatti', 'tiruchuli',
      'kenema', 'makeni', 'koidu', 'kambia',
      // Worldwide batch 108 2026-12-13 (push 186 candidate).
      'peqin', 'rrogozhine', 'shijak', 'vore',
      'stateline', 'crystalbay', 'topazlake', 'bunkerville',
      'sivakasi', 'vembakottai', 'narikudi', 'mallankinaru',
      'kabala', 'magburaka', 'portloko', 'moyamba',
      // Worldwide batch 109 2026-12-13 (push 187 candidate).
      'kamze', 'koplik', 'krume', 'fushearrez',
      'mountcharleston', 'coldcreek', 'nelson', 'calnevari',
      'thirumangalam', 'vadipatti', 'alanganallur', 'sholavandan',
      'kailahun', 'pujehun', 'bonthe', 'waterloo',
      // Worldwide batch 110 2026-12-13 (push 188 candidate).
      'prrenjas', 'belsh', 'corovode', 'vauidejes',
      'smith', 'mountaincity', 'lamoille', 'springcreek',
      'peraiyur', 'elumalai', 'kallupatti', 'kottampatti',
      'bo', 'lunsar', 'segbwema', 'kamakwie',
      // Worldwide batch 111 2026-12-13 (push 189 candidate).
      'shengjin', 'velipoje', 'ksamil', 'dhermi',
      'sutcliffe', 'hazen', 'osino', 'deeth',
      'sedapatti', 'chekkanurani', 'othakadai', 'thiruparankundram',
      'tongo', 'daru', 'pendembu', 'blama',
      // Worldwide batch 112 2026-12-13 (push 190 candidate).
      'theth', 'valbone', 'koman', 'milot',
      'halleck', 'jiggs', 'midas', 'ryepatch',
      'samayanallur', 'paravai', 'vilangudi', 'anaiyur',
      'masiaka', 'rokupr', 'bumbuna', 'bendugu',
      // Worldwide batch 113 2026-12-13 (push 191 candidate).
      'golem', 'borsh', 'qeparo', 'lukove',
      'rubyvalley', 'currie', 'oasis', 'lucin',
      'karungalakudi', 'avaniyapuram', 'uthangudi', 'vandiyur',
      'yengema', 'panguma', 'koindu', 'buedu',
      // Worldwide batch 114 2026-12-13 (push 192 candidate).
      'uravajgurore', 'memaliaj', 'lazarat', 'jorgucat',
      'kanab', 'panguitch', 'beaver', 'escalante',
      'dindigul', 'natham', 'chinnalapatti', 'athoor',
      'mattrujong', 'taiama', 'njala', 'zimmi',
      // Worldwide batch 115 2026-12-13 (push 193 candidate).
      'leskovik', 'kurbnesh', 'ulez', 'fierze',
      'tropic', 'henrieville', 'cannonville', 'torrey',
      'gujiliamparai', 'vadamadurai', 'reddiarchatram', 'sanarpatty',
      'joru', 'mobai', 'hastings', 'goderich',
      // Worldwide batch 116 2026-12-13 (push 194 candidate).
      'palase', 'vermosh', 'tamare', 'vuno',
      'bicknell', 'lyman', 'teasdale', 'hanksville',
      'thoppampatti', 'eriodu', 'thadicombu', 'keeranur',
      'falaba', 'koinadugu', 'gbinti', 'mambolo',
      // Worldwide batch 117 2026-12-13 (push 195 candidate).
      'piqeras', 'spille', 'karavasta', 'zvernec',
      'caineville', 'notom', 'bullfrog', 'ticaboo',
      'sembatti', 'ayyalur', 'sithayankottai', 'silvarpatti',
      'yonibana', 'songo', 'newton', 'bumpe',
      // Worldwide batch 118 2026-12-13 (push 196 candidate).
      'portopalermo', 'drymades', 'jale', 'livadh',
      'antimony', 'koosharem', 'circleville', 'marysvale',
      'begampur', 'chettinaickenpatti', 'kallimandayam', 'panjampatti',
      'rotifunk', 'shenge', 'sumbuya', 'tihun',
      // Worldwide batch 119 2026-12-13 (push 197 candidate).
      'himare', 'pilur', 'vranisht', 'kudhes',
      'loa', 'junction', 'grover', 'boulder',
      'sempatti', 'ayakudi', 'thandikudi', 'pannaikadu',
      'gbangbatok', 'koribondo', 'potoru', 'sulima',
      // Worldwide batch 120 2026-12-13 (push 198 candidate).
      'butrint', 'seman', 'apollonia', 'dimal',
      'orderville', 'alton', 'brycecanyon', 'parowan',
      'pachalur', 'mannavanur', 'poombarai', 'vilpatti',
      'sefadu', 'nimikoro', 'tankoro', 'gbense',
      // Worldwide batch 121 2026-12-13 (push 199 candidate).
      'shiroke', 'zogaj', 'tropoje', 'kashar',
      'hatch', 'mountcarmel', 'springdale', 'laverkin',
      'sirumalai', 'perumalmalai', 'gundupatti', 'poolathur',
      'sandor', 'kamara', 'mafindor', 'gbane',
      // Worldwide batch 122 2026-12-13 (push 200 candidate).
      'bushat', 'dajc', 'kallmet', 'thumane',
      'enterprise', 'toquerville', 'virgin', 'rockville',
      'shanarpatti', 'ammayanaickanur', 'vathalagundu', 'pattiveeranpatti',
      'binkolo', 'fadugu', 'alikalia', 'kamalo',
      // Worldwide batch 123 2026-12-13 (push 201 candidate).
      'sukth', 'maminas', 'rrashbull', 'xhafzotaj',
      'ivins', 'gunlock', 'veyo', 'newharmony',
      'neikarapatti', 'balasamudram', 'kanakkanpatti', 'chatrapatti',
      'yifin', 'musaia', 'krubola', 'gbendembu',
      // Worldwide batch 124 2026-12-13 (push 202 candidate).
      'manze', 'ndroq', 'peze', 'petrele',
      'central', 'pinevalley', 'dammeronvalley', 'harrisburg',
      'kookal', 'kavunji', 'kilavarai', 'poondi',
      'batkanu', 'mabonto', 'makali', 'yele',
      // Worldwide batch 125 2026-12-14 (push 203 candidate).
      'berzhite', 'baldushk', 'farke', 'shengjergj',
      'brookside', 'shivwits', 'pintura', 'andersonjunction',
      'pethuparai', 'perumparai', 'attuvampatti', 'vellagavi',
      'matotoka', 'rokonta', 'mongo', 'masingbi',
      // Worldwide batch 126 2026-12-14 (push 204 candidate).
      'krrabe', 'mullet', 'linze', 'preze',
      'motoqua', 'diamondvalley', 'winchesterhills', 'snowcanyon',
      'adalur', 'pandrimalai', 'adukkam', 'kanalkadu',
      'mapaki', 'foredugu', 'gbalamuya', 'kagbere',
      // Worldwide batch 127 2026-12-14 (push 205 candidate).
      'marikaj', 'rinas', 'patok', 'fushekuqe',
      'cedarcity', 'enoch', 'brianhead', 'duckcreekvillage',
      'berijam', 'pallangi', 'kukkal', 'vaigaidam',
      'kukuna', 'kassirie', 'barmoi', 'rogbere',
      // Worldwide batch 128 2026-12-14 (push 206 candidate).
      'tale', 'shenkoll', 'gjader', 'torovice',
      'summit', 'paragonah', 'kanarraville', 'modena',
      'thadiyankudisai', 'narikkalpatti',
      'sevugampatti', 'kamatchipuram',
      'mano', 'gbondapi', 'bradford', 'ribbi',
      // Worldwide batch 129 2026-12-14 (push 207 candidate).
      'zejmen', 'blinisht', 'rrile', 'ungrej',
      'beryl', 'minersville', 'hamblin', 'bloomington',
      'agaram', 'ayyampalayam',
      'boothipuram', 'kambam',
      'senehun', 'baoma', 'gerihun', 'bandajuma',
      // Worldwide batch 130 2026-12-14 (push 208 candidate).
      'barbullush', 'balldren', 'kolsh', 'tresh',
      'milford', 'greenville', 'delta', 'hinckley',
      'gudalur', 'devadanapatti',
      'veerapandi', 'allinagaram',
      'boajibu', 'bunumbu', 'gorahun', 'jojoima',
      // Worldwide batch 131 2026-12-14 (push 209 candidate).
      'dardhe', 'voskopoje', 'boboshtice', 'bulgarec',
      'oakcity', 'leamington', 'lynndyl', 'holden',
      'markayankottai', 'kadamalaikundu',
      'mayiladumparai', 'varusanadu',
      'hangha', 'largo', 'sembehun', 'nongowa',
      // Worldwide batch 132 2026-12-14 (push 210 candidate).
      'drenove', 'vithkuq', 'mollas', 'qatrom',
      'scipio', 'deseret', 'kanosh', 'meadow',
      'thevaram', 'kuchanur',
      'rayappanpatti', 'hanumanthanpatti',
      'sewafe', 'tombo', 'sinkunia', 'bafodia',
      // Worldwide batch 133 2026-12-14 (push 211 candidate).
      'ulze', 'shkopet', 'kacinar', 'orosh',
      'nephi', 'mona', 'goshen', 'santaquin',
      'kombai', 'pannaipuram',
      'uthamapuram', 'kamayagoundanpatti',
      'kamabai', 'panlap', 'makump', 'royanka',
      // Worldwide batch 134 2026-12-14 (push 212 candidate).
      'lepushe', 'selce', 'grabom', 'dedaj',
      'payson', 'spanishfork',
      'woodlandhills', 'elkridge',
      'surulipatti', 'odaipatti',
      'kandamanur', 'melachokkanathapuram',
      'grafton', 'kossoh', 'kissy', 'calaba',
      // Worldwide batch 135 2026-12-14 (push 213 candidate).
      'boga', 'razem', 'vukel', 'nikc',
      'genola', 'elberta',
      'benjamin', 'lakeshore',
      'lakshmipuram', 'silamalai',
      'rajadhani', 'endapuli',
      'kent', 'tokeh', 'lakka', 'sussex',
      // Worldwide batch 136 2026-12-14 (push 214 candidate).
      'broje', 'rrapshe', 'hoti', 'ducaj',
      'mapleton', 'springville',
      'palmyra', 'springlake',
      'kottur', 'sankarapuram',
      'pottipuram', 'seepalakottai',
      'hamilton', 'regent',
      'gloucester', 'wilberforce',
      // Worldwide batch 137 2026-12-14 (push 215 candidate).
      'shkrel', 'kastrat', 'bushkash', 'qerret',
      'provo', 'orem', 'lindon',
      'pleasantgrove', 'ammapatti',
      'azhagapuri', 'bomminaickanpatti',
      'dombuchery', 'lumley',
      'congotown', 'murraytown',
      'adonkia',
      // Worldwide batch 138 2026-12-14 (push 216 candidate).
      'fishta', 'hajmel', 'nenshat', 'pistull',
      'americanfork', 'lehi',
      'saratogasprings', 'eaglemountain',
      'poomalaikundu', 'seelayampatti',
      'thappukundu', 'venkatachalapuram',
      'hillstation', 'tengbehtown',
      'kingtom', 'brookfields',
      // Worldwide batch 139 2026-12-14 (push 217 candidate).
      'trush', 'balldre', 'krajn', 'manati',
      'highland', 'alpine',
      'cedarhills', 'bluffdale',
      'koduvilarpatti', 'kailasapatti',
      'govindanagaram', 'unjampatti',
      'bathurst', 'clinetown',
      'ferryjunction', 'portee',
      // Worldwide batch 140 2026-12-14 (push 218 candidate).
      'berdice', 'oblika', 'anaemalit', 'skuraj',
      'draper', 'riverton',
      'herriman', 'southjordan',
      'erasakkanaickanur', 'appipatti',
      'alagapuri', 'vellaimalaipatti',
      'fourahbay', 'rokupa',
      'jui', 'allentown',
      // Worldwide batch 141 2026-12-14 (push 219 candidate).
      'stajke', 'melgushe', 'juban', 'kthelle',
      'westjordan',
      'cottonwoodheights',
      'taylorsville', 'midvale',
      'vadapudupatti',
      'muthuthevanpatti',
      'jangalpatti',
      'thangammalpuram',
      'yiffin', 'rokel',
      'heremakono', 'fintonia',
      // Worldwide batch 142 2026-12-14 (push 220 candidate).
      'kamza', 'bathore', 'paskuqan', 'kruma',
      'holladay',
      'southsaltlake',
      'millcreek', 'kearns',
      'palanichettipatti',
      'ganguvarpatti',
      'jeyamangalam',
      'kallipatti',
      'mongobendugu', 'kurru',
      'kondembaia', 'yogomaia',
      // Worldwide batch 143 2026-12-14 (push 221 candidate).
      'fajze', 'golaj', 'helshan', 'vlahna',
      'magna',
      'westvalleycity',
      'murray', 'sandy',
      'kodangipatti',
      'bommayagoundanpatti',
      'erumalainaickenpatti',
      'kullappagoundanpatti',
      'kurubonla', 'serekolia',
      'kambaia', 'dunkan',
      // Worldwide batch 144 2026-12-14 (push 222 candidate).
      'lekbibaj', 'margegaj', 'bujan', 'bytyc',
      'bountiful',
      'centerville',
      'farmington', 'kaysville',
      'gullapuram',
      'melmangalam',
      'kanniservaipatti',
      'vadugapatti',
      'diang', 'nieni',
      'kasunko', 'sengbe',
      // Worldwide batch 145 2026-12-14 (push 223 candidate).
      'bicaj', 'shishtavec',
      'topojan', 'zapod',
      'syracuse', 'layton',
      'clearfield', 'clinton',
      'mottanuthu',
      'theppampatti', 'kunnur',
      'uppukottai', 'magbema',
      'masungbala', 'samu',
      'dixon',
      // Worldwide batch 146 2026-12-14 (push 224 candidate).
      'gjegjan', 'shtiqen',
      'mamez', 'surroj',
      'sunset', 'riverdale',
      'southogden', 'ogden',
      'myladumparai',
      'tsubbulapuram',
      'veppampatti', 'aundipatti',
      'kychom', 'kasiri',
      'tawuya', 'bamoi',
      // Worldwide batch 147 2026-12-14 (push 225 candidate).
      'bushtrice', 'ujmisht',
      'kalis', 'bardhoc',
      'northogden', 'pleasantview',
      'harrisville', 'farrwest',
      'ammachiyapuram',
      'ethakovil',
      'sillamarathupatti', 'duraisamypuram',
      'kumala', 'kamasondo',
      'sanda', 'tonkolimba',
      // Worldwide batch 148 2026-12-14 (push 226 candidate).
      'orgjost', 'borje',
      'novosej', 'pakisht',
      'westhaven', 'hooper',
      'plaincity', 'southweber',
      'palakombai',
      'kottagudi',
      'maniakaranpatti', 'anumanthanpatti',
      'lungi', 'pepel',
      'maforki', 'kaffubullom',
      // Worldwide batch 149 2026-12-14 (push 227 candidate).
      'malzi', 'grykecaje',
      'shkinak', 'turaj',
      'westpoint',
      'marriottslaterville',
      'washingtonterrace', 'uintah',
      'kamarajapuram',
      'samathuvapuram',
      'velayuthapuram',
      'thirumalapuram',
      'lokomasama', 'marampa',
      'masimera', 'tinkatupa',
      // Worldwide batch 150 2026-12-14 (push 228 candidate).
      'arren', 'terthore',
      'gjinaj', 'maqellare',
      'eden', 'liberty',
      'morgan',
      'mountaingreen',
      'chinnaovulapuram',
      'melapatti',
      'kumbakarai', 'vaigai',
      'dibia', 'koya',
      'sellalimba', 'biriwa',
      // Worldwide batch 151 2026-12-14 (push 229 candidate).
      'fushecidhen',
      'kalaedodes',
      'kastriot', 'lure',
      'croydon', 'peterson',
      'richville',
      'stoddard',
      'anaikaraipatti',
      'athangaraipatti',
      'ayyampatti',
      'gopalapuram',
      'bombalishebora',
      'gbantikamaranka',
      'gbendembungowahun',
      'libeisaygahun',
      // Worldwide batch 152 2026-12-14 (push 230 candidate).
      'muhurr',
      'sllove',
      'luzni',
      'melan',
      'henefer',
      'echo',
      'coalville',
      'wanship',
      'thanneerpandal',
      'ayyanarkulam',
      'kariyampatti',
      'kuppampatti',
      'kholifa',
      'rowalla',
      'gbokobana',
      'mabole',
      // Worldwide batch 153 2026-12-14 (push 231 candidate).
      'tomin',
      'arras',
      'selishte',
      'zalldardhe',
      'parkcity',
      'hebercity',
      'midway',
      'charleston',
      'balakombai',
      'royappanpatti',
      'kurangani',
      'sivalingapuram',
      'kafesimiria',
      'kunike',
      'sambaia',
      'tane',
      // Worldwide batch 154 2026-12-14 (push 232 candidate).
      'shupenze',
      'zerqan',
      'martanesh',
      'ostren',
      'kamas',
      'oakley',
      'francis',
      'woodland',
      'megamalai',
      'vallalnathi',
      'periyapatti',
      'koodalur',
      'dodo',
      'kanduleppiama',
      'njaluahun',
      'smallbo',
      // Worldwide batch 155 2026-12-14 (push 233 candidate).
      'gjorice',
      'homesh',
      'fushebulqize',
      'sllatine',
      'wallsburg',
      'daniel',
      'interlaken',
      'hideout',
      'sankaranpatti',
      'kallapuram',
      'muthulingapuram',
      'kondamanaickenpatti',
      'tunkia',
      'lowerbambara',
      'goramamende',
      'malegohun',
      // Worldwide batch 156 2026-12-14 (push 234 candidate).
      'xiber',
      'suc',
      'gurre',
      'baz',
      'logan',
      'smithfield',
      'hyrum',
      'providence',
      'kalaiyarkoil',
      'ilayangudi',
      'singampunari',
      'thiruppuvanam',
      'gaura',
      'langrama',
      'niawa',
      'nomo',
      // Worldwide batch 157 2026-12-14 (push 235 candidate).
      'derjan',
      'macukull',
      'lis',
      'shoshaj',
      'northlogan',
      'riverheights',
      'wellsville',
      'mendon',
      'thirukoshtiyur',
      'kanadukathan',
      'pallathur',
      'kottaiyur',
      'luawa',
      'mandu',
      'pejewest',
      'yawei',
      // Worldwide batch 158 2026-12-14 (push 236 candidate).
      'zallrec',
      'gjuras',
      'radomire',
      'kovashice',
      'clarkston',
      'trenton',
      'amalga',
      'hydepark',
      'sakkottai',
      'kandanur',
      'puduvayal',
      'okkur',
      'kangama',
      'jawie',
      'kissiteng',
      'kissikama',
      // Worldwide batch 159 2026-12-14 (push 237 candidate).
      'shushice',
      'gjinar',
      'labinot',
      'funar',
      'avon',
      'nibley',
      'millville',
      'mantua',
      'thirupathur',
      'kannangudi',
      'keelasevalpatti',
      'salaigramam',
      'motema',
      'tombodu',
      'jaiama',
      'kayima',
      // Worldwide batch 160 2026-12-14 (push 238 candidate).
      'gracen',
      'shirgjan',
      'bradashesh',
      'vidhas',
      'benson',
      'cove',
      'lewiston',
      'cornish',
      'nattarasankottai',
      'ariyakudi',
      'nerkuppai',
      'poolankurichi',
      'fiama',
      'goramakono',
      'soa',
      'nimiyama',
      // Worldwide batch 161 2026-12-14 (push 239 candidate).
      'hotolisht',
      'qukes',
      'stravaj',
      'polis',
      'tremonton',
      'bearrivercity',
      'corinne',
      'brighamcity',
      'kallal',
      'spudur',
      'kundrakudi',
      'pillayarpatti',
      'lei',
      'toli',
      'dea',
      'jahn',
      // Worldwide batch 162 2026-12-14 (push 240 candidate).
      'rrapun',
      'spathar',
      'zdrajsh',
      'dorez',
      'perry',
      'willard',
      'honeyville',
      'fielding',
      'vairavanpatti',
      'kandaramanickam',
      'arasanoor',
      'satharasankottai',
      'baima',
      'gbalahun',
      'jorhun',
      'nyandehun',
      // Worldwide batch 163 2026-12-14 (push 241 candidate).
      'kodovjat',
      'tunje',
      'pishaj',
      'velcan',
      'deweyville',
      'bothwell',
      'elwood',
      'thatcher',
      'nachandupatti',
      'thiruvegampathu',
      'kalanivasal',
      'sakkudi',
      'penguia',
      'giehun',
      'kpetema',
      'dia',
      // Worldwide batch 164 2026-12-14 (push 242 candidate).
      'skenderbegas',
      'tervol',
      'kukur',
      'porocan',
      'portage',
      'howell',
      'snowville',
      'parkvalley',
      'madagupatti',
      'vayalogam',
      'keelapoongudi',
      'panangudi',
      'malema',
      'kpeje',
      'kissitongi',
      'upperbambara',
      // Worldwide batch 165 2026-12-14 (push 243 candidate).
      'holte',
      'gribe',
      'kalaje',
      'snosem',
      'rosette',
      'yost',
      'grousecreek',
      'promontory',
      'athangudi',
      'sembanoor',
      'karisalkulam',
      'paganeri',
      'simbaru',
      'wandor',
      'pejebongre',
      'kissibendu',
      // Worldwide batch 166 2026-12-14 (push 244 candidate).
      'kushove',
      'lenie',
      'sojnik',
      'grabove',
      'kelton',
      'hanselvalley',
      'curlew',
      'raftriver',
      'thiruvadanai',
      'kamuthi',
      'mudukulathur',
      'abiramam',
      'levuma',
      'mokonde',
      'sahn',
      'malen',
      // Worldwide batch 167 2026-12-14 (push 245 candidate).
      'bersnik',
      'holtas',
      'kabash',
      'mashan',
      'petersboro',
      'youngward',
      'bluecreek',
      'collinston',
      'mandapam',
      'kilakarai',
      'erwadi',
      'sayalkudi',
      'gendema',
      'massam',
      'barri',
      'makpele',
      // Worldwide batch 168 2026-12-14 (push 246 candidate).
      'sult',
      'gjergjan',
      'paper',
      'tregan',
      'penrose',
      'beaverdam',
      'washakie',
      'randolph',
      'kadaladi',
      'bogalur',
      'nainarkoil',
      'rajasingamangalam',
      'gallinesperi',
      'kpaka',
      'manosakrim',
      'pangakrim',
      // Worldwide batch 169 2026-12-14 (push 247 candidate).
      'karine',
      'perparim',
      'pajove',
      'sheze',
      'laketown',
      'gardencity',
      'woodruff',
      'hoytsville',
      'thiruppullani',
      'uchippuli',
      'devipattinam',
      'thondi',
      'fairo',
      'gobaru',
      'saama',
      'kpangakabonde',
      // Worldwide batch 170 2026-12-14 (push 248 candidate).
      'bubullime',
      'remas',
      'grabian',
      'mbrostar',
      'peoa',
      'rockport',
      'taggart',
      'devilsslide',
      'perungulam',
      'pamban',
      'dhanushkodi',
      'ariyaman',
      'imperi',
      'moribatown',
      'gbamgbama',
      'gondama',
      // Worldwide batch 171 2026-12-14 (push 249 candidate).
      'levan',
      'cakran',
      'frakull',
      'zhupan',
      'milton',
      'eastcanyon',
      'lostcreek',
      'causey',
      'thangachimadam',
      'panaikulam',
      'vedalai',
      'chittarkottai',
      'bendu',
      'cha',
      'dema',
      'ngelehun',
      // Worldwide batch 172 2026-12-14 (push 250 candidate).
      'hekal',
      'aranitas',
      'fratar',
      'dukas',
      'roy',
      'taylor',
      'marriott',
      'warren',
      'regunathapuram',
      'kalimankundu',
      'ariyankundu',
      'puthumadam',
      'gbap',
      'mabang',
      'bauya',
      'gbangbatoke',
      // Worldwide batch 173 2026-12-14 (push 251 candidate).
      'ballaban',
      'krahes',
      'sevaster',
      'vllahine',
      'woodscross',
      'northsaltlake',
      'fruitheights',
      'westbountiful',
      'narippaiyur',
      'valinokkam',
      'sikkal',
      'melakidaram',
      'kagboro',
      'fakunya',
      'kori',
      'kamajei',
      // Worldwide batch 174 2026-12-14 (push 252 candidate).
      'armen',
      'panaja',
      'dushkarak',
      'bestrove',
      'solitude',
      'snowbird',
      'emigrationcanyon',
      'parleyscanyon',
      'periyapattinam',
      'alagankulam',
      'emaneswaram',
      'rsmangalam',
      'dasse',
      'bagruwa',
      'kaiyamba',
      'kowa',
      // Worldwide batch 175 2026-12-14 (push 253 candidate).
      'novosele',
      'toshkez',
      'ferras',
      'vajze',
      'alta',
      'bigcottonwood',
      'littlecottonwood',
      'silverfork',
      'keelakarai',
      'solandur',
      'thinaikulam',
      'kanjirankudi',
      'yargoi',
      'sogbini',
      'kpandakemoh',
      'nongobabullom',
      // Worldwide batch 176 2026-12-14 (push 254 candidate).
      'radhime',
      'tragjas',
      'dukat',
      'llogara',
      'tooele',
      'grantsville',
      'rushvalley',
      'vernon',
      'uthirakosamangai',
      'peruvayal',
      'pottagavayal',
      'nambuthalai',
      'tormabum',
      'gbonge',
      'jong',
      'bum',
      // Worldwide batch 177 2026-12-14 (push 255 candidate).
      'xarre',
      'nivice',
      'aliko',
      'livadhja',
      'ophir',
      'dugway',
      'faust',
      'lofgreen',
      'kulasekharapatnam',
      'pragasapuram',
      'authoor',
      'seydunganallur',
      'serabu',
      'mattru',
      'gbangbaia',
      'tikonko',
      // Worldwide batch 178 2026-12-14 (push 256 candidate).
      'mesopotam',
      'vrine',
      'mursi',
      'bistrice',
      'callao',
      'troutcreek',
      'gandy',
      'ibapah',
      'sawyerpuram',
      'maniyachi',
      'kadambur',
      'pudur',
      'baomahun',
      'mongere',
      'mokelle',
      'kpetewoma',
      // Worldwide batch 179 2026-12-14 (push 257 candidate).
      'krane',
      'dermish',
      'pandalejmon',
      'metoq',
      'goldhill',
      'partoun',
      'delle',
      'knolls',
      'vembar',
      'vaippar',
      'tharuvaikulam',
      'pattinamarudur',
      'jimmi',
      'lugbu',
      'solima',
      'yonni',
      // Worldwide batch 180 2026-12-14 (push 258 candidate).
      'dhoksat',
      'erind',
      'antigonea',
      'labove',
      'wendover',
      'eskdale',
      'garrison',
      'terra',
      'periyathalai',
      'keelavaippar',
      'melavaippar',
      'kulathur',
      'kakua',
      'badjia',
      'bagbwe',
      'gbo',
      // Worldwide batch 181 2026-12-14 (push 259 candidate).
      'picar',
      'kardhiq',
      'skrapar',
      'frasher',
      'sutherland',
      'sugarville',
      'abraham',
      'flowell',
      'karungulam',
      'mukkani',
      'athur',
      'kurumbur',
      'selenga',
      'wonde',
      'valunia',
      'banta',
    ]) {
      const res = await callHandler(handler, {
        url: `/windy?region=${key}`,
        method: 'GET',
      });
      assert.equal(res.status, 200, key);
      assert.equal(res.body.region, key);
      const { lat, lon, radius } = WINDY_REGIONS[key];
      assert.ok(
        seenUrl.includes(`nearby=${lat},${lon},${radius}`),
        `${key} nearby URL`,
      );
      assert.ok(!JSON.stringify(res.body).includes('test-key'), key);
    }
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});

test('webcams provider rejects invalid offsets with 400 invalid_offset', async () => {
  const handler = captureHandler();
  for (const bad of ['-1', '1.5', 'abc', '10001']) {
    const res = await callHandler(handler, {
      url: `/windy?region=london&offset=${bad}`,
      method: 'GET',
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'invalid_offset');
  }
});

test('webcams provider pages with offset and reports nextOffset', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  let seenUrl = null;
  globalThis.fetch = async (url) => {
    seenUrl = String(url);
    // Windy returns an empty list past the total; the stub does the same.
    const offset = Number(new URL(seenUrl).searchParams.get('offset') ?? 0);
    return {
      ok: true,
      json: async () =>
        offset >= CANNED.total ? { ...CANNED, webcams: [] } : CANNED,
    };
  };
  try {
    // Mid-list page: offset 50 of total 873 -> next page is 100.
    const page = await callHandler(handler, {
      url: '/windy?region=london&offset=50',
      method: 'GET',
    });
    assert.equal(page.status, 200);
    assert.equal(page.body.offset, 50);
    assert.equal(page.body.nextOffset, 100);
    assert.ok(seenUrl.includes('offset=50'));
    // Last page: offset 850 + 50 >= 873 -> no further page.
    const last = await callHandler(handler, {
      url: '/windy?region=london&offset=850',
      method: 'GET',
    });
    assert.equal(last.status, 200);
    assert.equal(last.body.offset, 850);
    assert.equal(last.body.nextOffset, null);
    // Past the total: an empty page, still no further page.
    const past = await callHandler(handler, {
      url: '/windy?region=london&offset=900',
      method: 'GET',
    });
    assert.equal(past.status, 200);
    assert.equal(past.body.offset, 900);
    assert.equal(past.body.nextOffset, null);
    assert.deepEqual(past.body.cameras, []);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});

test('webcams provider returns 503 when Windy answers with an error', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  globalThis.fetch = async () => ({ ok: false, status: 429 });
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=reading',
      method: 'GET',
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'windy_unavailable');
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});
