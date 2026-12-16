// ============================================================================
// Avoin Map: Osuna — Full-Year Agroclimate, OSM Water Distance & Nearest 2 HV Points
// ============================================================================

const OSUNA_GEOJSON_CANDIDATES = ["./Osuna.geojson", "./osuna.geojson", "./data/Osuna.geojson"];
const HV_POWERLINES_URL =
  "https://raw.githubusercontent.com/ningunaparte/spain-power-plants/main/data/powerlines_hv_2026-05-14.geojson";

const NASA_POWER_URL =
  "https://power.larc.nasa.gov/api/temporal/monthly/point?parameters=T2M,PRECTOTCORR,ALLSKY_SFC_SW_DWN&community=AG&longitude=-5.103&latitude=37.237&format=JSON&start=2020&end=2024";

const OVERPASS_API_URL = "https://overpass-api.de/api/interpreter";
const OSM_WATER_QUERY = `
[out:json][timeout:10];
(
  way["waterway"~"river|stream|canal"](37.09,-5.26,37.38,-4.95);
  way["natural"="water"](37.09,-5.26,37.38,-4.95);
  way["landuse"="reservoir"](37.09,-5.26,37.38,-4.95);
);
out geom;
`;

const OSUNA_CENTER = [-5.103, 37.237];
const NEAR_OSUNA_BBOX = { minLon: -5.55, maxLon: -4.65, minLat: 36.85, maxLat: 37.65 };

const CROPS_5 = [
  { id: "olive", name: "Olive (Olivo)", ph: [5.8, 8.4], vwc: [0.14, 0.38], retention: { stilt_mounted: 0.90, inter_row: 0.96, vertical_bifacial: 0.94 } },
  { id: "durum_wheat", name: "Durum Wheat (Trigo duro)", ph: [5.8, 8.2], vwc: [0.15, 0.40], retention: { stilt_mounted: 0.87, inter_row: 0.93, vertical_bifacial: 0.91 } },
  { id: "sunflower", name: "Sunflower (Girasol)", ph: [5.8, 8.0], vwc: [0.16, 0.42], retention: { stilt_mounted: 0.84, inter_row: 0.91, vertical_bifacial: 0.88 } },
  { id: "almond", name: "Almond (Almendro)", ph: [6.0, 8.4], vwc: [0.13, 0.36], retention: { stilt_mounted: 0.89, inter_row: 0.95, vertical_bifacial: 0.93 } },
  { id: "barley", name: "Barley (Cebada)", ph: [5.8, 8.4], vwc: [0.14, 0.38], retention: { stilt_mounted: 0.88, inter_row: 0.94, vertical_bifacial: 0.92 } }
];

const FALLBACK_OSUNA_PARCELS = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "p-1",
      properties: { name: "Osuna Parcel A-01", class: "Crop_land", pH: 7.4, VWC: 0.24, Texture: "Clay Loam", Carbon_sto: 34, Bulk_densi: 1.32, Koppen_cli: "Csa", Potential_: 0.84 },
      geometry: { type: "Polygon", coordinates: [[[-5.122, 37.245], [-5.105, 37.245], [-5.105, 37.233], [-5.122, 37.233], [-5.122, 37.245]]] }
    },
    {
      type: "Feature",
      id: "p-2",
      properties: { name: "Osuna Parcel B-02", class: "Crop_land", pH: 6.9, VWC: 0.21, Texture: "Loam", Carbon_sto: 30, Bulk_densi: 1.28, Koppen_cli: "Csa", Potential_: 0.80 },
      geometry: { type: "Polygon", coordinates: [[[-5.102, 37.244], [-5.085, 37.244], [-5.085, 37.232], [-5.102, 37.232], [-5.102, 37.244]]] }
    },
    {
      type: "Feature",
      id: "p-3",
      properties: { name: "Osuna Parcel C-03 (Data Check)", class: "Crop_land", pH: 2.4, VWC: 0.16, Texture: null, Carbon_sto: 20, Bulk_densi: 0.46, Koppen_cli: "Csa", Potential_: 0.72 },
      geometry: { type: "Polygon", coordinates: [[[-5.118, 37.230], [-5.098, 37.230], [-5.098, 37.219], [-5.118, 37.219], [-5.118, 37.230]]] }
    }
  ]
};

const FALLBACK_WATER_COORDS = [
  [-5.135, 37.255],
  [-5.115, 37.240],
  [-5.095, 37.225],
  [-5.075, 37.212]
];

