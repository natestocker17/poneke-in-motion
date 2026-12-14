export const modeColours = { bus: '#3c58df', train: '#ffbc6a', ferry: '#69c8f2', cable: '#ed92ba' };
const colors = ['match', ['get', 'mode'], ...Object.entries(modeColours).flat(), '#ffffff'];
const modeNames = { bus: 'Bus', train: 'Train', ferry: 'Harbour ferry', cable: 'Cable car' };
const empty = () => ({ type: 'FeatureCollection', features: [] });
const element = (id) => document.getElementById(id);
const formatDay = new Intl.DateTimeFormat('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const wellingtonDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' });
const wellingtonTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });


// The same high-resolution artwork is used in MapLibre, Leaflet and the key.
const icons = new Map();
export function vehicleIcon(mode) {
  if (icons.has(mode)) return icons.get(mode);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const c=canvas.getContext('2d');
  c.scale(3,3);
  const bg=modeColours[mode], ink=mode==='bus'?'#fff':'#102634';
  const fill=(d,color=ink)=>{c.fillStyle=color;c.fill(new Path2D(d));};
  const stroke=(d,width=2,color=ink)=>{c.strokeStyle=color;c.lineWidth=width;c.stroke(new Path2D(d));};
  const rect=(x,y,w,h,r,color=ink)=>{
    c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill();
  };
  c.lineCap=c.lineJoin='round';
  rect(0,0,32,32,9,'#102634');
  rect(1,1,30,30,8,'white');
  rect(2.5,2.5,27,27,6.5,bg);
  if (mode==='ferry') {
    rect(14,5,4,5,1);
    fill('M8 15L9 9H23L24 15L21 14V11H11V14Z');
    fill('M5 17L16 14L27 17L23 23H9Z');
    stroke('M16 17V21',1.6,bg);
    stroke('M6 25Q8.5 27 11 25Q13.5 23 16 25Q18.5 27 21 25Q23.5 23 26 25');
  } else if (mode==='cable') {
    // Wellington's funicular has stepped windows and runs on inclined rails.
    stroke('M6 27L27 19',2.2);
    fill('M5 14L26 6V16L5 24Z');
    for (let i=0;i<3;i++) rect(7+6.5*i,15-i*2.5,4.1,4.8,.6,bg);
    stroke('M6 11L25 4',1.8);
  } else if (mode==='train') {
    stroke('M10 21L6 27M22 21L26 27M10 25H22',2);
    rect(7,5,18,17,5);
    rect(9,8,14,7,2,bg);
    rect(10,17,3,3,1.5,bg);rect(19,17,3,3,1.5,bg);
  } else {
    rect(7,5,18,19,3);
    rect(9,24,3.5,3,1);rect(19.5,24,3.5,3,1);
    rect(12,6.5,8,1.6,.8,bg);
    rect(9,10,14,7,1,bg);
    rect(9,19,3,2.5,1,bg);rect(20,19,3,2.5,1,bg);
    stroke('M5 11V14M27 11V14',1.8);
  }
  const icon={pixels:c.getImageData(0,0,96,96),url:canvas.toDataURL()};
  icons.set(mode,icon);
  return icon;
}

const lengths = new WeakMap();
function along(shape) {
  if (!lengths.has(shape)) {
    const d=new Float64Array(shape.length);
    for(let i=1;i<shape.length;i++) {
      const [x,y]=shape[i], [a,b]=shape[i-1];
      d[i]=d[i-1]+Math.hypot((x-a)*Math.cos(y*Math.PI/180),y-b);
    }
    lengths.set(shape,d);
  }
  return lengths.get(shape);
}

