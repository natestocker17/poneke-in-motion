import {indexPolygons} from './spatial.js';

export const legend={
  listed:['#b11c55','Listed building · SCHED1'],
  contributing:['#007d79','Contributing · SCHED3'],
  excluded:['#e59a28','Non-heritage · SCHED3'],
  uncertain:['#8360ae','In area · status unconfirmed'],
  none:['#b8c4cc','No SCHED1 or SCHED3 match'],
  unknown:['#77818a','Outside assessed roofs']
};
export const colours=['match',['get','heritageKind'],...Object.entries(legend).flatMap(([key,[color]])=>[key,color]),legend.unknown[0]];
const architects={'44':'Gray Young, Morton & Young','179':'William Clayton','67.1':'Henry Eli White'};
const eplan='https://eplan.wellington.govt.nz/proposed/rules/0/214/0/0/0/0';

export function details(index,hit){
  const lines=new Set(),links=new Map([['WCC ePlan',eplan]]);
  let title;
  const areas=new Set(hit.areas);
  for(const i of hit.records){
    const p=index.records[i];
    if(p.kind!=='listed'){
      areas.add(p.ref);
      lines.add(legend[p.kind][1]+' · '+p.status);
      continue;
    }
    title ||= p.name;
    if(title!==p.name) lines.add(p.name);
    lines.add('SCHED1 · '+p.ref+' · '+p.status);
    if(p.address) lines.add(p.address);
    if(p.year) lines.add('Built c. '+p.year+' · WCC inventory');
    if(architects[p.ref]) lines.add('Architect · '+architects[p.ref]);
    if(p.scope) lines.add('Protection · '+p.scope);
    if(p.hnz) lines.add('HNZPT · '+p.hnz);
    const url=p.report||p.inventory||'https://wellingtoncityheritage.org.nz/search-results?tpl=&q='+encodeURIComponent(p.address||p.name);
    links.set((p.report?'Heritage report':'Search inventory')+' · '+p.ref,url);
  }
  if(hit.kind==='uncertain') lines.add('Check SCHED3 for contribution status.');
  for(const ref of areas){
    const name=index.areas[ref];
    title ||= name;
    lines.add('SCHED3 · '+ref+' · '+name);
  }
  return {title,lines,links};
}

// A SCHED3 point can identify a roof spanning the boundary even when
// the area polygon covers less than half of it.
export function areaMembers(index){
  const members=new Map(Object.keys(index.areas).map(ref=>[ref,new Set()]));
  for(const [id,roof] of Object.entries(index.roofs)){
    for(const ref of roof.areas) members.get(ref)?.add(id);
    for(const i of roof.records){
      const p=index.records[i];
      if(p.kind!=='listed') members.get(p.ref)?.add(id);
    }
  }
  return members;
}

function areaView(feature){
  const points=feature.geometry.coordinates.flat(feature.geometry.type==='Polygon'?1:2);
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const w=Math.min(...xs),e=Math.max(...xs),s=Math.min(...ys),n=Math.max(...ys);
  const width=Math.max(240,innerWidth-(innerWidth>700?390:70));
  const height=Math.max(220,innerHeight-270);
  const scale=Math.min(width*360/(512*(e-w)),height*270/(512*(n-s)));
  const zoom=Math.max(13.9,Math.min(17.5,Math.log2(scale)));
  const shift=innerWidth>700 ? 135*360/(512*2**zoom) : 0;
  return {center:[(w+e)/2-shift,(s+n)/2],zoom,bearing:0,pitch:25};
}