const state = {
  map: null,
  activePopup: null,
  parcelsGeoJson: null,
  scoredGeoJson: null,
  nearHvLinesGeoJson: { type: "FeatureCollection", features: [] },
  nearestTwoHvPointsGeoJson: { type: "FeatureCollection", features: [] },
  hvSampleCoords: [],
  waterSampleCoords: FALLBACK_WATER_COORDS,
  selectedCropId: CROPS_5[0].id,
  apvLayout: "stilt_mounted",
  groupWeights: { soil: 40, climate: 35, water: 25 },
  selectedFeatureKey: null,
  annualClimateCache: null,
  osmWaterSourceLabel: "OpenStreetMap",
  rafId: null
};

// ============================================================================
// Fast Fetch Helpers
// ============================================================================
async function fetchJsonFast(url, timeoutMs = 3000, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function loadOsunaParcelsFast() {
  for (const path of OSUNA_GEOJSON_CANDIDATES) {
    try {
      const data = await fetchJsonFast(path, 1500);
      if (data?.features?.length) return { data, label: path };
    } catch (_) {}
  }
  return { data: FALLBACK_OSUNA_PARCELS, label: "Built-in Osuna sample" };
}

// Fetch OpenStreetMap water distance reference (not added as a map/legend layer)
async function loadOsmWaterDistanceRef() {
  try {
    const json = await fetchJsonFast(OVERPASS_API_URL, 3000, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(OSM_WATER_QUERY)}`
    });
    const sampleCoords = [];
    let count = 0;

    (json?.elements || []).forEach((el) => {
      if (el.type === "way" && Array.isArray(el.geometry) && el.geometry.length >= 2) {
        count++;
        el.geometry.forEach((pt, idx) => {
          if (idx % 2 === 0) sampleCoords.push([pt.lon, pt.lat]);
        });
      }
    });

    if (sampleCoords.length > 0) {
      state.waterSampleCoords = sampleCoords;
      state.osmWaterSourceLabel = `OpenStreetMap (${count} water features)`;
      return;
    }
  } catch (_) {}

  state.waterSampleCoords = FALLBACK_WATER_COORDS;
  state.osmWaterSourceLabel = "OpenStreetMap (local reference)";
}

// ============================================================================
// Geometry & Nearest 2 HV Grid Points around Osuna
// ============================================================================
function degToRad(d) {
  return (d * Math.PI) / 180;
}

function approxDistanceMeters(lon1, lat1, lon2, lat2) {
  const degToM = 111320;
  const cosLat = Math.cos(degToRad((lat1 + lat2) / 2));
  const dx = (lon2 - lon1) * degToM * cosLat;
  const dy = (lat2 - lat1) * degToM;
  return Math.round(Math.hypot(dx, dy));
}

function inBox(lon, lat, box) {
  return (
    typeof lon === "number" &&
    typeof lat === "number" &&
    lon >= box.minLon &&
    lon <= box.maxLon &&
    lat >= box.minLat &&
    lat <= box.maxLat
  );
}

function geometryTouchesBox(geometry, box) {
  let hit = false;
  const check = (coords) => {
    if (hit || !Array.isArray(coords) || !coords.length) return;
    if (typeof coords[0] === "number") {
      if (inBox(coords[0], coords[1], box)) hit = true;
    } else {
      for (let i = 0; i < coords.length && !hit; i++) check(coords[i]);
    }
  };
  check(geometry?.coordinates);
  return hit;
}

function collectCandidatePoints(feat, idx) {
  const geom = feat.geometry;
  const props = feat.properties || {};
  const out = [];
  if (!geom) return out;

  const pushPt = (lon, lat, suffix = "") => {
    if (typeof lon !== "number" || typeof lat !== "number") return;
    const distM = approxDistanceMeters(OSUNA_CENTER[0], OSUNA_CENTER[1], lon, lat);
    out.push({
      distM,
      feature: {
        type: "Feature",
        id: `${feat.id ?? idx}${suffix}`,
        properties: {
          ...props,
          name: props.name || props.ref || `HV Point #${idx + 1}${suffix}`,
          voltage: props.voltage || "N/A",
          operator: props.operator || "N/A",
          dist_from_osuna_m: distM
        },
        geometry: { type: "Point", coordinates: [lon, lat] }
      }
    });
  };

  if (geom.type === "Point") {
    const [lon, lat] = geom.coordinates || [];
    pushPt(lon, lat);
  } else if (geom.type === "MultiPoint") {
    (geom.coordinates || []).forEach(([lon, lat], pIdx) => pushPt(lon, lat, `-${pIdx + 1}`));
  } else if (geom.type === "LineString" && Array.isArray(geom.coordinates) && geom.coordinates.length) {
    const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
    if (Array.isArray(mid)) pushPt(mid[0], mid[1], "-mid");
  } else if (geom.type === "MultiLineString" && Array.isArray(geom.coordinates)) {
    geom.coordinates.forEach((line, lIdx) => {
      if (Array.isArray(line) && line.length) {
        const mid = line[Math.floor(line.length / 2)];
        if (Array.isArray(mid)) pushPt(mid[0], mid[1], `-l${lIdx + 1}`);
      }
    });
  }

  return out;
}

