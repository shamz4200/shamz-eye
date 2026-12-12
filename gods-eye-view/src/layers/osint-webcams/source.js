/** Fetch the curated public-webcam list (cached by the provider). */
export function createOsintWebcamsSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getCameras({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/webcams', { signal });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !Array.isArray(payload?.cameras)) {
        throw new Error('Public webcams unavailable');
      }
      return payload;
    },

    /**
     * Fetch fresh Windy cameras for one region (the UK set —
     * london, reading, birmingham, manchester, leeds, liverpool,
     * sheffield, newcastle, nottingham, leicester, bristol,
     * cardiff, edinburgh, glasgow, aberdeen, belfast,
     * southampton, brighton, oxford, cambridge, york, exeter,
     * plymouth, swansea, norwich, coventry, inverness, dundee,
     * derry — plus paris,
     * berlin, amsterdam, newyork, losangeles, toronto, tokyo,
     * sydney, singapore, dubai, madrid, rome, dublin, vienna,
     * prague, warsaw, chicago, miami, mexicocity, saopaulo,
     * seoul, hongkong, bangkok, melbourne, cairo, capetown,
     * lisbon, stockholm, copenhagen, athens, sanfrancisco,
     * vancouver, buenosaires, lima, osaka, mumbai, delhi,
     * auckland, istanbul, johannesburg, nairobi, riyadh,
     * brussels, zurich, oslo, helsinki, montreal, bogota,
     * santiago, atlanta, perth, brisbane, kualalumpur,
     * jakarta, doha, kuwaitcity, accra, casablanca,
     * barcelona, munich, milan, hamburg, houston, seattle,
     * boston, denver, adelaide, hanoi, manila, taipei,
     * algiers, tunis, dakar, luanda,
     * budapest, bucharest, sofia, reykjavik, dallas, phoenix,
     * lasvegas, riodejaneiro, beijing, shanghai, bangalore,
     * karachi, lagos, addisababa, muscat, beirut,
     * zagreb, belgrade, bratislava, riga, washington, sandiego,
     * calgary, panamacity, chennai, hyderabad, guangzhou,
     * christchurch, amman, ankara, daressalaam, maputo,
     * vilnius, ljubljana, naples, porto, ottawa, nashville,
     * guadalajara, montevideo, shenzhen, kolkata, nagoya,
     * wellington, jeddah, kampala, lusaka, harare,
     * sarajevo, skopje, tirana, valletta, portland, edmonton,
     * havana, quito, ahmedabad, pune, canberra, kathmandu,
     * manama, abidjan, kigali, windhoek,
     * podgorica, chisinau, krakow, valencia, minneapolis, detroit,
     * winnipeg, medellin, colombo, dhaka, kyoto, busan,
     * marrakech, alexandria, kinshasa, telaviv,
     * seville, lyon, turin, gdansk, charlotte, kansascity,
     * sanjose, asuncion, fukuoka, surabaya, yangon, lahore,
     * durban, mombasa, khartoum, basra,
     * bologna, marseille, cologne, wroclaw, baltimore, stlouis,
     * santodomingo, lapaz, sapporo, bandung, cebu, islamabad,
     * pretoria, tripoli, abudhabi, antananarivo,
     * florence, nice, stuttgart, genoa, sacramento, guatemalacity,
     * sansalvador, caracas, hochiminhcity, chiangmai, jaipur,
     * goldcoast, gaborone, lilongwe, sharjah, rabat,
     * bordeaux, dortmund, leipzig, nantes, elpaso, tucson,
     * albuquerque, tulsa, danang, yogyakarta, lucknow, davao,
     * fez, blantyre, bulawayo, kisumu,
     * toulouse, thessaloniki, gothenburg, palermo, orlando,
     * pittsburgh, cincinnati, fresno, hobart, darwin, chengdu,
     * nagpur, bamako, ouagadougou, mogadishu, djibouti,
     * bergen, dresden, zaragoza, bilbao, columbus, memphis,
     * milwaukee, monterrey, wuhan, nanjing, tianjin, hangzhou,
     * oran, abuja, kano, kumasi,
     * salzburg, innsbruck, graz, alicante, louisville, richmond,
     * oklahomacity, saltlakecity, xian, suzhou, changsha, zhengzhou,
     * douala, yaounde, baghdad, kabul,
     * malaga, verona, hanover, malmo, omaha, wichita,
     * curitiba, recife, chongqing, kunming, surat, indore,
     * tehran, baku, tashkent, niamey,
     * granada, trieste, essen, aarhus, raleigh, cleveland,
     * fortaleza, salvador, bhopal, patna, dalian, qingdao,
     * almaty, tbilisi, yerevan, nouakchott,
     * strasbourg, catania, murcia, ostrava, jacksonville, sanantonio,
     * indianapolis, belohorizonte, kanpur, shenyang, harbin, kaohsiung,
     * bishkek, dushanbe, ashgabat, conakry,
     * brno, padua, bari, vigo, portoalegre, manaus, mendoza, cali,
     * xiamen, fuzhou, kochi, nanchang, lome, cotonou, libreville,
     * brazzaville,
     * poznan, timisoara, debrecen, plovdiv, cordoba, guayaquil,
     * barranquilla, brasilia, coimbatore, vadodara, shijiazhuang,
     * taiyuan, lubumbashi, ndola, mwanza, portharcourt,
     * varna, kosice, szeged, oulu, santacruz, arequipa, trujillo,
     * cartagena, makassar, palembang, semarang, sendai, juba,
     * bangui, arusha, dodoma, clujnapoca, split, tampere,
     * trondheim, puebla, tijuana, kingston, rosario, medan,
     * denpasar, phuket, mandalay, nakuru, eldoret, beira,
     * toamasina, iasi, constanta, burgas, maribor, merida,
     * hermosillo, cancun, cusco, kuching, hue, siemreap,
     * vientiane, mutare, victoriafalls, bloemfontein, kitwe,
     * tromso, stavanger, odense, uppsala, bakersfield,
     * riverside, stockton, lexington, thane, visakhapatnam,
     * ludhiana, agra, giza, portsaid, suez, luxor,
     * rijeka, osijek, pristina, plzen, boise,
     * spokane, reno, buffalo, ghaziabad, meerut,
     * rajkot, nashik, aswan, ismailia, faiyum, zagazig,
     * zadar, olomouc, liberec, banjaluka, greensboro,
     * plano, lincoln, anchorage, aurangabad, jabalpur,
     * gwalior, vijayawada, tanta, mansoura, asyut, minya,
     * mostar, tuzla, hradeckralove, pardubice, batonrouge,
     * littlerock, knoxville, desmoines, varanasi, madurai,
     * mysuru, guwahati, damietta, benisuef, sohag, qena,
     * zenica, bihac, trebinje, jihlava, jackson,
     * chattanooga, augusta, mobile, thiruvananthapuram,
     * kozhikode, warangal, guntur, agadir, tangier,
     * meknes, oujda,
     * pula, kotor, ohrid, banskabystrica, huntsville,
     * montgomery, shreveport, corpuschristi, tiruchirappalli,
     * tirunelveli, kollam, thrissur, kenitra, tetouan,
     * safi, eljadida,
     * sibenik, budva, bitola, zilina, lafayette,
     * fortwayne, greenbay, amarillo, salem, nellore,
     * kakinada, palakkad, mohammedia, khouribga,
     * benimellal, nador,
     * presov, zvolen, trnava, karlovac, brownsville,
     * modesto, oxnard, fontana, aligarh, moradabad,
     * saharanpur, gorakhpur, laayoune, dakhla,
     * settat, berrechid,
     * nitra, martin, varazdin, sibiu, morenovalley,
     * huntingtonbeach, glendale, aurora, bareilly,
     * bhiwandi, amravati, jodhpur, taza, larache,
     * ksarelkebir, guelmim,
     * targumures, bacau, oradea, arad, grandprairie,
     * sunnyvale, escondido, santarosa, raipur,
     * cuttack, bhubaneswar, dehradun, errachidia,
     * ouarzazate, ifrane, essaouira,
     * pitesti, galati, ploiesti, craiova, visalia,
     * salinas, hayward, concord, ranchi,
     * jamshedpur, dhanbad, siliguri, blida,
     * batna, setif, annaba,
     * braila, buzau, botosani, satumare, roseville,
     * elkgrove, corona, lancaster, gaya,
     * bhagalpur, muzaffarpur, bikaner, bejaia,
     * tlemcen, mostaganem, ouargla,
     * suceava, vaslui, deva, hunedoara, palmdale,
     * pomona, torrance, pasadena, ujjain,
     * solapur, belagavi, hubballi, ghardaia,
     * laghouat, biskra, chlef,
     * resita, tulcea, bistrita, calarasi, burbank,
     * inglewood, downey, norwalk, amritsar,
     * prayagraj, srinagar, jalandhar, tiaret,
     * bechar, relizane, mascara,
     * giurgiu, slobozia, zalau, drobeta, fullerton,
     * orange, oceanside, whittier, kalyan,
     * dombivli, vasai, ulhasnagar, skikda,
     * jijel, tebessa, medea,
     * focsani, piatra, baia, alba, irvine,
     * fremont, hialeah, garland, ambernath,
     * badlapur, panvel, jamnagar, adrar,
     * tamanrasset, boumerdes, tipaza,
     * turda, lugoj, medias, onesti, vallejo,
     * berkeley, fairfield, antioch, bhavnagar,
     * durgapur, asansol, nanded, djelfa,
     * msila, saida, guelma, roman,
     * mangalia, petrosani, slatina, milpitas,
     * alameda, sanmateo, dalycity, kolhapur,
     * sangli, akola, jalgaon, mila,
     * khenchela, tindouf, illizi, barlad,
     * tecuci, sighet, fagaras, santaclara,
     * sanleandro, redwoodcity, mountainview, latur,
     * dhule, ahmednagar, chandrapur, tiziouzou,
     * eloued, aintemouchent, aindefla, albaiulia,
     * targoviste, campina, medgidia, paloalto,
     * cupertino, losaltos, menlopark, parbhani,
     * jalna, beed, yavatmal, bouira,
     * bordjbouarreridj, naama, elbayadh).
     * Every call re-hits the Windy API server-side — free-tier image
     * URLs expire after 10 minutes, so nothing here is cached.
     * `offset` pages through the region 50 at a time (default 0);
     * the response carries `nextOffset` (null on the last page).
     */
    async getWindyCameras(region, { signal, offset = 0 } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/osint/webcams/windy?region=${encodeURIComponent(region)}&offset=${encodeURIComponent(offset)}`,
        { signal },
      );
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (
        !response.ok ||
        !payload ||
        typeof payload.total !== 'number' ||
        !Array.isArray(payload.cameras)
      ) {
        throw new Error('Windy cameras unavailable');
      }
      return payload;
    },
  };
}