export function initHeritage(map,loadJSON,apply,focus){
  let index,failed=false;
  const selectors=document.querySelectorAll('.area-filter');
  let selected='', members, coastal=[], previousStyle;
  const style=document.getElementById('building-style');
  const legendBox=document.getElementById('heritage-legend');
  for (const [color,label] of Object.values(legend)){
    const row=document.createElement('div');
    row.style.setProperty('--colour',color);
    row.textContent=label;
    legendBox.append(row);
  }
  const points=document.querySelector('[data-layer="heritage-sites"]');
  map.addSource('schedule',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'heritage-sites',type:'circle',source:'schedule',layout:{visibility:'none'},paint:{
    'circle-color':colours,'circle-stroke-color':'#fff','circle-stroke-width':1.4,
    'circle-radius':['interpolate',['linear'],['zoom'],11,3,17,7]
  }},'vehicle-hit');
  points.addEventListener('change',()=>map.setLayoutProperty('heritage-sites','visibility',points.checked?'visible':'none'));
  map.addSource('selected-area',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'selected-area-edge',type:'line',source:'selected-area',
    paint:{'line-color':'#a966de','line-width':2.5}},'footprints');
  Promise.all([loadJSON('./data/heritage-index.json'),loadJSON('./data/heritage-areas.geojson'),
    loadJSON('./data/heritage-coastal.geojson')]).then(([data,boundaries,extra])=>{
    index=data;
    coastal=extra.features;
    for(const {properties:p} of coastal){
      index.roofs[p.building_id]={records:[],areas:[p.area],kind:'uncertain'};
    }
    members=areaMembers(index);
    const areas=new Map(boundaries.features.map(f=>[f.properties.DPRef,f]));
    const markers=data.records.map((p,i)=>({
      type:'Feature',geometry:{type:'Point',coordinates:p.xy},properties:{i,heritageKind:p.kind}
    }));
    function update(){
      const area=areas.get(selected);
      const inside=area && indexPolygons([area]);
      const ids=members.get(selected);
      const records=new Set();
      if(ids) for(const id of ids) for(const i of index.roofs[id].records) records.add(i);
      map.getSource('schedule').setData({type:'FeatureCollection',features:area ? markers.filter((f,i)=>
        records.has(i)||inside(f.geometry.coordinates).length) : markers});
      map.getSource('selected-area').setData({type:'FeatureCollection',features:area?[area]:[]});
      for(const note of document.querySelectorAll('.area-summary')){
        note.textContent=!area?'':ids.size ? ids.size+' matched roof'+(ids.size===1?'':'s')+' · SCHED3 '+selected :
          'No matching roofs in the snapshot. The outline shows the heritage area.';
      }
      apply();
    }
    const options=Object.entries(data.areas).sort((a,b)=>a[1].localeCompare(b[1],'en-NZ'));
    for(const select of selectors){
      for(const [ref,name] of options) select.add(new Option(name.replace(/ Heritage Area$/i,''),ref));
      select.disabled=false;
      select.onchange=()=>{
        if(!selected)previousStyle=style.value;
        selected=select.value;
        for(const other of selectors) other.value=selected;
        if(selected) style.value='heritage';
        else if(style.value==='heritage') style.value=previousStyle;
        style.dispatchEvent(new Event('change'));
        update();
        if(selected)focus(areaView(areas.get(selected)));
      };
    }
    update();
  }).catch(error=>{
    console.warn(error);failed=true;
    document.getElementById('heritage-warning').textContent='Heritage data unavailable. Reload the page to retry.';
    document.getElementById('heritage-legend').textContent='Heritage data unavailable. Grey means unassessed.';
  });
  return {
    filter(features){
      if(!selected)return features;
      const ids=members.get(selected);
      return features.filter(f=>f.properties.localRoof && ids.has(String(f.properties.building_id)))
        .concat(coastal.filter(f=>f.properties.area===selected));
    },
    tag(f){
      const p=f.properties;
      p.heritageKind=index?.roofs[p.building_id]?.kind || (index && p.localRoof?'none':'unknown');
    },
    describe(building,record){
      if(!index)return null;
      const hit=record!=null?{records:[record],areas:[]}:index.roofs[building?.building_id];
      if(hit)return details(index,hit);
      if(building && document.getElementById('building-style').value==='heritage'){
        return {lines:[legend[building.heritageKind||'unknown'][1],'Check the ePlan for other protections.'],links:new Map([['WCC ePlan',eplan]])};
      }
    },
    find(term,normal){
      if(!index || failed || term.length<2)return [];
      const seen=new Set(),result=[];
      index.records.forEach((p,i)=>{
        if(p.kind!=='listed'||seen.has(p.ref)||result.length===6)return;
        if(!normal([p.name,p.address,'SCHED1 '+p.ref].join(' ')).includes(term))return;
        seen.add(p.ref);
        result.push({name:p.name+' · '+(p.address||p.ref),center:p.xy,zoom:16.5,record:i});
      });
      return result;
    }
  };
}