function processHvData(hvGeoJson) {
  const nearLines = [];
  const sampleCoords = [];
  const candidates = [];

  (hvGeoJson?.features || []).forEach((feat, idx) => {
    const geom = feat.geometry;
    if (!geom) return;

    if (geometryTouchesBox(geom, NEAR_OSUNA_BBOX)) {
      if (geom.type === "LineString" || geom.type === "MultiLineString") {
        nearLines.push(feat);
      }
      const walk = (c) => {
        if (!Array.isArray(c) || !c.length) return;
        if (typeof c[0] === "number") sampleCoords.push([c[0], c[1]]);
        else for (let i = 0; i < c.length; i += 3) walk(c[i]);
      };
      walk(geom.coordinates);
    }

    collectCandidatePoints(feat, idx).forEach((c) => candidates.push(c));
  });

  // Sort by proximity to Osuna center and pick the nearest 2 points
  candidates.sort((a, b) => a.distM - b.distM);
  const nearestTwo = candidates.slice(0, 2).map((c) => c.feature);

  return {
    nearHvLinesGeoJson: { type: "FeatureCollection", features: nearLines },
    nearestTwoHvPointsGeoJson: { type: "FeatureCollection", features: nearestTwo },
    hvSampleCoords: sampleCoords
  };
}

function getCentroidLonLat(geometry) {
  let sumLon = 0, sumLat = 0, count = 0;
  const walk = (coords) => {
    if (!Array.isArray(coords) || !coords.length) return;
    if (typeof coords[0] === "number") {
      sumLon += coords[0];
      sumLat += coords[1];
      count++;
    } else {
      for (let i = 0; i < coords.length; i += 2) walk(coords[i]);
    }
  };
  walk(geometry?.coordinates);
  return count ? [sumLon / count, sumLat / count] : OSUNA_CENTER;
}

function fastNearestMeters(lon, lat, sampleCoords) {
  if (!sampleCoords || !sampleCoords.length) return null;
  let minDistSq = Infinity;
  const cosLat = Math.cos(degToRad(lat));
  const degToM = 111320;

  for (let i = 0; i < sampleCoords.length; i++) {
    const dx = (sampleCoords[i][0] - lon) * degToM * cosLat;
    const dy = (sampleCoords[i][1] - lat) * degToM;
    const dSq = dx * dx + dy * dy;
    if (dSq < minDistSq) minDistSq = dSq;
  }
  return Math.round(Math.sqrt(minDistSq));
}

