import { indexPolygons, planDetail, zones } from './spatial.js';
import { setupTransit } from './transit.js';
import { createFallback } from './fallback.js';
import { setupSceneExtras } from './scene-extras.js';

import { initHeritage, colours } from './heritage.js';
import { setupCapacity } from './capacity.js';
let heritage, capacity, refreshHeritageTags;
const inspect = {};
let refreshBuildings;
const byId = (id) => document.getElementById(id);
const empty = () => ({ type: 'FeatureCollection', features: [] });
const origin = [174.779, -41.294];
const overview = { center: [174.7765, -41.2869], zoom: 15.45, pitch: 55, bearing: -23 };
const cityBounds = [[174.58, -41.43], [175.13, -41.10]];
const defaultHeightColor = ['interpolate', ['linear'], ['get', 'height'], 2, '#e5d3a9', 65, '#faf0d1'];
const heightRamp = ['interpolate', ['linear'], ['get', 'height'], 0, '#ebd6aa', 12, '#e8a879', 30, '#d66c62', 62, '#7f4267'];
const locations = [
  { name: 'Wellington Waterfront', center: [174.7809, -41.2885], zoom: 15.1, bearing: -16, text: 'Follow the waterfront from Queens Wharf towards Te Papa and Oriental Bay.' },
  { name: 'Te Papa Tongarewa', center: [174.7815, -41.29055], zoom: 16.2, bearing: -33, text: 'The national museum sits beside the harbour on Cable Street, at the edge of Te Aro.' },
  { name: 'Mount Victoria Lookout', center: [174.7937, -41.2963], zoom: 14.9, bearing: -112, text: 'Look west across the inner-city bowl, with the harbour to the north and Te Aro below.' },
  { name: 'Wellington Railway Station', center: [174.7813, -41.2783], zoom: 15.7, bearing: 3, text: 'The city terminus serves trains from the Hutt Valley, Johnsonville, Kāpiti and Wairarapa.' },
  { name: 'Cable Car Lookout', center: [174.7672, -41.2845], zoom: 15.5, bearing: 78, text: 'The cable car climbs from Lambton Quay to Kelburn beside the Botanic Garden.' },
  { name: 'Wellington Airport', center: [174.8106, -41.3261], zoom: 14.6, bearing: 6, text: 'The runway crosses the isthmus between Evans Bay and Lyall Bay.' },
  { name: 'Cuba Street', center: [174.7747, -41.2929], zoom: 16.0, bearing: -23, text: 'Cuba Street runs through Te Aro toward the hills.' },
  { name: 'Beehive and Parliament', center: [174.7767, -41.2782], zoom: 16.4, bearing: 20, text: 'Parliament overlooks the lower end of Lambton Quay in Thorndon.' },
  { name: 'Oriental Bay', center: [174.7956, -41.2917], zoom: 15.5, bearing: -16, text: 'The bay curves around the northern slopes of Mount Victoria.' },
  { name: 'Te Ngākau Civic Square', center: [174.7773, -41.2886], zoom: 16.4, bearing: -20, text: 'Civic Square connects the city centre with the waterfront.' },
  { name: 'Island Bay', center: [174.7726, -41.3370], zoom: 14.9, bearing: -8, text: 'A south-coast suburb facing Tapu Te Ranga Island.' },
  { name: 'Zealandia Te Māra a Tāne', center: [174.7517, -41.2904], zoom: 15.1, bearing: 20, text: 'The sanctuary occupies the upper Kaiwharawhara catchment.' },
  { name: 'Johnsonville', center: [174.8051, -41.2232], zoom: 14.7, bearing: 10, text: 'The northern suburb is the terminus of the Johnsonville Line.' },
  { name: 'Miramar', center: [174.8164, -41.3118], zoom: 14.5, bearing: -10, text: 'The suburb sits on the Te Motukairangi peninsula.' },
  { name: 'Karori', center: [174.7360, -41.2840], zoom: 14.5, bearing: -7, text: 'Karori sits in the hills west of the central city.' },
  { name: 'Lyall Bay', center: [174.8007, -41.3314], zoom: 15, bearing: -7, text: 'Lyall Bay opens onto Cook Strait beside Wellington Airport.' },
];
const tourStops = locations.slice(0, 6);
const planLayers = {
  zoning: { code: 122, color: '#ae79de', label: 'District Plan zone' },
  height: { code: 124, color: '#f1a43b', label: 'Mapped height control' },
  'heritage-areas': {code:73,color:'#9459c7',label:'Heritage area'},
  heritage: { code: 68, color: '#ee72b5', label: 'Heritage building extent' },
  flood: { code: 61, color: '#2a9fde', label: 'Flood inundation area' },
  tsunami: { code: 53, color: '#f27c6a', label: 'Tsunami · medium hazard area' },
};
const wcc = 'https://gis.wcc.govt.nz/arcgis/rest/services';
const mapStatus = byId('map-status');

