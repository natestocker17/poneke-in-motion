import { setupTexturedBuildings } from './textured-buildings.js';

const byId = (id) => document.getElementById(id);
const checked = (name) => document.querySelector(`[data-layer="${name}"]`).checked;
const collection = (features = []) => ({ type: 'FeatureCollection', features });
const visible = (map, id, show) => map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');

const qualityPresets = {
  low: { pixelRatio: .85, waterFPS: 6, waves: 6, treeSides: 5, treeTiers: 1, treeRank: 0, transitMs: 370 },
  balanced: { pixelRatio: 1.3, waterFPS: 15, waves: 10, treeSides: 7, treeTiers: 2, treeRank: 3, transitMs: 200 },
  high: { pixelRatio: 1.75, waterFPS: 22, waves: 15, treeSides: 10, treeTiers: 3, treeRank: Infinity, transitMs: 100 },
};

const trafficStops = [0, 4, 1000, 6, 5000, 9, 20000, 15, 45000, 21];
export function trafficRadius(count) {
  for (let i = 2; i < trafficStops.length; i += 2) {
    const limit = trafficStops[i];
    if (count <= limit) {
      const percent = Math.max(0, (count - trafficStops[i - 2]) / (limit - trafficStops[i - 2]));
      return trafficStops[i - 1] + (trafficStops[i + 1] - trafficStops[i - 1]) * percent;
    }
  }
  return trafficStops.at(-1);
}

function setupTraffic(map, loadJSON) {
  const toggle = document.querySelector('[data-layer="traffic"]');
  const note = byId('traffic-note');
  map.addSource('traffic-surveys', { type: 'geojson', data: collection() });
  map.addLayer({
    id: 'traffic-counts', type: 'circle', source: 'traffic-surveys', layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'daily'], ...trafficStops],
      'circle-color': '#c34134', 'circle-opacity': .73,
      'circle-stroke-width': 1.4, 'circle-stroke-color': '#fff7ec',
    },
  }, 'vehicle-hit');
  let loaded = false;
  toggle.addEventListener('change', async () => {
    visible(map, 'traffic-counts', toggle.checked);
    byId('traffic-legend').hidden = !toggle.checked;
    if (!toggle.checked || loaded) return;
    note.textContent = 'Loading Wellington traffic surveys…';
    try {
      const data = await loadJSON('./data/traffic.geojson');
      map.getSource('traffic-surveys').setData(data);
      loaded = true;
      note.textContent = `${data.features.length} survey sites. Select a marker for daily averages and dates.`;
    } catch {
      note.textContent = 'The traffic survey layer could not load. Switch it off and on to retry.';
    }
  });
}

function setupHistory(map, loadJSON, flyTo) {
  const panel = byId('history-controls');
  const year = byId('history-year');
  const opacity = byId('history-opacity');
  const note = byId('history-note');
  const loadedLayers = new Set();
  let data;
  let showing = false;
  let pending;
  let recenter = false;

  function paint() {
    if (!data || !showing) {
      for (const id of loadedLayers) visible(map, id, false);
      return;
    }
    const survey = data.surveys[Number(year.value)];
    if (!survey) return;
    const id = 'historic-aerial-' + year.value;
    if (!loadedLayers.has(id)) {
      const [west, south, east, north] = data.bounds;
      const coords = [[west, north], [east, north], [east, south], [west, south]];
      const attribution = `Historical aerial &copy; ${survey.credit}, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>`;
      if (map.fallback) {
        map.addHistoricalImage(id, survey.url, coords, attribution);
      } else {
        map.addSource(id, { type: 'image', url: survey.url, coordinates: coords, attribution });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0 } }, 'zoning-fill');
      }
      loadedLayers.add(id);
    }
    for (const layer of loadedLayers) visible(map, layer, layer === id);
    map.setPaintProperty(id, 'raster-opacity', Number(opacity.value) / 100);
    byId('history-opacity-value').textContent = opacity.value + '%';
    note.textContent = `Survey ${survey.survey}. Current aerial imagery shows outside the survey coverage.`;
    if (recenter) {
      recenter = false;
      const center = map.getCenter();
      const [w, s, e, n] = data.bounds;
      if (center.lng < w || center.lng > e || center.lat < s || center.lat > n) {
        flyTo({ center: [174.782, -41.29], zoom: 14.1, bearing: 0, pitch: 0 });
      }
    }
  }
  year.addEventListener('change', paint);
  opacity.addEventListener('input', paint);

  return async (active) => {
    showing = active;
    panel.hidden = !active;
    if (!active || data) {
      recenter = active;
      paint();
      return;
    }
    recenter = true;
    note.textContent = 'Loading historic aerial surveys…';
    try {
      pending ??= loadJSON('./data/historical.json');
      data = await pending;
      year.replaceChildren(...data.surveys.map((survey, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = survey.label;
        return option;
      }));
      paint();
    } catch {
      pending = null;
      note.textContent = 'Historical imagery is temporarily unavailable. Choose another basemap and try again.';
    }
  };
}