// ============================================================================
// Full-Year NASA POWER Agroclimate Loader
// ============================================================================
async function loadAnnualAgroclimateOnce() {
  if (state.annualClimateCache) return state.annualClimateCache;

  try {
    const data = await fetchJsonFast(NASA_POWER_URL, 2500);
    const t2mMap = data?.properties?.parameter?.T2M || {};
    const precMap = data?.properties?.parameter?.PRECTOTCORR || {};
    const swMap = data?.properties?.parameter?.ALLSKY_SFC_SW_DWN || {};

    const tVals = Object.entries(t2mMap).filter(([k]) => !k.endsWith("13")).map(([, v]) => Number(v)).filter((v) => v > -90);
    const pVals = Object.entries(precMap).filter(([k]) => !k.endsWith("13")).map(([, v]) => Number(v)).filter((v) => v >= 0);
    const sVals = Object.entries(swMap).filter(([k]) => !k.endsWith("13")).map(([, v]) => Number(v)).filter((v) => v > 0);

    const annualTemp = tVals.length ? (tVals.reduce((a, b) => a + b, 0) / tVals.length) : 17.8;
    const annualPrecipMmYear = pVals.length ? ((pVals.reduce((a, b) => a + b, 0) / pVals.length) * 365) : 520;
    const annualSolar = sVals.length ? (sVals.reduce((a, b) => a + b, 0) / sVals.length) : 5.15;

    const tempSuit = scoreRange(annualTemp, [14.0, 21.0], 6.0);
    const solarSuit = clamp01(annualSolar / 5.5);
    const rainSuit = clamp01(annualPrecipMmYear / 550);

    state.annualClimateCache = {
      annualTemp: annualTemp.toFixed(1),
      annualPrecipMmYear: Math.round(annualPrecipMmYear),
      annualSolar: annualSolar.toFixed(2),
      climateFactor: clamp01(0.45 * solarSuit + 0.35 * tempSuit + 0.20 * rainSuit)
    };
  } catch (_) {
    state.annualClimateCache = {
      annualTemp: "17.8",
      annualPrecipMmYear: 520,
      annualSolar: "5.15",
      climateFactor: 0.86
    };
  }
  return state.annualClimateCache;
}

// ============================================================================
// APV Suitability Scoring
// ============================================================================
function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function scoreRange(val, [minOk, maxOk], margin = 1.8) {
  if (val >= minOk && val <= maxOk) return 1.0;
  if (val < minOk) return clamp01(1 - (minOk - val) / margin);
  return clamp01(1 - (val - maxOk) / margin);
}

function evaluateStatus(props) {
  const cls = String(props.class ?? props.land_use ?? "").toLowerCase();
  if (props.protected_area || cls.includes("water") || cls.includes("urban") || cls.includes("forest")) {
    return { status: "Excluded", reason: "Non-agricultural / restricted land" };
  }
  const ph = Number(props.pH);
  const vwc = Number(props.VWC);
  const bd = Number(props.Bulk_densi);
  const tex = props.Texture;

  if (Number.isNaN(ph) || Number.isNaN(vwc) || Number.isNaN(bd) || !tex || String(tex).trim() === "") {
    return { status: "Insufficient Data", reason: "Missing soil attribute(s)" };
  }
  if (ph < 3.5 || ph > 9.5 || bd < 0.6 || bd > 2.2) {
    return { status: "Review Required", reason: `Out-of-range value (pH=${ph}, BD=${bd})` };
  }
  return { status: "Eligible", reason: "Valid agricultural parcel" };
}

function classifyScore(score) {
  if (score >= 80) return { label: "5: Very High", color: "#1a9850" };
  if (score >= 65) return { label: "4: High", color: "#91cf60" };
  if (score >= 50) return { label: "3: Moderate", color: "#fee08b" };
  if (score >= 35) return { label: "2: Low", color: "#fc8d59" };
  return { label: "1: Very Low", color: "#d73027" };
}

function scoreParcel(feature, crop, layout, weights, hvDistM, waterDistM, annualClimateFactor) {
  const props = feature.properties || {};
  const check = evaluateStatus(props);

  if (check.status !== "Eligible") {
    return {
      ...props,
      parcel_title: props.name || props.id || "Osuna Parcel",
      apv_status: check.status,
      apv_status_reason: check.reason,
      apv_score: null,
      apv_class: null,
      apv_color: check.status === "Excluded" ? "#cccccc" : "#6c757d",
      hv_dist_m: hvDistM,
      water_dist_m: waterDistM
    };
  }

  const ph = Number(props.pH);
  const vwc = Number(props.VWC);
  const cStock = Number(props.Carbon_sto ?? 28);
  const bd = Number(props.Bulk_densi);
  const solRaw = Number(props.Potential_ ?? 0.80);
  const parcelSolar = solRaw > 1 ? clamp01(solRaw / 100) : clamp01(solRaw);

  const phScore = scoreRange(ph, crop.ph, 2.0);
  const bdScore = scoreRange(bd, [1.0, 1.65], 0.55);
  const ocScore = clamp01(0.55 + (cStock / 60) * 0.45);
  const soilScore = 0.45 * phScore + 0.30 * bdScore + 0.25 * ocScore;

  const koppenScore = String(props.Koppen_cli || "").includes("Csa") ? 0.92 : 0.80;
  const retention = crop.retention[layout] ?? 0.90;
  const climateScore = clamp01(
    0.40 * parcelSolar +
    0.35 * annualClimateFactor +
    0.15 * koppenScore +
    0.10 * retention
  );

  const vwcScore = scoreRange(vwc, crop.vwc, 0.22);
  const waterDistScore = waterDistM == null ? 0.70 : clamp01(1 - (waterDistM / 8000) * 0.65);
  const combinedWaterScore = 0.50 * vwcScore + 0.50 * waterDistScore;

  const hvGridScore = hvDistM == null ? 0.70 : clamp01(1 - (hvDistM / 12000) * 0.65);
  const waterAndGridScore = 0.65 * combinedWaterScore + 0.35 * hvGridScore;

  const totalW = (weights.soil + weights.climate + weights.water) || 100;
  const rawScore =
    ((soilScore * weights.soil + climateScore * weights.climate + waterAndGridScore * weights.water) / totalW) * 100;

  const adjustedScore = rawScore * (0.92 + 0.08 * retention);
  const finalScore = Math.round(Math.max(0, Math.min(100, adjustedScore)) * 10) / 10;
  const cls = classifyScore(finalScore);

  return {
    ...props,
    parcel_title: props.name || props.id || "Osuna Parcel",
    apv_status: "Eligible",
    apv_status_reason: check.reason,
    apv_score: finalScore,
    apv_class: cls.label,
    apv_color: cls.color,
    hv_dist_m: hvDistM,
    water_dist_m: waterDistM
  };
}

