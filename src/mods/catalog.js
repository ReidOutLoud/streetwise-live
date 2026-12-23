/**
 * StreetWise Live 3D — Pluggable Mods & Real-World City Presets
 */
export const CITIES = [
  {
    id: 'port-moody',
    name: 'Port Moody',
    subtitle: 'St Johns, Brewers Row & Rocky Point',
    lat: 49.2775,
    lon: -122.8455,
    spawnLat: 49.2768,
    spawnLon: -122.8490,
    spawnHeadingDeg: 86,
    radius: 1350,
    metric: true,
    landmarks: [
      { id: 'rocky-point', name: 'Rocky Point Park & Pier', clue: 'Burrard Inlet pier & ice cream · 2800 Murray St', lat: 49.2797, lon: -122.8494 },
      { id: 'brewers-row', name: 'Brewers Row (Murray St)', clue: 'Yellow Dog, Twin Sails & Parkside · Murray St', lat: 49.2788, lon: -122.8473 },
      { id: 'moody-centre', name: 'Moody Centre SkyTrain', clue: 'Millennium Line & WCE · Williams & Spring St', lat: 49.27806, lon: -122.84579 },
      { id: 'station-museum', name: 'Port Moody Station Museum', clue: '1908 heritage CPR station · 2734 Murray St', lat: 49.2790, lon: -122.8511 },
      { id: 'queen-plaza', name: 'Moody Centre Heritage (Clarke St)', clue: 'Historic brick & galleries · Clarke & Queens St', lat: 49.2775, lon: -122.8548 },
      { id: 'inlet-park', name: 'Inlet Park Waterfront', clue: 'Waterfront fields · Murray & Electronic Ave', lat: 49.2793, lon: -122.8380 },
      { id: 'inlet-centre', name: 'Inlet Centre SkyTrain', clue: 'SkyTrain under Barnet overpass · Barnet & Ioco', lat: 49.27722, lon: -122.82778 },
      { id: 'suter-brook', name: 'Suter Brook Village', clue: 'Brew St urban village & The Grande · Ioco Rd', lat: 49.2801, lon: -122.8272 },
      { id: 'civic-centre', name: 'Port Moody City Hall & Library', clue: 'Civic Centre & Rec Complex · 100 Newport Dr / Ioco', lat: 49.2820, lon: -122.8295 },
      { id: 'newport-village', name: 'Newport Village', clue: 'Village shops & clock tower · Newport Dr', lat: 49.2830, lon: -122.8275 },
      { id: 'eagle-ridge', name: 'Eagle Ridge Hospital', clue: 'Tri-Cities hospital · 475 Guildford Way', lat: 49.2819, lon: -122.8213 }
    ]
  },
  {
    id: 'coquitlam-centre',
    name: 'Coquitlam Centre',
    subtitle: 'Lafarge Lake, Pinetree & Lincoln',
    lat: 49.2798,
    lon: -122.7945,
    spawnLat: 49.2785,
    spawnLon: -122.7941,
    spawnHeadingDeg: 2,
    radius: 1350,
    metric: true,
    landmarks: [
      { id: 'lafarge-stn', name: 'Lafarge Lake–Douglas SkyTrain', clue: 'Millennium Line terminus · Guildford & Pinetree', lat: 49.28556, lon: -122.79167 },
      { id: 'lafarge-lake', name: 'Town Centre Park & Lafarge Lake', clue: 'Scenic lake loop · 1299 Pinetree Way', lat: 49.2870, lon: -122.7946 },
      { id: 'coq-cityhall', name: 'Coquitlam City Hall & Library', clue: 'Civic plaza · 3000 Guildford Way', lat: 49.2839, lon: -122.7966 },
      { id: 'lincoln-stn', name: 'Lincoln SkyTrain & Henderson', clue: 'Elevated station · Pinetree & Northern Ave', lat: 49.280425, lon: -122.793915 },
      { id: 'coq-mall', name: 'Coquitlam Centre Mall', clue: 'Flagship shopping mall · Barnet & Pinetree', lat: 49.2784, lon: -122.7995 },
      { id: 'coq-central', name: 'Coquitlam Central SkyTrain', clue: 'SkyTrain, WCE & R3 RapidBus · Barnet & Lougheed', lat: 49.27389, lon: -122.80000 },
      { id: 'evergreen', name: 'Evergreen Cultural Centre', clue: 'Arts theatre by the lake · 1205 Pinetree Way', lat: 49.2858, lon: -122.7924 },
      { id: 'douglas-college', name: 'Douglas College (Coquitlam)', clue: 'David Lam campus · 1250 Pinetree Way', lat: 49.2869, lon: -122.7905 }
    ]
  },
  {
    id: 'port-coquitlam',
    name: 'Downtown PoCo',
    subtitle: 'Shaughnessy, 1-Way McAllister & WCE',
    lat: 49.2628,
    lon: -122.7795,
    spawnLat: 49.2640,
    spawnLon: -122.7810,
    spawnHeadingDeg: 180,
    radius: 1200,
    metric: true,
    landmarks: [
      { id: 'poco-cityhall', name: 'PoCo City Hall & Veterans Park', clue: '2580 Shaughnessy St & McAllister Ave', lat: 49.2626, lon: -122.7811 },
      { id: 'mcallister', name: 'McAllister Festival Street', clue: 'One-way eastbound patios · McAllister & Donald', lat: 49.2625, lon: -122.7788 },
      { id: 'leigh-sq', name: 'Leigh Square Community Plaza', clue: 'Civic arts plaza · Donald St (1-way N)', lat: 49.2632, lon: -122.7794 },
      { id: 'poco-rec', name: 'PoCo Community Centre', clue: 'Pools, arenas & library · 2150 Wilson Ave', lat: 49.2641, lon: -122.7757 },
      { id: 'poco-wce', name: 'Port Coquitlam WCE Station', clue: 'West Coast Express · 2125 Kingsway Ave', lat: 49.26139, lon: -122.77389 },
      { id: 'gates-park', name: 'Gates Park & Coquitlam River', clue: 'Riverfront trails · Reeve St & Wilson Ave', lat: 49.2649, lon: -122.7885 },
      { id: 'shaughnessy-stn', name: 'Shaughnessy & Lougheed Hwy', clue: 'Main PoCo north gateway · Lougheed Hwy', lat: 49.2683, lon: -122.7810 }
    ]
  },
  {
    id: 'vancouver',
    name: 'Downtown Vancouver',
    subtitle: 'Robson, Coal Harbour & Gastown',
    lat: 49.2835,
    lon: -123.1205,
    spawnLat: 49.2827,
    spawnLon: -123.1207,
    spawnHeadingDeg: 315,
    radius: 1100,
    metric: true,
    landmarks: [
      { id: 'art-gallery', name: 'Vancouver Art Gallery', clue: 'Robson Square · Robson & Hornby St', lat: 49.2829, lon: -123.1205 },
      { id: 'canada-place', name: 'Canada Place Sails', clue: 'Waterfront pier · 999 Canada Pl', lat: 49.2888, lon: -123.1111 },
      { id: 'steam-clock', name: 'Gastown Steam Clock', clue: 'Cobblestones · Water & Cambie St', lat: 49.2844, lon: -123.1089 },
      { id: 'pacific-centre', name: 'CF Pacific Centre', clue: 'Granville & W Georgia St', lat: 49.2833, lon: -123.1173 },
      { id: 'coal-harbour', name: 'Coal Harbour Seawall', clue: 'Harbour marina · W Cordova & Bute St', lat: 49.2896, lon: -123.1214 },
      { id: 'bc-place', name: 'BC Place Stadium', clue: 'Pacific Blvd & Beatty St', lat: 49.2767, lon: -123.1119 }
    ]
  },
  {
    id: 'seattle',
    name: 'Downtown Seattle',
    subtitle: 'Pike Place, 4th Ave & Waterfront',
    lat: 47.6088,
    lon: -122.3365,
    spawnLat: 47.6080,
    spawnLon: -122.3358,
    spawnHeadingDeg: 332,
    radius: 1050,
    metric: false,
    landmarks: [
      { id: 'pike-place', name: 'Pike Place Market', clue: 'Public Market sign · 1st & Pike St', lat: 47.6097, lon: -122.3422 },
      { id: 'westlake', name: 'Westlake Center', clue: 'Monorail hub · 4th & Pine St', lat: 47.6114, lon: -122.3374 },
      { id: 'library', name: 'Seattle Central Library', clue: 'Glass diamond · 4th & Spring St', lat: 47.6067, lon: -122.3325 },
      { id: 'great-wheel', name: 'Seattle Great Wheel', clue: 'Pier 57 · Alaskan Way', lat: 47.6062, lon: -122.3425 },
      { id: 'smith-tower', name: 'Smith Tower', clue: 'White pyramid spire · 2nd & Yesler', lat: 47.6019, lon: -122.3318 },
      { id: 'paramount', name: 'Paramount Theatre', clue: '9th & Pine St', lat: 47.6132, lon: -122.3315 }
    ]
  }
];