function treePart(lon, lat, radius, sides, base, top, color) {
  const ring = [];
  const lngScale = 1 / (111320 * Math.cos(lat * Math.PI / 180));
  const latScale = 1 / 111320;
  for (let i = 0; i < sides; i++) {
    const angle = i / sides * 2 * Math.PI;
    ring.push([lon + radius * Math.cos(angle) * lngScale, lat + radius * Math.sin(angle) * latScale]);
  }
  ring.push(ring[0]);
  return { type: 'Feature', properties: { base, top, color }, geometry: { type: 'Polygon', coordinates: [ring] } };
}

export function treeGeometry(trees, preset) {
  const { treeSides, treeTiers, treeRank } = qualityPresets[preset];
  const shades = ['#436f31', '#39774d', '#4e8550', '#3c6d52', '#628c4c'];
  const tiers = {
    1: [[.43, .93, .84]],
    2: [[.34, .72, 1], [.70, 1, .58]],
    3: [[.29, .55, .75], [.54, .80, 1], [.79, 1, .52]],
  }[treeTiers];
  const features = [];
  for (const [lon, lat, height, radius, rank] of trees) {
    if (rank > treeRank) continue;
    const color = shades[Math.abs(Math.round((lon + lat) * 100000)) % shades.length];
    features.push(treePart(lon, lat, Math.max(.21, radius * .13), 5, 0, height * tiers[0][0], '#624837'));
    for (const [bottom, top, factor] of tiers) {
      features.push(treePart(lon, lat, radius * factor, treeSides, height * bottom, height * top, color));
    }
  }
  return collection(features);
}