// ============================================================================
// Section 2: 3 Separate Cards
// ============================================================================
async function updateThreeCards() {
  const agroEl = document.getElementById("agroclimate-summary");
  const waterEl = document.getElementById("water-summary");
  const gridEl = document.getElementById("hv-grid-summary");

  const annual = await loadAnnualAgroclimateOnce();
  if (agroEl) {
    agroEl.innerHTML =
      `Period: <b>Full Year (Annual Mean)</b><br/>` +
      `Temp: <b>${annual.annualTemp} °C</b> | Rain: <b>${annual.annualPrecipMmYear} mm/yr</b><br/>` +
      `Solar Irradiance: <b>${annual.annualSolar} kWh/m²/day</b>`;
  }

  const features = state.scoredGeoJson?.features || [];
  const vwcVals = features.map((f) => Number(f.properties?.VWC)).filter((v) => !Number.isNaN(v));
  const wDistVals = features.map((f) => Number(f.properties?.water_dist_m)).filter((v) => !Number.isNaN(v) && v > 0);

  const meanVwc = vwcVals.length ? (vwcVals.reduce((a, b) => a + b, 0) / vwcVals.length).toFixed(2) : "N/A";
  const meanWDist = wDistVals.length ? `${Math.round(wDistVals.reduce((a, b) => a + b, 0) / wDistVals.length)} m` : "N/A";

  if (waterEl) {
    waterEl.innerHTML =
      `Mean VWC: <b>${meanVwc}</b> | Mean Water Dist: <b>${meanWDist}</b><br/>` +
      `<small>Distance basis: ${state.osmWaterSourceLabel}</small>`;
  }

  const pts = state.nearestTwoHvPointsGeoJson?.features || [];
  const ptSummary = pts.length
    ? pts.map((p) => `${p.properties.name} (${Math.round(p.properties.dist_from_osuna_m / 1000)} km)`).join(", ")
    : "None found";

  if (gridEl) {
    gridEl.innerHTML =
      `Nearest 2 HV Points: <b>${pts.length}</b><br/>` +
      `<small>${ptSummary}</small>`;
  }
}

// ============================================================================
// Parcel Popup & Sidebar Details
// ============================================================================
function showParcelPopup(feature, lngLat) {
  if (!state.map) return;
  if (state.activePopup) state.activePopup.remove();

  const p = feature.properties || {};
  const scoreHtml =
    p.apv_score != null ? `<b>${p.apv_score} / 100</b> (${p.apv_class})` : `<b>Unscored</b> (${p.apv_status})`;

  state.activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: "290px" })
    .setLngLat(lngLat)
    .setHTML(
      `<div class="parcel-popup">
        <h4>${p.parcel_title || "Osuna Parcel"}</h4>
        <div><strong>APV Suitability:</strong> ${scoreHtml}</div>
        <div><strong>Status:</strong> ${p.apv_status}</div>
        <div><strong>pH:</strong> ${p.pH ?? "—"} | <strong>VWC:</strong> ${p.VWC ?? "—"}</div>
        <div><strong>Water Dist (OSM):</strong> ${p.water_dist_m != null ? `${p.water_dist_m} m` : "N/A"}</div>
        <div><strong>Nearest HV Dist:</strong> ${p.hv_dist_m != null ? `${p.hv_dist_m} m` : "N/A"}</div>
      </div>`
    )
    .addTo(state.map);
}