function loadJSON(url, options) {
  return fetch(url, options).then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (url.endsWith('.bin')) {
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }
    return response.json();
  });
}

const terrainTiles = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
if (window.maplibregl?.addProtocol) {
  let available;
  window.maplibregl.addProtocol('poneke-dem', async ({ url }, abortController) => {
    const key = url.slice('poneke-dem://'.length);
    available ??= loadJSON('./data/high-elevation.json').then((tiles) => new Set(tiles)).catch(() => new Set());
    const local = (await available).has(key);
    const signal = abortController.signal;
    let response = await fetch((local ? './data/high-elevation/' : terrainTiles) + key + '.png', { signal });
    if (local && !response.ok) response = await fetch(terrainTiles + key + '.png', { signal });
    if (!response.ok) throw new Error(`Elevation tile returned HTTP ${response.status}`);
    return { data: await response.arrayBuffer() };
  });
}

const map = createMap();

function createMap() {
  if (!window.maplibregl && window.L) return createFallback(overview,cityBounds);
  if (!window.maplibregl) {
    mapStatus.textContent = 'The map engine could not load. Reload the page to try again.';
    return null;
  }
  try {
    return new window.maplibregl.Map({
      container: 'map',
      style: {
        version: 8,
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
        light: { anchor: 'map', color: '#fff7e7', intensity: 0.38, position: [1.15, 205, 38] },
        sources: {
          street: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'World Topographic Map &copy; Esri and data contributors' },
          aerial: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Tiles &copy; Esri and imagery contributors' },
          elevation: { type: 'raster-dem', tiles: [terrainTiles + '{z}/{x}/{y}.png'], tileSize: 256, encoding: 'terrarium', maxzoom: 15, attribution: 'Elevation &copy; Mapzen terrain data contributors' },
          'texture-elevation': { type: 'raster-dem', tiles: ['poneke-dem://{z}/{x}/{y}'], tileSize: 256, encoding: 'terrarium', maxzoom: 15, attribution: 'Elevation &copy; Wellington City Council and LINZ (2025); Mapzen terrain data contributors' },
        },
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#adcbd6' } },
          { id: 'street', type: 'raster', source: 'street', paint: { 'raster-saturation': -0.26, 'raster-contrast': 0.07 } },
          { id: 'aerial', type: 'raster', source: 'aerial', layout: { visibility: 'none' } },
        ],
      },
      ...overview,
      minZoom: 10.7,
      maxZoom: 19,
      maxPitch: 78,
      maxBounds: cityBounds,
      attributionControl: { compact: true, customAttribution: 'Building data and plan layers as listed under Data & sources' },
      canvasContextAttributes: { antialias: true },
    });
  } catch (error) {
    console.warn('3D map startup:', error);
    mapStatus.textContent = 'Starting 2D map…';
    return createFallback(overview, cityBounds);
  }
}

function showTab(tab) {
  byId('panel-body').scrollTop = 0;
  document.querySelectorAll('[data-tab]').forEach((button) => {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-pressed', String(active));
    byId(button.dataset.tab).hidden = !active;
  });
}

function panelOpen(open) {
  const button = byId('panel-toggle');
  byId('panel-body').hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', open ? 'Collapse map layers' : 'Expand map layers');
  button.textContent = open ? '−' : '+';
}

document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => showTab(button.dataset.tab)));
byId('panel-toggle').addEventListener('click', () => panelOpen(byId('panel-body').hidden));
if (matchMedia('(max-width: 700px)').matches) panelOpen(false);
byId('about').addEventListener('click', () => byId('source-dialog').showModal());

