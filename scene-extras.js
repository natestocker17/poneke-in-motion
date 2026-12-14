import { setupTexturedBuildings } from './textured-buildings.js';

const byId = (id) => document.getElementById(id);
const collection = (features = []) => ({ type: 'FeatureCollection', features });
const visible = (map, id, show) => map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');

const qualityPresets = {
  low: { pixelRatio: .85, waterFPS: 6, waves: 6, transitMs: 370 },
  balanced: { pixelRatio: 1.3, waterFPS: 15, waves: 10, transitMs: 200 },
  high: { pixelRatio: 1.75, waterFPS: 22, waves: 15, transitMs: 100 },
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

  return async (preset) => {
    quality = qualityPresets[preset];
    show = toggle.checked;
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

export function setupSceneExtras(map, { loadJSON, is3D, transport, applyTerrain }) {
  const water = setupWater(map, loadJSON);
  setupTraffic(map, loadJSON);
  const texture = setupTexturedBuildings(map, { loadJSON, is3D });

  const quality = byId('graphics-quality');
  const description = byId('quality-note');
  const descriptions = {
    low: 'Lower render resolution, slower waves.',
    balanced: 'Standard render resolution and wave motion.',
    high: '',
  };
  const validPreset = (name) => Object.hasOwn(qualityPresets, name);
  try {
    const prior = localStorage.getItem('poneke-graphics');
    if (validPreset(prior)) quality.value = prior;
    else if (matchMedia('(prefers-reduced-motion: reduce)').matches) quality.value = 'low';
  } catch { /* The menu still works when local storage is disabled. */ }

  const updateWater = () => water(quality.value);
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
    updateWater();
  }
  quality.addEventListener('change', applyQuality);
  document.querySelector('[data-layer="waves"]').addEventListener('change', updateWater);
  applyQuality();

  return {
    pick: texture.pick,
    updateView: texture.update,
  };
}
