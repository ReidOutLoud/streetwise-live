import { RoadGraph } from './road-graph.js';

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

const CACHE_PREFIX = 'sw_live_osm_v3_';

function classifyBuildingStyle(tags = {}) {
  const b = (tags.building || '').toLowerCase();
  const a = (tags.amenity || '').toLowerCase();
  const c = (tags.craft || '').toLowerCase();
  const m = (tags['building:material'] || '').toLowerCase();
  if (c === 'brewery' || b === 'industrial' || b === 'warehouse') return 'brewery';
  if (m.includes('wood') || b === 'house' || b === 'detached' || b === 'residential') return 'wood';
  if (b === 'apartments' || b === 'office' || b === 'hospital' || m.includes('glass') || m.includes('concrete')) return 'modern';
  if (a === 'cafe' || tags.shop || b === 'retail' || b === 'commercial' || m.includes('brick')) return 'brick';
  return 'wood';
}

function parseHeightMeters(tags = {}, fallbackLevels = 2) {
  if (tags.height) {
    const n = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
    if (!Number.isNaN(n) && n >= 3 && n <= 160) return n;
  }
  if (tags['building:levels']) {
    const lv = parseFloat(tags['building:levels']);
    if (!Number.isNaN(lv) && lv >= 1 && lv <= 45) return lv * 3.65;
  }
  const b = (tags.building || '').toLowerCase();
  if (b === 'apartments') return 15;
  if (b === 'commercial' || b === 'retail') return 8.5;
  if (b === 'industrial' || b === 'warehouse') return 7.5;
  if (b === 'house' || b === 'detached') return 6.8;
  return fallbackLevels * 3.65;
}

/**
 * Real-GPS fallback seeds (with Burrard Inlet shoreline & Rocky Point Park for Port Moody)
 * so 3D street driving starts at t=0 before Overpass streams full OSM building footprints.
 */