export const VEHICLES = [
  { id: 'taxi', name: 'Crazy Yellow Cab', subtitle: 'Arcade boost + drifts', mode: 'drive', style: 'taxi', maxSpeed: 31, rev: 11, accel: 27, brake: 40, drag: 1.15, turn: 2.7, grip: 7.4, driftGrip: 1.9, l: 4.7, w: 2.05, col: '#facc15' },
  { id: 'sedan', name: 'City Commuter', subtitle: 'Smooth street-learner', mode: 'drive', style: 'sedan', maxSpeed: 23, rev: 9, accel: 18, brake: 35, drag: 1.4, turn: 2.3, grip: 9.6, driftGrip: 4.5, l: 4.5, w: 1.96, col: '#38bdf8' },
  { id: 'bike', name: 'Urban E-Bike', subtitle: 'Bikeways & nimble', mode: 'bike', style: 'bike', maxSpeed: 18, rev: 4, accel: 20, brake: 34, drag: 1.55, turn: 3.2, grip: 11.0, driftGrip: 5.0, l: 2.2, w: 0.78, col: '#22c55e' },
  { id: 'bus', name: 'TransLink Shuttle', subtitle: 'Coquitlam / PoMo transit', mode: 'transit', style: 'bus', maxSpeed: 21, rev: 7, accel: 13, brake: 26, drag: 1.15, turn: 1.85, grip: 8.6, driftGrip: 4.8, l: 8.2, w: 2.55, col: '#0284c7' }
];