let activePopup;
function clearPopup() {
  activePopup?.remove();
  activePopup = null;
}
function popup(title, detail, center, links) {
  clearPopup();
  const node = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  const text = document.createElement('small');
  text.textContent = detail;
  node.append(heading, text);
  node.className='map-detail';
  for (const [label,url] of links||[]) {
    const a=document.createElement('a');
    a.textContent=label;
    a.href=url;
    a.target='_blank';
    a.rel='noopener noreferrer';
    node.append(a);
  }
  activePopup = map.fallback ? map.popup(center,node)
    : new window.maplibregl.Popup({ closeOnClick:true }).setLngLat(center).setDOMContent(node).addTo(map);
  return activePopup;
}

function layerVisible(id, visible) {
  if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

const enabled = (key) => !!document.querySelector(`[data-layer="${key}"]`)?.checked;
let activeBase = 'street';
let simulatedMinute = 495;
let threeD = !map?.fallback;
let transit;
let sceneExtras;

function lighting() {
  if (!map?.getLayer('street')) return;
  const night = enabled('lighting') && (simulatedMinute < 370 || simulatedMinute > 1160);
  map.setPaintProperty('street', 'raster-brightness-max', night ? 0.42 : 1);
  map.setPaintProperty('aerial', 'raster-brightness-max', night ? 0.52 : 1);
  map.setLight({ anchor: 'map', color: night ? '#a1b5f5' : '#fff7e7', intensity: night ? 0.24 : 0.38, position: [1.15, 205, 38] });
}

function terrain() {
  const high = byId('graphics-quality').value === 'high';
  const source = high ? 'texture-elevation' : 'elevation';
  const exaggeration = high ? 1 : 1.08;
  const next = enabled('terrain') && threeD ? { source, exaggeration } : null;
  const current = map.getTerrain?.();
  if (current?.source !== next?.source || current?.exaggeration !== next?.exaggeration) map.setTerrain(next);
}
function viewMode() {
  byId('view').textContent = threeD ? '3D' : '2D';
  byId('view').setAttribute('aria-pressed', String(threeD));
  terrain();
  const showBuildings = activeBase !== 'history' && enabled('buildings');
  layerVisible('buildings', threeD && showBuildings);
  layerVisible('footprints', !threeD && showBuildings);
  sceneExtras?.updateView();
  capacity?.update();
}
function flyTo(place, showPopup = false) {
  if (!map?.loaded() && !map?.getLayer('street')) return;
  clearPopup();
  map.flyTo({ ...place, center: place.center, zoom: place.zoom || 15.7, bearing: place.bearing ?? -18, pitch: threeD ? (place.pitch ?? 56) : 0, duration: 1500, essential: false });
  if(showPopup && place.record!=null){
    const item=heritage.describe(null,place.record);
    popup(item.title,[...item.lines].join('\n'),place.center,item.links);
  } else if (showPopup) popup(place.name, place.text || 'Address search result', place.center);
}
byId('home').addEventListener('click', () => { transit?.stopFollow(); flyTo(overview); });
byId('view').addEventListener('click', () => {
  if (!map?.getLayer('street')) return;
  clearPopup();
  threeD = !threeD;
  viewMode();
  map.easeTo({ pitch: threeD ? 56 : 0, bearing: threeD ? -18 : 0, duration: 550 });
});
document.querySelectorAll('[data-base]').forEach((button) => button.addEventListener('click', () => {
  if (!map?.getLayer('street')) return;
  clearPopup();
  activeBase = button.dataset.base;
  document.querySelectorAll('[data-base]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
  layerVisible('street', activeBase === 'street');
  layerVisible('aerial', activeBase !== 'street');
  sceneExtras?.showHistory(activeBase === 'history');
  document.querySelector('.player').hidden = activeBase === 'history';
  refreshBuildings?.();
  viewMode();
}));

byId('texture-focus').addEventListener('click', ()=>{
  if (!sceneExtras) return;
  transit.stopFollow();
  if (activeBase==='history') document.querySelector('[data-base="street"]').click();
  if (!map.fallback) {
    threeD=true;
    document.querySelector('[data-layer="terrain"]').checked=true;
  }
  document.querySelector('[data-layer="buildings"]').checked=true;
  for (const [id,value] of [['building-style','neutral'],['graphics-quality','high']]) {
    byId(id).value=value;
    byId(id).dispatchEvent(new Event('change'));
  }
  viewMode();
  if (matchMedia('(max-width: 700px)').matches) panelOpen(false);
  flyTo({center:[174.77555,-41.28555],zoom:16.3,pitch:59,bearing:-25});
});

let tourIndex = 0;
const tourCard = byId('tour-card');
function updateTour() {
  const place = tourStops[tourIndex];
  byId('tour-step').textContent = `Guided tour · ${tourIndex + 1} of ${tourStops.length}`;
  byId('tour-title').textContent = place.name;
  byId('tour-text').textContent = place.text;
  byId('tour-prev').disabled = tourIndex === 0;
  byId('tour-next').textContent = tourIndex + 1 === tourStops.length ? 'Finish tour' : 'Next stop';
  flyTo(place);
}
byId('tour').addEventListener('click', () => {
  transit?.stopFollow();
  if (matchMedia('(max-width: 700px)').matches) panelOpen(false);
  tourIndex = 0;
  tourCard.hidden = false;
  updateTour();
});
byId('tour-close').addEventListener('click', () => { tourCard.hidden = true; });
byId('tour-prev').addEventListener('click', () => { tourIndex = Math.max(0, tourIndex - 1); updateTour(); });
byId('tour-next').addEventListener('click', () => {
  if (tourIndex + 1 === tourStops.length) { tourCard.hidden = true; return; }
  tourIndex += 1;
  updateTour();
});

const search = byId('search');
const results = byId('results');
const normal = (value) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
let searchSequence = 0;
function showResults(places, message = '') {
  results.replaceChildren();
  places.forEach((place) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = place.name;
    button.addEventListener('click', () => {
      transit?.stopFollow();
      if (matchMedia('(max-width: 700px)').matches) panelOpen(false);
      search.value = place.name;
      results.hidden = true;
      flyTo(place, true);
    });
    results.append(button);
  });
  if (message) {
    const item = document.createElement('p');
    item.textContent = message;
    results.append(item);
  }
  results.hidden = results.childElementCount === 0;
}
search.addEventListener('input', () => {
  searchSequence += 1;
  const term = normal(search.value);
  const places = term ? [...(heritage?.find(term,normal)||[]),...locations.filter(place=>normal(place.name).includes(term))].slice(0,7) : [];
  showResults(places, term && !places.length ? 'Press Enter to search addresses.' : '');
});
search.addEventListener('keydown', async (event) => {
  if (event.key === 'Escape') { searchSequence += 1; results.hidden = true; return; }
  if (event.key !== 'Enter' || !search.value.trim()) return;
  const local = results.querySelector('button');
  if (local) { local.click(); return; }
  const sequence = ++searchSequence;
  showResults([], 'Looking up that address…');
  const params = new URLSearchParams({ SingleLine: search.value.trim() + ', Wellington, New Zealand', countryCode: 'NZL', location: origin.join(','), searchExtent: '174.61,-41.43,174.99,-41.12', maxLocations: '5', outSR: '4326', f: 'json' });
  try {
    const data = await loadJSON('https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?' + params, { signal: AbortSignal.timeout(9000) });
    if (sequence !== searchSequence) return;
    const places = (data.candidates || []).filter((p) => p.score > 77 && p.location.x > 174.61 && p.location.x < 174.99 && p.location.y > -41.43 && p.location.y < -41.12).map((p) => ({ name: p.address, center: [p.location.x, p.location.y] }));
    showResults(places, places.length ? '' : 'No matching Wellington address found.');
  } catch {
    if (sequence === searchSequence) showResults([], 'Address lookup is unavailable. Try a landmark name.');
  }
});
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.search-wrap')) { searchSequence += 1; results.hidden = true; }
});