function buildFallbackSeed(city) {
  if (city.id === 'port-moody') {
    const nodes = [
      { id: 'cl_sw', lat: 49.2742, lon: -122.8615 },
      { id: 'stj_cl', lat: 49.2763, lon: -122.8576 },
      { id: 'clk_cl', lat: 49.2775, lon: -122.8576 },
      { id: 'stj_qn', lat: 49.2764, lon: -122.8548 },
      { id: 'spr_qn', lat: 49.2770, lon: -122.8548 },
      { id: 'clk_qn', lat: 49.2776, lon: -122.8548 },
      { id: 'stj_ky', lat: 49.2766, lon: -122.8515 },
      { id: 'spr_ky', lat: 49.2772, lon: -122.8515 },
      { id: 'clk_ky', lat: 49.2778, lon: -122.8515 },
      { id: 'mur_ky', lat: 49.2791, lon: -122.8512 },
      { id: 'stj_md', lat: 49.2768, lon: -122.8490 },
      { id: 'spr_md', lat: 49.2774, lon: -122.8490 },
      { id: 'clk_md', lat: 49.2780, lon: -122.8490 },
      { id: 'mur_md', lat: 49.2794, lon: -122.8490 },
      { id: 'stj_wl', lat: 49.2769, lon: -122.8458 },
      { id: 'spr_wl', lat: 49.2775, lon: -122.8458 },
      { id: 'clk_wl', lat: 49.2781, lon: -122.8458 },
      { id: 'mur_wl', lat: 49.2791, lon: -122.8458 },
      { id: 'stj_bl', lat: 49.2769, lon: -122.8422 },
      { id: 'clk_bl', lat: 49.2781, lon: -122.8422 },
      { id: 'stj_mr', lat: 49.2769, lon: -122.8382 },
      { id: 'mur_el', lat: 49.2792, lon: -122.8380 },
      { id: 'bar_ic', lat: 49.2772, lon: -122.8278 },
      { id: 'bar_e', lat: 49.2765, lon: -122.8205 },
      { id: 'ioco_gld', lat: 49.2794, lon: -122.8280 },
      { id: 'ioco_sb', lat: 49.2810, lon: -122.8286 },
      { id: 'ioco_np', lat: 49.2826, lon: -122.8300 },
      { id: 'ung_np', lat: 49.2830, lon: -122.8260 },
      { id: 'ung_gld', lat: 49.2816, lon: -122.8214 },
      { id: 'gld_e', lat: 49.2796, lon: -122.8210 },
      { id: 'sb_e', lat: 49.2800, lon: -122.8256 },
      { id: 'sb_n', lat: 49.2814, lon: -122.8258 }
    ];
    const ways = [
      { name: 'Clarke Rd', nodes: ['cl_sw', 'stj_cl', 'clk_cl'], width: 14, oneWay: 0 },
      { name: 'St Johns St', nodes: ['stj_cl', 'stj_qn', 'stj_ky', 'stj_md', 'stj_wl', 'stj_bl', 'stj_mr'], width: 15, oneWay: 0 },
      { name: 'Barnet Hwy', nodes: ['stj_mr', 'bar_ic', 'bar_e'], width: 16, oneWay: 0 },
      { name: 'Spring St', nodes: ['spr_qn', 'spr_ky', 'spr_md', 'spr_wl'], width: 11, oneWay: 1, bikeLane: true },
      { name: 'Clarke St', nodes: ['clk_cl', 'clk_qn', 'clk_ky', 'clk_md', 'clk_wl', 'clk_bl', 'mur_el'], width: 13, oneWay: 0, bikeLane: true },
      { name: 'Murray St', nodes: ['mur_ky', 'mur_md', 'mur_wl', 'mur_el', 'ioco_gld'], width: 13, oneWay: 0, bikeLane: true },
      { name: 'Queens St', nodes: ['stj_qn', 'spr_qn', 'clk_qn'], width: 11, oneWay: 1 },
      { name: 'Kyle St', nodes: ['stj_ky', 'spr_ky', 'clk_ky', 'mur_ky'], width: 12, oneWay: 0 },
      { name: 'Moody St', nodes: ['stj_md', 'spr_md', 'clk_md', 'mur_md'], width: 13, oneWay: 0 },
      { name: 'Williams St', nodes: ['stj_wl', 'spr_wl', 'clk_wl', 'mur_wl'], width: 12, oneWay: 0 },
      { name: 'Buller St', nodes: ['stj_bl', 'clk_bl'], width: 11, oneWay: 0 },
      { name: 'Electronic Ave', nodes: ['stj_mr', 'mur_el'], width: 12, oneWay: 0 },
      { name: 'Ioco Rd', nodes: ['bar_ic', 'ioco_gld', 'ioco_sb', 'ioco_np'], width: 14, oneWay: 0, bikeLane: true },
      { name: 'Brew St', nodes: ['ioco_gld', 'sb_e', 'sb_n', 'ioco_sb'], width: 11, oneWay: 1 },
      { name: 'Ungless Way', nodes: ['ioco_np', 'ung_np', 'ung_gld', 'gld_e'], width: 13, oneWay: 0, bikeLane: true },
      { name: 'Guildford Way', nodes: ['ioco_gld', 'gld_e'], width: 15, oneWay: 0, bikeLane: true },
      { name: 'Balmoral Dr', nodes: ['gld_e', 'bar_e'], width: 12, oneWay: 0 }
    ];
    const water = [
      {
        name: 'Burrard Inlet',
        ring: [
          [49.2804, -122.8650],
          [49.2803, -122.8515],
          [49.2805, -122.8455],
          [49.2808, -122.8380],
          [49.2825, -122.8330],
          [49.2930, -122.8325],
          [49.2930, -122.8650]
        ]
      }
    ];
    const parks = [
      {
        name: 'Rocky Point Park',
        ring: [
          [49.2796, -122.8520],
          [49.2797, -122.8450],
          [49.2805, -122.8450],
          [49.2804, -122.8520]
        ]
      },
      {
        name: 'Inlet Park',
        ring: [
          [49.2795, -122.8415],
          [49.2795, -122.8350],
          [49.2809, -122.8350],
          [49.2809, -122.8415]
        ]
      }
    ];
    return new RoadGraph({
      id: city.id,
      name: city.name,
      originLat: city.lat,
      originLon: city.lon,
      nodes,
      ways,
      landmarks: city.landmarks,
      water,
      parks,
      source: 'seed'
    });
  }

  // Generic local GPS fallback grid around any city center until live Overpass finishes
  const dLat = 0.0022;
  const dLon = 0.0034;
  const nodes = [];
  const ways = [];
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      nodes.push({ id: `g_${c}_${r}`, lat: city.lat + r * dLat, lon: city.lon + c * dLon });
    }
  }
  for (let r = -2; r <= 2; r++) {
    ways.push({
      name: `${city.name} Ave ${r + 3}`,
      nodes: [-2, -1, 0, 1, 2].map((c) => `g_${c}_${r}`),
      width: 13,
      oneWay: r === 1 ? 1 : 0
    });
  }
  for (let c = -2; c <= 2; c++) {
    ways.push({
      name: `${city.name} St ${c + 3}`,
      nodes: [-2, -1, 0, 1, 2].map((r) => `g_${c}_${r}`),
      width: 13,
      oneWay: 0
    });
  }
  return new RoadGraph({ id: city.id, name: city.name, originLat: city.lat, originLon: city.lon, nodes, ways, landmarks: city.landmarks || [], source: 'seed' });
}