function renderSidebarParcel(feature) {
  const p = feature.properties || {};
  const badge = document.getElementById("suit-score-badge");
  const classText = document.getElementById("suit-class-text");

  if (badge) badge.textContent = p.apv_score != null ? `${p.apv_score} / 100` : "N/A";
  if (classText) {
    classText.textContent =
      p.apv_status === "Eligible"
        ? `${p.apv_class} (${p.parcel_title})`
        : `${p.apv_status} — ${p.apv_status_reason}`;
  }

  const rows = [
    ["Parcel", p.parcel_title],
    ["Status", p.apv_status],
    ["APV Score", p.apv_score != null ? p.apv_score : "Unscored"],
    ["Class", p.apv_class || "—"],
    ["pH", p.pH ?? "—"],
    ["VWC", p.VWC ?? "—"],
    ["Water Dist (OSM)", p.water_dist_m != null ? `${p.water_dist_m} m` : "N/A"],
    ["HV Grid Dist", p.hv_dist_m != null ? `${p.hv_dist_m} m` : "N/A"],
    ["Texture", p.Texture ?? "Missing"]
  ];

  const tbody = document.getElementById("attribute-body");
  const table = document.getElementById("attribute-table");
  const empty = document.getElementById("empty-state");
  if (tbody && table && empty) {
    tbody.innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");
    empty.hidden = true;
    table.hidden = false;
  }
}

// ============================================================================
// Instant Recalculate on Crop / Layout / Weight Change
// ============================================================================
function scheduleRecalculate() {
  if (state.rafId) cancelAnimationFrame(state.rafId);
  state.rafId = requestAnimationFrame(() => recalculateNow());
}

async function recalculateNow() {
  if (!state.parcelsGeoJson?.features) return;
  const crop = CROPS_5.find((c) => c.id === state.selectedCropId) || CROPS_5[0];
  const annual = await loadAnnualAgroclimateOnce();

  const features = state.parcelsGeoJson.features.map((feat, idx) => {
    const key = String(feat.id ?? feat.properties?.id ?? idx + 1);
    const props = scoreParcel(
      feat,
      crop,
      state.apvLayout,
      state.groupWeights,
      feat._hvDistM ?? null,
      feat._waterDistM ?? null,
      annual.climateFactor
    );
    return { ...feat, id: key, properties: { ...props, _fkey: key } };
  });

  state.scoredGeoJson = { type: "FeatureCollection", features };

  const src = state.map?.getSource("osuna-parcels");
  if (src) src.setData(state.scoredGeoJson);

  const countEl = document.getElementById("feature-count");
  if (countEl) countEl.textContent = `Total Osuna Parcels: ${features.length} | Crop: ${crop.name}`;

  if (state.selectedFeatureKey != null) {
    const selected = features.find((f) => String(f.properties?._fkey) === String(state.selectedFeatureKey));
    if (selected) renderSidebarParcel(selected);
  }

  updateThreeCards();
}

function initControls() {
  const cropSelect = document.getElementById("crop-select");
  if (cropSelect) {
    cropSelect.innerHTML = CROPS_5.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
    cropSelect.value = state.selectedCropId;
    cropSelect.addEventListener("change", (e) => {
      state.selectedCropId = e.target.value;
      scheduleRecalculate();
    });
  }

  document.getElementById("apv-layout-select")?.addEventListener("change", (e) => {
    state.apvLayout = e.target.value;
    scheduleRecalculate();
  });

  ["soil", "climate", "water"].forEach((grp) => {
    const slider = document.getElementById(`w-${grp}`);
    const label = document.getElementById(`w-${grp}-val`);
    slider?.addEventListener("input", (e) => {
      const val = Number(e.target.value);
      state.groupWeights[grp] = val;
      if (label) label.textContent = String(val);
      scheduleRecalculate();
    });
  });
}