function addBuildings() {
  map.addSource('building-data', { type: 'geojson', data: empty(), tolerance: 0.3, maxzoom: 16 });
  map.addLayer({ id: 'footprints', type: 'fill', source: 'building-data', minzoom: 12.7, layout: { visibility: threeD ? 'none' : 'visible' }, paint: { 'fill-color': '#987a67', 'fill-opacity': 0.55 } });
  map.addLayer({
    id: 'buildings', type: 'fill-extrusion', source: 'building-data', minzoom: 12.7,
    paint: { 'fill-extrusion-color': defaultHeightColor, 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 1 },
  });
  byId('building-style').addEventListener('change', () => {
    const height = byId('building-style').value === 'height';
    const shade = byId('building-style').value === 'heritage';
    byId('heritage-legend').hidden=!shade;
    if(shade){
      if(activeBase==='history') document.querySelector('[data-base="street"]').click();
      if(!enabled('buildings')) document.querySelector('[data-layer="buildings"]').click();
    }
    if(!map.fallback) map.setPaintProperty('footprints','fill-opacity',shade ? .88 : .55);
    byId('height-legend').hidden = !height;
    map.setPaintProperty('buildings', 'fill-extrusion-color', shade ? colours : height ? heightRamp : defaultHeightColor);
    map.setPaintProperty('footprints', 'fill-color', shade ? colours : height ? heightRamp : '#987a67');
  });

  const endpoints = [
    `${wcc}/PropertyAndBoundaries/BuildingFootprints/MapServer/0/query`,
    'https://services.arcgis.com/xdsHIIxuCWByZiCB/arcgis/rest/services/LINZ_NZ_Building_Outlines/FeatureServer/0/query',
  ];
  const note = byId('building-note');
  note.textContent = 'Loading building footprints…';
  const snapshotBounds = [174.735, -41.346, 174.843, -41.247];
  let controller, manifest, current = '', revision=0;
  let wccUnavailable = false;
  const cache = new Map();
  let active=empty();
  function apply(data) {
    active=data;
    if (heritage) data.features.forEach(heritage.tag);
    inspect.buildings = indexPolygons(data.features);
    map.getSource('building-data').setData(data);
  }
  async function viewportBuildings() {
    const ticket = ++revision;
    controller?.abort();
    if (activeBase==='history' || (!enabled('buildings') && !Object.keys(planLayers).some(enabled))) {
      note.textContent='';
      return;
    }
    if (map.getZoom() < (map.fallback ? 14.7 : 12.7)) {
      if (current) { current=''; apply(empty()); }
      note.textContent='Zoom in to inspect buildings.';
      return;
    }
    const bounds = map.getBounds();
    const box = [bounds.getWest() - .0015, bounds.getSouth() - .0015, bounds.getEast() + .0015, bounds.getNorth() + .0015].map((value) => Number(value.toFixed(4)));
    const envelope = box.join(',');
    const [west, south, east, north] = snapshotBounds;
    let cached=empty();
    const outside = box[0]<west || box[1]<south || box[2]>east || box[3]>north;
    try {
      manifest ??= loadJSON('./data/buildings.json');
      const keys = (await manifest).filter(([,w,s,e,n])=>e>box[0] && n>box[1] && w<box[2] && s<box[3]).map(([key])=>key);
      if (ticket!==revision) return;
      const next=keys.join('|') || 'outside';
      if (current===next && !outside) return;
      const sets = await Promise.all(keys.map(key=>{
        if (!cache.has(key)) {
          const job=loadJSON('./data/buildings/'+key+'.bin').catch(error=>{cache.delete(key);throw error;});
          cache.set(key,job);
        }
        return cache.get(key);
      }));
      if (ticket!==revision) return;
      cached.features=sets.flat();
      for(const f of cached.features) f.properties.localRoof=true;
      if (current!==next) apply(cached);
      current=next;
      note.textContent=outside ? 'Zoom in for neighbourhood footprints.' : '';
      if (!outside || map.getZoom()<14.8 || transit?.following()) return;
    } catch {
      if (ticket!==revision) return;
      manifest=undefined;
      note.textContent='Some local footprints could not load.';
    }
    const cachedIds=new Set(cached.features.map(f=>f.properties.building_id));
    controller = new AbortController();
    const cancel = controller;
    try {
      let data;
      const indices = wccUnavailable ? [1] : [0, 1];
      for (const index of indices) {
        const params = new URLSearchParams({
          f: 'geojson', where: index === 0 ? 'approx_hei>0' : '1=1', geometry: envelope,
          geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects',
          inSR: '4326', outSR: '4326', geometryPrecision: '6', resultRecordCount: '2000',
          outFields: index === 0 ? 'approx_hei' : 'building_id,name',
        });
        try {
          const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(5500)]);
          const response = await loadJSON(endpoints[index] + '?' + params, { signal });
          if (!Array.isArray(response.features)) throw new Error('Invalid feature collection');
          data = { type: 'FeatureCollection', features: response.features.filter((feature) => feature.geometry).map((feature) => {
            const reported = feature.properties.approx_hei;
            return { ...feature, properties: { height: reported || 4.5, method: reported ? 'council' : 'illustrative', building_id: feature.properties.building_id || '', name: feature.properties.name || '' } };
          }) };
          if (cached.features.length) {
            const additions = data.features.filter((feature) => {
              if (index === 1) return !cachedIds.has(feature.properties.building_id);
              const coordinates = feature.geometry.coordinates;
              const ring = feature.geometry.type === 'MultiPolygon' ? coordinates[0]?.[0] : coordinates[0];
              if (!ring?.[0]) return false;
              const [lon, lat] = ring[0];
              return lon < west || lon > east || lat < south || lat > north;
            });
            data.features = [...cached.features, ...additions];
          }
          if (cancel.signal.aborted) return;
          note.textContent = index === 0 ? 'WCC approximate building heights. Move in closer for more footprints.' : 'Illustrative 4.5 m heights where a measured height is unavailable.';
          break;
        } catch (error) {
          if (cancel.signal.aborted) return;
          if (index === 0) wccUnavailable = true;
          if (index === 1) throw error;
        }
      }
      if (!data) return;
      current = 'external:'+envelope;
      apply(data);
    } catch {
      if (!cancel.signal.aborted) note.textContent = cached.features.length ? 'Showing the central city snapshot. Neighbourhood data is temporarily unavailable.' : 'Building data is temporarily unavailable.';
    }
  }

  refreshBuildings = viewportBuildings;
  refreshHeritageTags=()=>apply(active);
  map.on('moveend', viewportBuildings);
  document.querySelector('[data-layer="buildings"]').addEventListener('change', () => { viewMode(); viewportBuildings(); });
  viewportBuildings();
}