function setupTrees(map, loadJSON, is3D) {
  const toggle = document.querySelector('[data-layer="trees"]');
  const note = byId('tree-note');
  map.addSource('tree-canopy-source', { type: 'geojson', data: collection(), tolerance: .35 });
  map.addLayer({ id: 'tree-canopy', type: 'fill', source: 'tree-canopy-source', layout: { visibility: 'none' },
    paint: { 'fill-color': '#557e47', 'fill-opacity': .5 } }, 'footprints');
  if (!map.fallback) {
    map.addSource('tree-model-source', { type: 'geojson', data: collection(), tolerance: 0, maxzoom: 16 });
    map.addLayer({ id: 'tree-models', type: 'fill-extrusion', source: 'tree-model-source', minzoom: 13.2, layout: { visibility: 'none' },
      paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': .91 } }, 'vehicle-hit');
  }
  let modelJob;
  let canopyJob;
  let modelPreset;
  let latestRequest = 0;

  return async (preset, historic) => {
    const request = ++latestRequest;
    const show = toggle.checked && !historic;
    const model = show && !map.fallback && is3D();
    visible(map, 'tree-canopy', show && !model);
    if (!map.fallback) visible(map, 'tree-models', model);
    if (!show) { note.textContent = ''; return; }
    try {
      if (model) {
        modelJob ??= loadJSON('./data/tree-instances.json');
        const trees = await modelJob;
        if (latestRequest !== request) return;
        if (modelPreset !== preset) {
          map.getSource('tree-model-source').setData(treeGeometry(trees, preset));
          modelPreset = preset;
        }
        note.textContent = 'Indicative tree locations and heights from canopy mapping and LiDAR.';
      } else {
        canopyJob ??= loadJSON('./data/trees.geojson').then((data) => map.getSource('tree-canopy-source').setData(data));
        await canopyJob;
        if (latestRequest === request) note.textContent = 'Tree canopy is shown as a flat layer in 2D.';
      }
    } catch {
      if (latestRequest !== request) return;
      if (model) modelJob = undefined;
      else canopyJob = undefined;
      note.textContent = 'Tree data could not load. Switch the layer off and on to retry.';
    }
  };
}

const waveTileSize = 256;
function drawWaveTexture(context,time,waves) {
  const size=waveTileSize, t=time*.001;
  context.clearRect(0,0,size,size);
  context.fillStyle='rgba(22,144,167,.16)';
  context.fillRect(0,0,size,size);
  context.lineCap='round';
  for(let i=0;i<waves*15;i++){
    const phase=i*11.3+t*(.85+.4*Math.cos(i));
    const x=(i*71.36+5*Math.sin(phase)+size)%size;
    const y=(i*39.74+1.6*Math.cos(phase)+(i%9)*i+size)%size;
    const length=3+8*(1+Math.sin(i*2.61+t*.38));
    context.strokeStyle=i%3 ? 'rgba(242,255,255,.42)' : 'rgba(21,102,132,.23)';
    context.globalAlpha=.45+.4*Math.sin(phase);
    context.lineWidth=.6+(i%5)*.18;
    for (const start of x+length>=size?[x,x-size]:[x]) {
      context.beginPath();
      context.moveTo(start,y);
      context.quadraticCurveTo(start+length*.5,y+2*Math.sin(phase),start+length,y-.7);
      context.stroke();
    }
  }
  context.globalAlpha=1;
}

function setupWater(map, loadJSON) {
  const texture = document.createElement('canvas');
  texture.width = texture.height = waveTileSize;
  const context = texture.getContext('2d', { willReadFrequently: !map.fallback });
  const toggle = document.querySelector('[data-layer="waves"]');
  const note = byId('water-note');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) toggle.checked = false;
  let job;
  let loaded = false;
  let show = false;
  let scheduled = 0;
  let frameTime = -Infinity;
  let quality = qualityPresets.balanced;

  if (!map.fallback) {
    map.addSource('harbour-water-source', { type: 'geojson', data: collection() });
    map.addImage('harbour-wave-pattern', context.getImageData(0, 0, waveTileSize, waveTileSize));
    map.addLayer({
      id: 'harbour-waves', type: 'fill', source: 'harbour-water-source', layout: { visibility: 'none' },
      paint: { 'fill-pattern': 'harbour-wave-pattern', 'fill-opacity': .86 },
    }, 'zoning-fill');
  }

  function draw(time) {
    scheduled = 0;
    if (!show || !loaded || document.hidden) return;
    if (time - frameTime >= 1000 / quality.waterFPS) {
      frameTime = time;
      drawWaveTexture(context, time, quality.waves);
      if (map.fallback) map.paintHarbourWater(texture, quality.pixelRatio);
      else map.updateImage('harbour-wave-pattern', context.getImageData(0, 0, waveTileSize, waveTileSize));
    }
    scheduled = requestAnimationFrame(draw);
  }

  function run() {
    if (scheduled) cancelAnimationFrame(scheduled);
    frameTime = -Infinity;
    if (show && loaded && !document.hidden) scheduled = requestAnimationFrame(draw);
  }
  document.addEventListener('visibilitychange', run);

  return async (preset, historic) => {
    quality = qualityPresets[preset];
    show = toggle.checked && !historic;
    if (map.fallback) map.showHarbourWater(show);
    else visible(map, 'harbour-waves', show);
    note.textContent = '';
    if (show && !loaded) {
      try {
        job ??= loadJSON('./data/harbour.geojson');
        const geo = await job;
        if (!loaded) {
          if (map.fallback) map.setHarbourWater(geo);
          else map.getSource('harbour-water-source').setData(geo);
          loaded = true;
        }
      } catch {
        job = undefined;
        if (show) note.textContent = 'Harbour waves could not load. Switch them off and on to retry.';
      }
    }
    run();
  };
}

export function setupSceneExtras(map, { loadJSON, is3D, flyTo, transport, popup, applyTerrain }) {
  const history = setupHistory(map, loadJSON, flyTo);
  const trees = setupTrees(map, loadJSON, is3D);
  const water = setupWater(map, loadJSON);
  setupTraffic(map, loadJSON);
  const texture = setupTexturedBuildings(map, { loadJSON, is3D, flyTo, popup });

  const quality = byId('graphics-quality');
  const description = byId('quality-note');
  const descriptions = {
    low: 'Lower render resolution, fewer tree crowns and slower waves.',
    balanced: 'Standard render resolution, tree detail and wave motion.',
    high: '',
  };
  let historic = false;
  const validPreset = (name) => Object.hasOwn(qualityPresets, name);
  try {
    const prior = localStorage.getItem('poneke-graphics');
    if (validPreset(prior)) quality.value = prior;
    else if (matchMedia('(prefers-reduced-motion: reduce)').matches) quality.value = 'low';
  } catch { /* The menu still works when local storage is disabled. */ }

  function updateTreesAndWater() {
    trees(quality.value, historic);
    water(quality.value, historic);
  }
  function applyQuality() {
    const preset = quality.value;
    const settings = qualityPresets[preset];
    map.setPixelRatio?.(Math.min(devicePixelRatio || 1, settings.pixelRatio));
    transport.setRefreshMs(settings.transitMs);
    description.textContent = descriptions[preset];
    if (map.fallback) description.textContent = preset==='high' ? '' : '2D map · choose High for the fixed-angle city view.';
    try { localStorage.setItem('poneke-graphics', preset); } catch { /* Optional preference. */ }
    applyTerrain();
    texture.update();
    updateTreesAndWater();
  }
  quality.addEventListener('change', applyQuality);
  document.querySelector('[data-layer="trees"]').addEventListener('change', updateTreesAndWater);
  document.querySelector('[data-layer="waves"]').addEventListener('change', updateTreesAndWater);
  applyQuality();

  return {
    pick: texture.pick,
    showHistory(active) {
      historic = active;
      history(active);
      transport.setHistorical(active);
      texture.setHistoric(active);
      updateTreesAndWater();
    },
    updateView() {
      texture.update();
      trees(quality.value, historic);
    },
  };
}