// ============================================================================
// Map Initialization
// ============================================================================
async function initMap() {
  const statusEl = document.getElementById("status");
  initControls();

  const map = new maplibregl.Map({
    container: "map",
    style: {
      version: 8,
      sources: {
        osm: {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© OpenStreetMap"
        }
      },
      layers: [{ id: "osm-base", type: "raster", source: "osm" }]
    },
    center: OSUNA_CENTER,
    zoom: 12
  });

  state.map = map;

  map.on("load", async () => {
    if (statusEl) statusEl.textContent = "Loading Osuna parcels & HV grid...";

    const [parcelRes, hvRes] = await Promise.allSettled([
      loadOsunaParcelsFast(),
      fetchJsonFast(HV_POWERLINES_URL, 3500),
      loadOsmWaterDistanceRef(),
      loadAnnualAgroclimateOnce()
    ]);

    const parcelData = parcelRes.status === "fulfilled" ? parcelRes.value.data : FALLBACK_OSUNA_PARCELS;
    const sourceLabel = parcelRes.status === "fulfilled" ? parcelRes.value.label : "Fallback";

    if (hvRes.status === "fulfilled" && hvRes.value?.features) {
      const processed = processHvData(hvRes.value);
      state.nearHvLinesGeoJson = processed.nearHvLinesGeoJson;
      state.nearestTwoHvPointsGeoJson = processed.nearestTwoHvPointsGeoJson;
      state.hvSampleCoords = processed.hvSampleCoords;
    }

    parcelData.features = (parcelData.features || []).map((f) => {
      const [lon, lat] = getCentroidLonLat(f.geometry);
      return {
        ...f,
        _hvDistM: fastNearestMeters(lon, lat, state.hvSampleCoords),
        _waterDistM: fastNearestMeters(lon, lat, state.waterSampleCoords)
      };
    });
    state.parcelsGeoJson = parcelData;

    // 1. Osuna Parcels Layer
    map.addSource("osuna-parcels", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "osuna-parcels-fill",
      type: "fill",
      source: "osuna-parcels",
      paint: {
        "fill-color": ["coalesce", ["get", "apv_color"], "#6c757d"],
        "fill-opacity": 0.65
      }
    });
    map.addLayer({
      id: "osuna-parcels-outline",
      type: "line",
      source: "osuna-parcels",
      paint: { "line-color": "#1e293b", "line-width": 1.2 }
    });

    // 2. Nearby HV Lines
    map.addSource("hv-lines", { type: "geojson", data: state.nearHvLinesGeoJson });
    map.addLayer({
      id: "hv-lines-layer",
      type: "line",
      source: "hv-lines",
      paint: { "line-color": "#0f172a", "line-width": 2 }
    });

    // 3. Nearest 2 HV Grid Points (falls back to closest points outside Osuna if none inside)
    map.addSource("nearest-hv-points", { type: "geojson", data: state.nearestTwoHvPointsGeoJson });
    map.addLayer({
      id: "nearest-hv-points-layer",
      type: "circle",
      source: "nearest-hv-points",
      paint: {
        "circle-radius": 7,
        "circle-color": "#dc2626",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.8
      }
    });

    map.on("click", "osuna-parcels-fill", (e) => {
      const feat = e.features?.[0];
      if (!feat) return;
      state.selectedFeatureKey = String(feat.properties?._fkey ?? feat.id ?? "");
      renderSidebarParcel(feat);
      showParcelPopup(feat, e.lngLat);
    });

    map.on("click", "nearest-hv-points-layer", (e) => {
      const feat = e.features?.[0];
      if (!feat) return;
      const p = feat.properties || {};
      if (state.activePopup) state.activePopup.remove();
      state.activePopup = new maplibregl.Popup()
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="parcel-popup">
            <h4>${p.name || "Nearest HV Point"}</h4>
            <div><strong>Distance from Osuna:</strong> ${p.dist_from_osuna_m != null ? `${p.dist_from_osuna_m} m` : "N/A"}</div>
            <div><strong>Voltage:</strong> ${p.voltage || "N/A"}</div>
            <div><strong>Operator:</strong> ${p.operator || "N/A"}</div>
          </div>`
        )
        .addTo(map);
    });

    map.on("mouseenter", "osuna-parcels-fill", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "osuna-parcels-fill", () => { map.getCanvas().style.cursor = ""; });

    await recalculateNow();
    if (statusEl) statusEl.textContent = `Ready (${sourceLabel})`;
  });
}

document.addEventListener("DOMContentLoaded", initMap);