const planLoaded = new Set();
function planColor(id) {
  if (id !== 'zoning') return planLayers[id].color;
  return ['match',['get','DPZoneCode'], ...zones.slice(0,-1).flatMap(([codes,color])=>[codes,color]),zones.at(-1)[1]];
}
function addPlanning() {
  for (const [,color,label] of zones) {
    const item=document.createElement('span');
    item.style.setProperty('--swatch',color);
    item.textContent=label;
    byId('zone-legend').append(item);
  }
  for (const [id, config] of Object.entries(planLayers)) {
    map.addSource(id, { type: 'geojson', data: empty(), tolerance: 0.3 });
    map.addLayer({ id: id + '-fill', type: 'fill', source: id, layout: { visibility: 'none' }, paint: { 'fill-color': planColor(id), 'fill-opacity': id === 'zoning' ? .46 : id === 'height' ? .19 : .43 } }, 'footprints');
    map.addLayer({ id: id + '-edge', type: 'line', source: id, layout: { visibility: 'none' }, paint: { 'line-color': id==='height' ? '#b8691f' : config.color, 'line-width': id==='height' ? 1.6 : 1.1, 'line-opacity': .8, ...(id==='height' ? {'line-dasharray':[4,2]} : {}) } }, 'footprints');
    document.querySelector(`[data-layer="${id}"]`).addEventListener('change', () => setPlanLayer(id));
  }
}
async function setPlanLayer(id) {
  const visible = enabled(id);
  const current = planLayers[id];
  if (visible && !enabled('buildings')) refreshBuildings?.();
  if (id==='zoning') byId('zone-legend').hidden=!visible;
  layerVisible(id + '-fill', visible);
  layerVisible(id + '-edge', visible);
  if (!visible || planLoaded.has(id)) return;
  const note = byId('planning-note');
  note.textContent = 'Loading ' + current.label.toLowerCase() + '…';
  try {
    let data;
    try {
      data = await loadJSON('./data/' + id + '.geojson');
    } catch {
      const params = new URLSearchParams({ f: 'geojson', where: '1=1', geometry: '174.727,-41.341,174.844,-41.234', inSR: '4326', outSR: '4326', geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects', geometryPrecision: '6', resultRecordCount: '2000', outFields: '*' });
      data = await loadJSON(`${wcc}/2024DistrictPlan/2024DistrictPlan/MapServer/${current.code}/query?${params}`, { signal: AbortSignal.timeout(9000) });
    }
    if (!Array.isArray(data.features)) throw new Error('Layer unavailable');
    inspect[id] = indexPolygons(data.features);
    map.getSource(id).setData(data);
    planLoaded.add(id);
    note.textContent = '';
  } catch {
    document.querySelector(`[data-layer="${id}"]`).checked = false;
    if (id==='zoning') byId('zone-legend').hidden=true;
    layerVisible(id + '-fill', false);
    layerVisible(id + '-edge', false);
    note.textContent = current.label + ' is temporarily unavailable. The District Plan link above opens the source map.';
  }
}
function addEarthquakes() {
  map.addSource('earthquakes', { type: 'geojson', data: empty() });
  map.addLayer({ id: 'earthquakes', type: 'circle', source: 'earthquakes', layout: { visibility: 'none' },
    paint: { 'circle-color': '#f89572', 'circle-radius': ['interpolate', ['linear'], ['get', 'magnitude'], 1, 4, 5, 12, 7, 19], 'circle-opacity': .73, 'circle-stroke-width': 1.4, 'circle-stroke-color': '#551f1c' } });
  const toggle = document.querySelector('[data-layer="earthquakes"]');
  let lastLoad = 0;
  toggle.addEventListener('change', async () => {
    layerVisible('earthquakes', toggle.checked);
    if (!toggle.checked || Date.now() - lastLoad < 180_000) return;
    try {
      const data = await loadJSON('https://api.geonet.org.nz/quake?MMI=3', { signal: AbortSignal.timeout(9000) });
      const cutoff = Date.now() - 7 * 86400_000;
      data.features = data.features.filter((feature) => {
        const [x, y] = feature.geometry.coordinates;
        return Date.parse(feature.properties.time) >= cutoff && x > 173.7 && x < 176 && y > -42.25 && y < -40.2;
      });
      map.getSource('earthquakes').setData(data);
      lastLoad = Date.now();
      if (!data.features.length) byId('city-note').textContent = 'GeoNet shows no recent earthquakes in this area at the selected intensity threshold.';
    } catch {
      byId('city-note').textContent = 'The GeoNet feed is temporarily unavailable.';
      toggle.checked = false;
      layerVisible('earthquakes', false);
    }
  });
}

function featureClick(event) {
  clearPopup();
  const ids = ['heritage-sites','capacity-outline','vehicle-hit', 'traffic-counts', 'earthquakes', 'buildings', 'footprints', ...Object.keys(planLayers).map((id) => id + '-fill')].filter((id) => map.getLayer(id));
  const features = event.features ?? map.queryRenderedFeatures(event.point, { layers: ids });
  const vehicle = features.find((feature) => feature.layer.id === 'vehicle-hit');
  if (vehicle && transit) { transit.follow(vehicle.properties.tripKey); return; }
  transit?.stopFollow();
  const marker=features.find(f=>f.layer.id==='heritage-sites');
  if(marker){
    const item=heritage.describe(null,marker.properties.i);
    popup(item.title,[...item.lines].join('\n'),event.lngLat,item.links);
    return;
  }
  if(capacity?.inspect(event,features))return;
  const traffic = features.find((feature) => feature.layer.id === 'traffic-counts');
  if (traffic) {
    const p = traffic.properties;
    const number = new Intl.NumberFormat('en-NZ');
    const date = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const formatDate = (value) => date.format(new Date(value + 'T00:00:00Z'));
    const lines = [
      `${number.format(p.daily)} vehicles/day on average`,
      p.weekday == null ? null : `Weekdays ${number.format(p.weekday)} vehicles/day`,
      p.weekend == null ? null : `Weekends ${number.format(p.weekend)} vehicles/day`,
      `${p.days} complete survey days · ${formatDate(p.start)} to ${formatDate(p.end)}`,
    ].filter(Boolean);
    popup(p.name, lines.join('\n'), event.lngLat);
    return;
  }
  const quake=features.find(f=>f.layer.id==='earthquakes');
  if (quake) {
    const p=quake.properties;
    const date = new Date(p.time).toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland', dateStyle: 'medium', timeStyle: 'short' });
    popup(`Magnitude ${Number(p.magnitude).toFixed(1)}`, `${p.locality || 'Wellington region'} · ${date}`, event.lngLat);
    return;
  }
  const surface = map.fallback ? null : sceneExtras?.pick(event.point);
  const point = map.fallback ? event.lngLat : surface || event.lngLat.toArray();
  const lines = new Set();
  for (const id of Object.keys(planLayers)) {
    if (!enabled(id) || !inspect[id]) continue;
    for (const p of inspect[id](point)) lines.add(planDetail(id,p));
  }
  const plan = lines.size>0;
  const roof=features.find(f=>['footprints','buildings'].includes(f.layer.id));
  const building = (enabled('buildings') || plan) && activeBase!=='history' && ((!surface && roof?.properties) || inspect.buildings?.(point)[0]);
  if (building) {
    const method = { illustrative:'illustrative height', lidar:'2025 LiDAR estimate', council:'WCC estimate' }[building.method] || 'approximate';
    lines.add('Building · '+Number(building.height).toFixed(1)+' m · '+method);
  }
  if (surface && !building) lines.add('WCC 2022 model · no matching height at this point');
  const item=building && heritage?.describe(building);
  if (lines.size) popup(item?.title||(plan?'Mapped layers at this point':building?.name||'Building footprint'),
    [...(item?.lines||[]),...lines].join('\n'),event.lngLat,item?.links);
}
async function weather() {
  try {
    const params = new URLSearchParams({ latitude: '-41.289', longitude: '174.779', current: 'temperature_2m,wind_speed_10m,wind_direction_10m,weather_code', timezone: 'Pacific/Auckland' });
    const { current } = await loadJSON('https://api.open-meteo.com/v1/forecast?' + params, { signal: AbortSignal.timeout(9000) });
    const heading = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(current.wind_direction_10m / 45) % 8];
    byId('weather-icon').textContent = current.weather_code === 0 ? '☀' : current.weather_code >= 51 ? '☂' : '☁';
    byId('temperature').textContent = Math.round(current.temperature_2m) + '°C';
    byId('wind').textContent = heading + ' ' + Math.round(current.wind_speed_10m) + ' km/h · Open-Meteo';
    byId('wind').title = 'Current modelled conditions in central Wellington';
  } catch {
    byId('wind').textContent = 'Weather unavailable';
  }
}
weather();
setInterval(weather, 600_000);

if (map) {
  if (!map.fallback) map.addControl(new window.maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.on('load', () => {
    mapStatus.hidden = true;
    if (map.fallback) {
      document.body.classList.add('flat');
      byId('view').disabled = true;
      byId('view').title = '3D requires WebGL. This browser is showing the 2D view.';
      const input = document.querySelector('[data-layer="terrain"]');
      input.disabled = true;
      input.checked = false;
      input.closest('label').title = 'Terrain requires WebGL';
      document.querySelector('[data-layer="buildings"]').previousElementSibling.lastChild.textContent = ' Buildings';
      document.querySelector('[data-layer="trees"]').previousElementSibling.lastChild.textContent = ' Tree canopy';
    }
    viewMode();
    addBuildings();
    addPlanning();
    addEarthquakes();
    transit = setupTransit(map, loadJSON, (minute) => {
      const wasNight = simulatedMinute < 370 || simulatedMinute > 1160;
      const night = minute < 370 || minute > 1160;
      simulatedMinute = minute;
      if (wasNight !== night) lighting();
    });
    sceneExtras = setupSceneExtras(map, { loadJSON, is3D: () => threeD, flyTo, transport: transit, popup, applyTerrain: terrain });
    heritage=initHeritage(map,loadJSON,refreshHeritageTags);
    byId('heritage-view').onclick=()=>{
      showTab('city');
      byId('building-style').value='heritage';
      byId('building-style').dispatchEvent(new Event('change'));
    };
    capacity=setupCapacity(map,{flyTo,popup,clearPopup,is3D:()=>threeD,historic:()=>activeBase==='history',stop:()=>transit.stopFollow()});
    map.on('click', featureClick);
    byId('map-panel').addEventListener('change', clearPopup);
    byId('plan-view').addEventListener('click',()=>{
      clearPopup();
      transit?.stopFollow();
      if (threeD) byId('view').click();
      if (activeBase!=='street') document.querySelector('[data-base="street"]').click();
      if (enabled('buildings')) document.querySelector('[data-layer="buildings"]').click();
      if (!Object.keys(planLayers).some(enabled)) document.querySelector('[data-layer="zoning"]').click();
      if (matchMedia('(max-width: 700px)').matches) panelOpen(false);
    });
    document.querySelector('[data-layer="terrain"]').addEventListener('change', viewMode);
    document.querySelector('[data-layer="lighting"]').addEventListener('change', lighting);
  });
  map.on('error', () => {
    if (!mapStatus.hidden) mapStatus.textContent = 'A map source is taking longer than expected to load…';
  });
}