export function positionOnTrip(shape, stamps, second) {
  const last = stamps.length - 1;
  if (second < stamps[0][0] || second > stamps[last][1]) return null;
  let low = 0;
  let high = last;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (stamps[mid][0] <= second) low = mid;
    else high = mid - 1;
  }
  const [, departure, index] = stamps[low];
  const next = stamps[low + 1];
  const progress = next && second > departure && next[0] > departure ? (second - departure) / (next[0] - departure) : 0;
  if (!progress || next[2]<=index) return shape[index];
  const d=along(shape);
  const target=d[index]+(d[next[2]]-d[index])*progress;
  low=index;
  high=next[2];
  while (low+1<high) {
    const mid=(low+high)>>>1;
    if (d[mid]<=target) low=mid;
    else high=mid;
  }
  const a=shape[low], b=shape[high];
  const t=(target-d[low])/(d[high]-d[low] || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function previousDate(day) {
  return new Date(Date.parse(day + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
}

export function setupTransit(map, loadJSON) {
  const clock = element('clock');
  const slider = element('time');
  const speed = element('speed');
  const play = element('play');
  const dateSelect = element('service-date');
  const status = element('transport-note');
  const counter = element('active-count');
  const followControl = element('follow-status');
  const activeModes = new Set(Object.keys(modeNames));
  let data;
  let dayTrips = [];
  let buckets;
  let running = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let seconds = Number(slider.value) * 60;
  let followed = null;
  let popup;
  let lastFrame = 0;
  let lastUpdate = 0;
  let refreshMs = 200;
  let markers = new Map();

  map.addSource('metlink-routes', { type: 'geojson', data: empty() });
  map.addLayer({ id: 'metlink-routes', type: 'line', source: 'metlink-routes', layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': colors, 'line-opacity': .65, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3] } }, 'footprints');
  map.addSource('metlink-vehicles', { type: 'geojson', data: empty() });
  for (const mode of Object.keys(modeNames)) {
    const icon=vehicleIcon(mode);
    if (!map.fallback) map.addImage('vehicle-'+mode,icon.pixels,{pixelRatio:3});
    const key=document.querySelector('[data-mode="'+mode+'"]').closest('label').querySelector('.mode-icon');
    key.style.backgroundImage='url('+icon.url+')';
  }
  map.addLayer({ id: 'vehicle-hit', type: 'symbol', source: 'metlink-vehicles', layout: {
    'icon-image': ['concat','vehicle-',['get','mode']],
    'icon-size': ['interpolate',['linear'],['zoom'],11,.52,15,.8,18,.98],
    'icon-allow-overlap':true, 'icon-ignore-placement':true,
  } });
  map.addLayer({ id: 'vehicle-label', type: 'symbol', source: 'metlink-vehicles', minzoom: 13.4, layout: {
    'text-field': ['get', 'code'], 'text-font': ['Open Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.45], 'text-anchor': 'top',
    'text-allow-overlap': false, 'text-ignore-placement': false,
  }, paint: { 'text-color': '#142b35', 'text-halo-color': '#f6faf5', 'text-halo-width': 1.6 } });

  const routesToggle = document.querySelector('[data-layer="routes"]');
  function syncVisibility() {
    map.setLayoutProperty('metlink-routes', 'visibility', routesToggle.checked ? 'visible' : 'none');
  }

  function updatePlay() {
    play.textContent = running ? 'Ⅱ' : '▶︎';
    play.setAttribute('aria-label', running ? 'Pause timetable' : 'Play timetable');
  }

  function stopFollow() {
    followed = null;
    followControl.hidden = true;
    popup?.remove();
    popup = null;
  }

  function routesForDate() {
    if (!data) return;
    const shapes = new Set();
    const features = [];
    for (const { record } of dayTrips) {
      const [routeId, , shapeIndex] = record;
      const [code, mode] = data.routes[routeId];
      const key = routeId + '-' + shapeIndex;
      if (!activeModes.has(mode) || shapes.has(key)) continue;
      shapes.add(key);
      features.push({ type: 'Feature', properties: { code, mode }, geometry: { type: 'LineString', coordinates: data.shapes[shapeIndex] } });
    }
    map.getSource('metlink-routes').setData({ type: 'FeatureCollection', features });
  }

  function timeline() {
    if (!data) return;
    buckets=Array.from({length:288},()=>[]);
    for (const trip of dayTrips) {
      const {record,secondOffset}=trip;
      if (!activeModes.has(data.routes[record[0]][1])) continue;
      const times=record[4];
      const first=Math.max(0,Math.floor((times[0][0]-secondOffset)/300));
      const last=Math.min(287,Math.floor((times.at(-1)[1]-secondOffset)/300));
      for (let i=first;i<=last;i++) buckets[i].push(trip);
    }
    const counts=Array.from({length:96},(_,i)=>{
      const second=(i*3+1.5)*300;
      return buckets[i*3+1].filter(({record,secondOffset})=>{
        const times=record[4], at=second+secondOffset;
        return times[0][0]<=at && times.at(-1)[1]>=at;
      }).length;
    });
    const peak=Math.max(1,...counts);
    element('activity').replaceChildren(...counts.map(count=>{
      const bar=document.createElement('i');
      bar.style.height=(100*count/peak)+'%';
      return bar;
    }));
    element('day-label').textContent=dateSelect.selectedOptions[0].textContent;
  }

  function switchDate() {
    if (!data) return;
    const today = new Set(data.days[dateSelect.value]);
    const yesterday = new Set(data.days[previousDate(dateSelect.value)]);
    dayTrips = data.trips.flatMap((record, i) => {
      const list = [];
      if (today.has(record[1])) list.push({ record, secondOffset: 0, key: String(i) });
      if (yesterday.has(record[1]) && record[4].at(-1)[1] >= 86400) list.push({ record, secondOffset: 86400, key: 'p' + i });
      return list;
    });
    status.textContent = `${Object.keys(data.routes).length} selected routes from the published Metlink timetable. Positions are simulated between stops.`;
    stopFollow();
    timeline();
    routesForDate();
    render();
  }

  function follow(key) {
    const vehicle = markers.get(String(key));
    if (!vehicle) return;
    stopFollow();
    const { properties, geometry } = vehicle;
    const content = document.createElement('div');
    const header = document.createElement('strong');
    const detail = document.createElement('small');
    header.textContent = `${modeNames[properties.mode]} ${properties.code}`;
    detail.textContent = properties.headsign ? `To ${properties.headsign} · scheduled` : 'Metlink timetable playback';
    content.append(header, detail);
    followed = String(key);
    followControl.hidden = false;
    popup = map.fallback ? map.popup(geometry.coordinates, content, { closeButton: false })
      : new window.maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12 })
        .setLngLat(geometry.coordinates).setDOMContent(content).addTo(map);
    map.easeTo({ center: geometry.coordinates, zoom: Math.max(14.7, map.getZoom()), duration: 500 });
  }

  function render() {
    const minute = Math.floor(seconds / 60);
    const hour = Math.floor(minute / 60);
    clock.textContent = String(hour).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
    slider.value = minute;
    element('activity').style.setProperty('--elapsed',minute/14.4+'%');
    if (!buckets) return;

    const bounds=map.getBounds();
    const nextMarkers = new Map();
    let cityCount = 0;
    for (const { record, secondOffset, key } of buckets[Math.floor(seconds/300)]) {
      const [routeId, , shapeIndex, headsign, times] = record;
      const [code, mode] = data.routes[routeId];
      if (!activeModes.has(mode)) continue;
      const position = positionOnTrip(data.shapes[shapeIndex], times, seconds + secondOffset);
      if (!position) continue;
      const [x,y]=position;
      const inside=x>=bounds.getWest() && x<=bounds.getEast() && y>=bounds.getSouth() && y<=bounds.getNorth();
      if (inside) cityCount++;
      if (!inside && key!==followed) continue;
      nextMarkers.set(key, { type: 'Feature', properties: { code, mode, headsign, tripKey: key }, geometry: { type: 'Point', coordinates: position } });
    }
    markers = nextMarkers;
    counter.textContent = `${cityCount} in view`;
    map.getSource('metlink-vehicles').setData({ type: 'FeatureCollection', features: [...markers.values()] });

    if (followed !== null) {
      const vehicle = markers.get(followed);
      if (!vehicle) { stopFollow(); return; }
      const position = vehicle.geometry.coordinates;
      popup.setLngLat(position);
      const center=map.getCenter();
      if (running && Math.hypot((center.lng-position[0])*83500,(center.lat-position[1])*111320)>8) {
        map.easeTo({ center: position, duration: 250 });
      }
    }
  }

  function tick(stamp) {
    if (document.hidden) { lastFrame=stamp; requestAnimationFrame(tick); return; }
    if (lastFrame && running) seconds = (seconds + Math.min(250, stamp - lastFrame) / 1000 * Number(speed.value)) % 86400;
    lastFrame = stamp;
    if (running && stamp - lastUpdate >= refreshMs) {
      lastUpdate = stamp;
      render();
    }
    requestAnimationFrame(tick);
  }

  play.addEventListener('click', () => { running = !running; updatePlay(); });
  slider.addEventListener('input', () => { seconds = Number(slider.value) * 60; running = false; updatePlay(); render(); });
  dateSelect.addEventListener('change', switchDate);
  element('now').addEventListener('click', () => {
    const now = new Date();
    const day = wellingtonDay.format(now);
    const [hours, minutes] = wellingtonTime.format(now).split(':').map(Number);
    seconds = hours * 3600 + minutes * 60;
    if (data?.days[day]) {
      dateSelect.value = day;
      switchDate();
    } else {
      render();
      status.textContent = 'The timetable snapshot does not cover today. Playback uses the selected service date.';
    }
  });
  element('stop-follow').addEventListener('click', stopFollow);
  map.on('dragstart', () => { if (followed) stopFollow(); });
  document.querySelectorAll('[data-mode]').forEach((box) => box.addEventListener('change', () => {
    if (box.checked) activeModes.add(box.dataset.mode);
    else activeModes.delete(box.dataset.mode);
    timeline();
    routesForDate();
    render();
  }));
  routesToggle.addEventListener('change', syncVisibility);

  updatePlay();
  map.on('moveend',()=>{ if (!followed) render(); });
  loadJSON('./data/transit.bin').then((value) => {
    data = value;
    const days = Object.keys(data.days);
    for (const day of days) {
      const option = document.createElement('option');
      option.value = day;
      option.textContent = formatDay.format(new Date(day + 'T00:00:00Z'));
      dateSelect.append(option);
    }
    const today = wellingtonDay.format(new Date());
    dateSelect.value = data.days[today] ? today : days.find((day) => day > today) || days.at(-1);
    switchDate();
  }).catch(() => {
    status.textContent = 'The Metlink timetable snapshot could not load.';
    counter.textContent = 'Unavailable';
  });
  requestAnimationFrame(tick);
  return {
    follow, stopFollow, following: () => followed !== null,
    setRefreshMs(value) { refreshMs = value; },
  };
}