export function createSeedRoadGraph(city) {
  return buildFallbackSeed(city);
}

function parseOverpassJson(osmJson, city) {
  const rawNodes = new Map();
  const ways = [];
  const pois = [];
  const buildings = [];
  const water = [];
  const parks = [];

  for (const el of osmJson.elements || []) {
    if (el.type === 'node') {
      rawNodes.set(el.id, el);
      const t = el.tags;
      if (t && t.name && (t.amenity || t.tourism || t.craft || t.railway === 'station' || t.shop === 'mall' || t.leisure === 'park')) {
        pois.push(el);
      }
    }
  }

  for (const el of osmJson.elements || []) {
    if (el.type !== 'way' || !el.tags || !el.nodes || el.nodes.length < 2) continue;
    const t = el.tags;

    if (t.highway) {
      const hw = t.highway;
      const isCycleway = hw === 'cycleway';
      const bikeLane = isCycleway || Boolean(t.cycleway && t.cycleway !== 'no');
      const oneWay = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' ? 1 : t.oneway === '-1' ? -1 : 0;
      const width =
        hw === 'trunk' || hw === 'primary' ? 15.5 :
        hw === 'secondary' ? 14 :
        hw === 'tertiary' ? 12.5 :
        isCycleway ? 5.5 : 10.5;
      ways.push({
        name: t.name || t.ref || 'Local Road',
        nodes: el.nodes,
        width,
        oneWay,
        bikeLane,
        isCycleway
      });
    } else if (t.building && el.nodes.length >= 4) {
      const ring = [];
      let sumLat = 0, sumLon = 0;
      for (const nid of el.nodes) {
        const rn = rawNodes.get(nid);
        if (rn) {
          ring.push([rn.lat, rn.lon]);
          sumLat += rn.lat;
          sumLon += rn.lon;
        }
      }
      if (ring.length >= 4) {
        const dLat = sumLat / ring.length - city.lat;
        const dLon = sumLon / ring.length - city.lon;
        buildings.push({
          ring,
          height: parseHeightMeters(t, 2),
          style: classifyBuildingStyle(t),
          name: t.name || '',
          color: t['building:colour'] || null,
          _distSq: dLat * dLat + dLon * dLon
        });
      }
    } else if ((t.natural === 'water' || t.waterway === 'riverbank') && water.length < 25 && el.nodes.length >= 4) {
      const ring = [];
      for (const nid of el.nodes) {
        const rn = rawNodes.get(nid);
        if (rn) ring.push([rn.lat, rn.lon]);
      }
      if (ring.length >= 4) water.push({ ring, name: t.name || 'Water' });
    } else if (t.leisure === 'park' && parks.length < 35 && el.nodes.length >= 4) {
      const ring = [];
      for (const nid of el.nodes) {
        const rn = rawNodes.get(nid);
        if (rn) ring.push([rn.lat, rn.lon]);
      }
      if (ring.length >= 4) parks.push({ ring, name: t.name || 'Park' });
    }
  }

  const usedNodeIds = new Set();
  for (const w of ways) {
    for (const nid of w.nodes) usedNodeIds.add(nid);
  }
  const nodes = [];
  for (const nid of usedNodeIds) {
    const rn = rawNodes.get(nid);
    if (rn) nodes.push({ id: rn.id, lat: rn.lat, lon: rn.lon });
  }

  // Merge curated landmarks with live OSM POIs (breweries, cafes, stations, parks)
  const landmarks = (city.landmarks || []).slice();
  const seenNames = new Set(landmarks.map((l) => l.name.toLowerCase()));
  for (const p of pois) {
    if (landmarks.length >= 26) break;
    const nm = p.tags.name;
    if (!nm || seenNames.has(nm.toLowerCase())) continue;
    seenNames.add(nm.toLowerCase());
    const cat = p.tags.craft || p.tags.railway || p.tags.amenity || p.tags.tourism || p.tags.leisure || 'Landmark';
    landmarks.push({
      id: `osm_${p.id}`,
      name: nm,
      clue: `${nm} (${cat.replace(/_/g, ' ')})`,
      lat: p.lat,
      lon: p.lon
    });
  }

  // Preserve Burrard Inlet waterfront polygon for Port Moody if Overpass clipped the huge coastal multipolygon
  if (city.id === 'port-moody' && !water.length) {
    water.push({
      name: 'Burrard Inlet',
      ring: [
        [49.2804, -122.8650],
        [49.2803, -122.8515],
        [49.2805, -122.8455],
        [49.2808, -122.8380],
        [49.2825, -122.8330],
        [49.2930, -122.8325],
        [49.2930, -122.8650]
      ]
    });
  }

  if (nodes.length < 15 || ways.length < 8) return null;
  buildings.sort((a, b) => a._distSq - b._distSq);
  const keptBuildings = buildings.slice(0, 2200);
  return new RoadGraph({
    id: city.id,
    name: city.name,
    originLat: city.lat,
    originLon: city.lon,
    nodes,
    ways,
    landmarks,
    buildings: keptBuildings,
    water,
    parks,
    source: 'osm-live'
  });
}

