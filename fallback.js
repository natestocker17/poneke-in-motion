// Keep the data tools available on browsers without a working WebGL context.
import { zoneColour } from './spatial.js';
import { legend } from './heritage.js';
import { modeColours } from './transit.js';
import { trafficRadius } from './scene-extras.js';

export function createFallback(overview, bounds) {
  const L = window.L;
  if (!L) return null;
  const container = document.getElementById('map');
  container.replaceChildren();
  for (const name of [...container.classList]) {
    if (name.startsWith('maplibregl-')) container.classList.remove(name);
  }

  const ll = (pair) => [pair[1], pair[0]];
  const base = L.map(container, { zoomControl: false, zoomSnap: .25, maxBounds: bounds.map(ll), minZoom: 10.75, maxZoom: 19, preferCanvas: true })
    .setView(ll(overview.center), overview.zoom+1);
  L.control.zoom({ position: 'topright' }).addTo(base);
  base.attributionControl.setPrefix(false);
  const harbourPane = base.createPane('harbour');
  harbourPane.style.zIndex = 290;
  base.createPane('historical');
  base.getPane('historical').style.zIndex = 250;
  base.createPane('planning');
  base.getPane('planning').style.zIndex = 380;
  base.createPane('footprints');
  base.getPane('footprints').style.zIndex = 395;
  base.createPane('models').style.zIndex = 398;
  base.getPane('models').style.pointerEvents='none';
  let obliqueJob;
  let oblique;
  let obliqueVisible=false;
  base.createPane('vehicles');
  base.getPane('vehicles').style.zIndex = 420;
  const layers = new Map();
  const data = new Map();
  const callbacks = new Map();
  const harbourCanvas = document.createElement('canvas');
  harbourCanvas.className = 'harbour-animation';
  harbourCanvas.setAttribute('aria-hidden', 'true');
  harbourCanvas.hidden = true;
  harbourPane.append(harbourCanvas);
  const waterContext = harbourCanvas.getContext('2d');
  let harbourData;
  let harbourPath;
  base.on('move zoom resize', () => { harbourPath = undefined; });

  function emit(event, value) {
    for (const fn of callbacks.get(event) || []) fn(value);
  }
  function raster(id, url, attribution) {
    const layer = L.tileLayer(url, { attribution, maxNativeZoom: 19, maxZoom: 19 });
    layers.set(id, { instance: layer, visible: id === 'aerial', config: { id, type: 'raster' } });
    if (id === 'aerial') layer.addTo(base);
  }
  raster('street', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', 'World Topographic Map &copy; Esri and data contributors');
  raster('aerial', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', '&copy; Esri and imagery contributors');
  base.on('click',e=>emit('click',{lngLat:[e.latlng.lng,e.latlng.lat],features:[]}));
  let lastZoom = base.getZoom();
  base.on('moveend', (e) => {
    const zoom = base.getZoom();
    if (Math.floor(lastZoom) !== Math.floor(zoom) || (lastZoom < 12.7) !== (zoom < 12.7)) {
      for (const layer of layers.values()) if (layer.config.minzoom) render(layer);
    }
    lastZoom = zoom;
    emit('moveend', e);
  });
  base.on('dragstart', (e) => emit('dragstart', e));

  function featureColor(layer, feature) {
    const id = layer.config.id;
    const p = feature.properties;
    if(id==='capacity-outline')return p.color;
    if(id==='heritage-sites'|| (id==='footprints' && layer.color?.[0]==='match'))return (legend[p.heritageKind]||legend.unknown)[0];
    if (id.startsWith('vehicle-') || id === 'metlink-routes') return modeColours[p.mode] || '#fff';
    if (id === 'footprints' && Array.isArray(layer.color)) {
      return p.height >= 62 ? '#7f4267' : p.height >= 30 ? '#d66c62' : p.height >= 12 ? '#e8a879' : '#ebd6aa';
    }
    if (id === 'zoning-fill') return zoneColour(p.DPZoneCode);
    return typeof layer.color === 'string' ? layer.color : '#b18bbb';
  }

  function render(layer) {
    const config = layer.config;
    const visible = layer.visible && (!config.minzoom || base.getZoom() >= config.minzoom);
    if (config.type === 'raster') {
      if (visible && !base.hasLayer(layer.instance)) layer.instance.addTo(base);
      if (!visible && base.hasLayer(layer.instance)) layer.instance.remove();
      return;
    }
    if (config.id==='vehicle-hit' && visible) {
      if (!layer.instance) {
        layer.instance=L.layerGroup().addTo(base);
        layer.points=new Map();
      }
      const keep=new Set();
      for (const feature of data.get(config.source).value.features) {
        const key=feature.properties.tripKey;
        const pos=ll(feature.geometry.coordinates);
        keep.add(key);
        const existing=layer.points.get(key);
        if (existing) {existing.setLatLng(pos);continue;}
        const marker=L.circleMarker(pos,{pane:'vehicles',radius:5.5,color:'#fff',weight:1.5,fillColor:featureColor(layer,feature),fillOpacity:1,bubblingMouseEvents:false});
        marker.on('click',e=>emit('click',{lngLat:[e.latlng.lng,e.latlng.lat],features:[{...feature,layer:{id:config.id}}]}));
        layer.points.set(key,marker);
        layer.instance.addLayer(marker);
      }
      for (const [key,marker] of layer.points) if (!keep.has(key)) {
        layer.instance.removeLayer(marker);
        layer.points.delete(key);
      }
      return;
    }
    if (layer.instance) {
      layer.instance.remove();
      layer.instance = null;
    }
    if (!visible || config.type === 'fill-extrusion' || config.type === 'symbol') return;
    const pane = (['vehicle-hit','traffic-counts','capacity-outline','heritage-sites'].includes(config.id)) ? 'vehicles'
      : (config.id === 'footprints' || config.id === 'earthquakes' ? 'footprints' : 'planning');
    const collection = data.get(config.source)?.value;
    if (!collection?.features?.length) return;
    layer.instance = L.geoJSON(collection, {
      bubblingMouseEvents:false,
      pane,
      interactive: !config.id.endsWith('-edge') && config.id !== 'metlink-routes' && config.id !== 'tree-canopy',
      style(feature) {
        const color = featureColor(layer, feature);
        if (config.type === 'line') return { color, weight: config.id === 'metlink-routes' ? 2 : config.paint['line-width'], dashArray: config.id==='height-edge' ? '6 3' : undefined, opacity: .75, fill: false };
        return { fillColor: color, fillOpacity: layer.color?.[0]==='match' && config.id==='footprints' ? .88 : config.paint?.['fill-opacity'] ?? .4, stroke: false };
      },
      pointToLayer(feature, latlng) {
        const quake = config.id === 'earthquakes';
        const traffic = config.id === 'traffic-counts';
        const radius = traffic ? trafficRadius(feature.properties.daily) : (quake ? Math.min(14, 3 + feature.properties.magnitude) : 6);
        return L.circleMarker(latlng, { pane, radius, bubblingMouseEvents:false, color: traffic ? '#fff7ec' : '#25414d', fillColor: featureColor(layer, feature), weight: 1.4, fillOpacity: traffic ? .73 : .93 });
      },
      onEachFeature(feature, path) {
        path.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          emit('click', { lngLat: [e.latlng.lng, e.latlng.lat], features: [{ ...feature, layer: { id: config.id } }] });
        });
      },
    }).addTo(base);
  }

  const facade = {
    fallback: true,
    loaded: () => true,
    on(event, fn) {
      if (event === 'load') queueMicrotask(fn);
      else {
        if (!callbacks.has(event)) callbacks.set(event, []);
        callbacks.get(event).push(fn);
      }
    },
    getZoom: () => base.getZoom(),
    getMaxBounds: () => bounds,
    getMinZoom: () => base.getMinZoom(),
    setMaxBounds: box => base.setMaxBounds(box.map(ll)),
    setMinZoom: zoom => base.setMinZoom(zoom),
    getBounds: () => base.getBounds(),
    getCenter: () => base.getCenter(),
    getLayer: (id) => layers.get(id)?.config,
    setLayoutProperty(id, property, value) {
      if (property !== 'visibility' || !layers.has(id)) return;
      const layer = layers.get(id);
      if (layer.visible === (value!=='none')) return;
      layer.visible = value !== 'none';
      render(layer);
    },
    setPaintProperty(id, property, value) {
      const layer = layers.get(id);
      if (!layer) return;
      if (property.endsWith('-color')) {
        layer.color = value;
        render(layer);
      } else if (property === 'fill-opacity' && id === 'capacity-outline') {
        layer.config.paint[property]=value;
        layer.instance?.setStyle({fillOpacity:value});
      } else if (property === 'raster-opacity') {
        layer.instance.setOpacity(value);
      } else if (property === 'raster-brightness-max') {
        const tiles = layer.instance?.getContainer();
        if (tiles) tiles.style.filter = value < 1 ? `brightness(${value + .15})` : '';
      }
    },
    async showOblique(loadJSON) {
      obliqueVisible=true;
      obliqueJob ??= loadJSON('./data/oblique.json').then(bounds=>new Promise((resolve,reject)=>{
        const image=new Image();
        image.onload=()=>resolve(L.imageOverlay(image,bounds,{pane:'models',interactive:false}));
        image.onerror=()=>reject(Error('Oblique image unavailable'));
        image.src='./data/oblique.webp';
      })).catch(error=>{obliqueJob=null;throw error;});
      oblique=await obliqueJob;
      if (obliqueVisible && !base.hasLayer(oblique)) oblique.addTo(base);
    },
    clearOblique() { obliqueVisible=false; oblique?.remove(); },
    addHistoricalImage(id, url, coordinates, attribution) {
      const bounds = [ll(coordinates[3]), ll(coordinates[1])];
      const instance = L.imageOverlay(url, bounds, { pane: 'historical', attribution, interactive: false });
      layers.set(id, { config: { id, type: 'raster' }, instance, visible: false });
    },
    setHarbourWater(data) {
      harbourData = data;
      harbourPath = undefined;
    },
    showHarbourWater(show) {
      harbourCanvas.hidden = !show;
    },
    paintHarbourWater(texture, maxRatio) {
      if (!harbourData || harbourCanvas.hidden) return;
      const size = base.getSize();
      L.DomUtil.setPosition(harbourCanvas, base.containerPointToLayerPoint([0, 0]));
      const ratio = Math.min(devicePixelRatio || 1, maxRatio);
      const width = Math.round(size.x * ratio);
      const height = Math.round(size.y * ratio);
      if (harbourCanvas.width !== width || harbourCanvas.height !== height) {
        harbourCanvas.width = width;
        harbourCanvas.height = height;
        harbourCanvas.style.width = size.x + 'px';
        harbourCanvas.style.height = size.y + 'px';
      }
      if (!harbourPath) {
        harbourPath = new Path2D();
        for (const feature of harbourData.features) {
          const { type, coordinates } = feature.geometry;
          const polygons = type === 'Polygon' ? [coordinates] : coordinates;
          for (const polygon of polygons) {
            for (const ring of polygon) {
              ring.forEach((coord, index) => {
                const { x, y } = base.latLngToContainerPoint(ll(coord));
                if (index === 0) harbourPath.moveTo(x, y);
                else harbourPath.lineTo(x, y);
              });
              harbourPath.closePath();
            }
          }
        }
      }
      waterContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      waterContext.clearRect(0, 0, size.x, size.y);
      waterContext.save();
      waterContext.clip(harbourPath, 'evenodd');
      waterContext.fillStyle = waterContext.createPattern(texture, 'repeat');
      waterContext.fillRect(0, 0, size.x, size.y);
      waterContext.restore();
    },
    setLight() {},
    setTerrain() {},
    addControl() {},
    addSource(id, config) {
      data.set(id, { value: config.data, setData(value) {
        this.value = value;
        for (const layer of layers.values()) if (layer.config.source === id) render(layer);
      } });
    },
    getSource: (id) => data.get(id),
    addLayer(config) {
      const color = config.paint?.[config.type + '-color'];
      layers.set(config.id, { config, color, visible: config.layout?.visibility !== 'none' });
      render(layers.get(config.id));
    },
    flyTo(options) {
      base.flyTo(ll(options.center), options.zoom ? options.zoom+1 : base.getZoom(), { duration: 1 });
    },
    easeTo(options) {
      if (!options.center) return;
      base.setView(ll(options.center), options.zoom ?? base.getZoom(), { animate: false });
    },
    popup(center, node, { closeButton = true } = {}) {
      const instance = L.popup({ closeButton, closeOnClick: true, autoPan: false }).setLatLng(ll(center)).setContent(node).openOn(base);
      return { remove: () => instance.remove(), setLngLat: (point) => instance.setLatLng(ll(point)) };
    },
  };
  return facade;
}
