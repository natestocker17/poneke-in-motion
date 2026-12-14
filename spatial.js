export const zones = [
  [['CCZ','MCZ','LCZ','NCZ'], '#a65cd4', 'Centres'],
  [['HRZ'], '#e47b46', 'High density'],
  [['MRZ','LLRZ'], '#f4c452', 'Other residential'],
  [['OSZ','NOSZ','SARZ','WTBZ'], '#45a56d', 'Open space & recreation'],
  [['GIZ','PORTZ','MUZ'], '#4287bb', 'Industry, port & mixed use'],
  [[], '#8b879d', 'Other'],
];

export function zoneColour(code) {
  return (zones.find(([codes])=>codes.includes(code)) || zones.at(-1))[1];
}

function inside([x,y],ring) {
  let result = false;
  for (let i=0,j=ring.length-1; i<ring.length; j=i++) {
    const [ax,ay] = ring[i], [bx,by] = ring[j];
    if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) result = !result;
  }
  return result;
}

// Index individual polygons once, so inspection works across overlapping
// layers, including transparent footprints underneath the city model.
export function indexPolygons(features, useGrid=false) {
  const polygons = [];
  // Capacity can query thousands of centres during a single pan. Only test
  // polygons intersecting the same 0.01 degree cell, in source order.
  const grid = new Map();
  const cell = x => Math.floor(x*100);
  const key = (x,y) => x*36000+y;
  for (const {geometry,properties} of features) {
    if (!geometry) continue;
    const parts = geometry.type==='Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const rings of parts) {
      if (!rings?.[0]?.length) continue;
      let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
      for (const [x,y] of rings[0]) {
        w=Math.min(w,x); s=Math.min(s,y); e=Math.max(e,x); n=Math.max(n,y);
      }
      const entry={w,s,e,n,rings,properties};
      if (!useGrid) polygons.push(entry);
      else for(let i=cell(w);i<=cell(e);i++) for(let j=cell(s);j<=cell(n);j++){
        const id=key(i,j);
        if(!grid.has(id)) grid.set(id,[]);
        grid.get(id).push(entry);
      }
    }
  }
  return point=>{
    const [x,y] = point;
    const found = [];
    const candidates=useGrid ? grid.get(key(cell(x),cell(y))) || [] : polygons;
    for (const {w,s,e,n,rings,properties} of candidates) {
      if (x<w || x>e || y<s || y>n) continue;
      if (inside(point,rings[0]) && !rings.slice(1).some(hole=>inside(point,hole))) found.push(properties);
    }
    return found;
  };
}

export function planDetail(id,p) {
  const label = {
    zoning: p.DPZone,
    height: 'Height control · '+(p.HeightControl_Metres==null ? p.Name : p.HeightControl_Metres+' m'),
    flood: 'Flood inundation · '+p.DP_HazardRanking,
    tsunami: 'Tsunami · '+p.DP_HazardRanking,
    'heritage-areas':'SCHED3 · '+p.DPRef+' · '+p.Name,
    heritage: 'Heritage · '+p.Name
  }[id];
  return [label, p.Status].filter(Boolean).join(' · ');
}