/**
 * Fetches live OpenStreetMap roads, 3D building footprints, parks, water, and POIs around `city`,
 * using localStorage caching + multi-mirror Overpass failover.
 */
export async function fetchLiveOsmRoadGraph(city) {
  const cacheKey = `${CACHE_PREFIX}${city.id}_${city.lat.toFixed(3)}_${city.lon.toFixed(3)}`;
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      const graph = parseOverpassJson(parsed, city);
      if (graph) return graph;
    }
  } catch (_) {}

  const r = city.radius || 1150;
  const br = Math.min(980, r);
  const query = `[out:json][timeout:20];
(
  way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|cycleway)$"](around:${r},${city.lat},${city.lon});
  way["building"](around:${br},${city.lat},${city.lon});
  way["leisure"="park"](around:${r},${city.lat},${city.lon});
  way["natural"="water"](around:${r},${city.lat},${city.lon});
  node["name"]["craft"="brewery"](around:${r},${city.lat},${city.lon});
  node["name"]["railway"="station"](around:${r},${city.lat},${city.lon});
  node["name"]["amenity"~"^(cafe|library|hospital|cinema|theatre|marketplace|community_centre|townhall)$"](around:${r},${city.lat},${city.lon});
  node["name"]["tourism"~"^(museum|attraction|viewpoint)$"](around:${r},${city.lat},${city.lon});
);
out body;
>;
out skel qt;`;

  for (const url of OVERPASS_MIRRORS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      const graph = parseOverpassJson(json, city);
      if (graph) {
        try { localStorage.setItem(cacheKey, JSON.stringify(json)); } catch (_) {}
        return graph;
      }
    } catch (_) {
      // Try next Overpass mirror
    }
  }
  return null;
}

/** Free Nominatim geocoder so the player can type ANY real address or city on Earth! */
export async function geocodePlace(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('Geocoder unavailable');
  const data = await res.json();
  if (!data || !data.length) throw new Error('Place not found');
  const hit = data[0];
  const lat = parseFloat(hit.lat);
  const lon = parseFloat(hit.lon);
  const shortName = (hit.display_name || query).split(',')[0].trim();
  const isUS = /\bUnited States\b/i.test(hit.display_name || '');
  return {
    id: `custom_${lat.toFixed(3)}_${lon.toFixed(3)}`,
    name: shortName,
    subtitle: 'Custom real-world location',
    lat,
    lon,
    spawnLat: lat,
    spawnLon: lon,
    spawnHeadingDeg: 90,
    radius: 1050,
    metric: !isUS,
    landmarks: []
  };
}
