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

export function initHeritage(map,loadJSON,apply){
  let index,failed=false;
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
  loadJSON('./data/heritage-index.json').then(data=>{
    index=data;
    map.getSource('schedule').setData({type:'FeatureCollection',features:data.records.map((p,i)=>({
      type:'Feature',geometry:{type:'Point',coordinates:p.xy},properties:{i,heritageKind:p.kind}
    }))});
    apply();
  }).catch(error=>{
    console.warn(error);failed=true;
    document.getElementById('heritage-warning').textContent='Heritage data unavailable. Reload the page to retry.';
    document.getElementById('heritage-legend').textContent='Heritage data unavailable. Grey means unassessed.';
  });
  return {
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