export const MODES = [
  { id: 'crazy', name: 'Crazy Taxi Arcade', subtitle: 'Endless fares · Live GPS route · Drift tips & combos', knowledge: false, free: false },
  { id: 'knowledge', name: 'Street Knowledge', subtitle: 'GPS OFF · Learn real corners & landmarks by memory', knowledge: true, free: false },
  { id: 'free', name: 'Free Roam Explorer', subtitle: 'Cruise Port Moody & Tri-Cities freely at your own pace', knowledge: false, free: true }
];

export const THEMES = [
  {
    id: 'coastal-day',
    name: '3D Coastal Day',
    subtitle: 'Crisp OpenFreeMap 3D buildings & labels',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    satellite: false,
    night: false,
    sky: { 'sky-color': '#5da2df', 'horizon-color': '#d7ecfb', 'fog-color': '#c7dfef', 'sky-horizon-blend': 0.55 },
    buildingColor: '#d9d4cb',
    buildingOpacity: 0.92
  },
  {
    id: 'satellite-3d',
    name: 'Satellite 3D Hybrid',
    subtitle: 'Real Esri aerial imagery + 3D buildings',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    satellite: true,
    night: false,
    sky: { 'sky-color': '#3f83c7', 'horizon-color': '#cde2f5', 'fog-color': '#bcd6eb', 'sky-horizon-blend': 0.5 },
    buildingColor: '#e2ded5',
    buildingOpacity: 0.72
  },
  {
    id: 'golden',
    name: 'Golden Hour 3D',
    subtitle: 'Warm sunset haze over Burrard Inlet',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    satellite: false,
    night: false,
    sky: { 'sky-color': '#2b5994', 'horizon-color': '#f5b26b', 'fog-color': '#efc294', 'sky-horizon-blend': 0.6 },
    buildingColor: '#e6c9a8',
    buildingOpacity: 0.92
  },
  {
    id: 'neon-night',
    name: 'Midnight Neon 3D',
    subtitle: 'Dark mode map + glowing routes & headlights',
    styleUrl: 'https://tiles.openfreemap.org/styles/dark',
    satellite: false,
    night: true,
    sky: { 'sky-color': '#060c1d', 'horizon-color': '#182848', 'fog-color': '#12203b', 'sky-horizon-blend': 0.5 },
    buildingColor: '#1e2c44',
    buildingOpacity: 0.94
  }
];

export const BEHAVIORS = [
  { id: 'drift2x', name: 'Super Drift Boost', description: 'Longer powerslides + 2x drift bonuses', overrides: { driftMult: 0.65, driftCash: 2 } },
  { id: 'rush', name: 'Rush Hour Traffic', description: '2x traffic cars + 1.5x fare payouts', overrides: { trafficMult: 2, cashMult: 1.5 } },
  { id: 'turbo', name: 'Arcade Turbo', description: '+35% top speed & acceleration', overrides: { speedMult: 1.35, accelMult: 1.4 } }
];

export const SAMPLE_MOD = {
  id: 'burrard-gt',
  name: 'Burrard GT Cab',
  description: 'Emerald GT paint + turbo + $25 fare bonus',
  overrides: { speedMult: 1.25, accelMult: 1.3, color: '#10b981', cashMult: 1.35, bonusCash: 25 }
};
