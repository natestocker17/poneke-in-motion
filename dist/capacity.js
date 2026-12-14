import {zoneColour} from './spatial.js';
import {tileMatrix} from './textured-buildings.js';
const el=id=>document.getElementById(id);
function meshLayer(view,visible,opacity){
  const {models,corners,origin}=view;
  const world=2*Math.PI*6378137;
  const tile={origin:[...origin,0],span:[1,1,1],metre:1/world};
  const transform=new Float32Array(16);
  const instances=corners.length/24;
  // Each instance has a terrain offset, latitude scale and RGB zone colour.
  const attributes=new Float32Array(instances*5);
  let program,vao,buffer,attributeBuffer,matrix,alpha;
  return {
    id:'capacity-mesh',type:'custom',renderingMode:'3d',
    onAdd(map,gl){
      program=gl.createProgram();
      function shader(type,code){
        const s=gl.createShader(type);
        gl.shaderSource(s,code);gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(program,s);gl.deleteShader(s);
      }
      shader(gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 p0;
        layout(location=1) in vec3 p1;
        layout(location=2) in vec3 p2;
        layout(location=3) in vec3 p3;
        layout(location=4) in vec3 p4;
        layout(location=5) in vec3 p5;
        layout(location=6) in vec3 p6;
        layout(location=7) in vec3 p7;
        layout(location=8) in vec2 height;
        layout(location=9) in vec3 tint;
        out vec3 surface;
        uniform mat4 matrix;
        out float shade;
        const ivec4 faces[6]=ivec4[6](
          ivec4(0,1,2,3),ivec4(4,5,6,7),ivec4(1,0,5,4),
          ivec4(0,3,6,5),ivec4(3,2,7,6),ivec4(2,1,4,7));
        const int order[6]=int[6](0,1,2,0,2,3);
        void main(){
          vec3 points[8]=vec3[8](p0,p1,p2,p3,p4,p5,p6,p7);
          ivec4 f=faces[gl_VertexID/6];
          vec3 normal=normalize(cross(points[f.y]-points[f.x],points[f.z]-points[f.x]));
          surface=tint;
          shade=.51+.43*abs(dot(normal,vec3(-.38,.46,.8)));
          vec3 pos=points[f[order[gl_VertexID%6]]];
          pos.z=(pos.z+height.x)*height.y;
          gl_Position=matrix*vec4(pos,1.);
        }`);
      shader(gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        uniform float alpha;
        in float shade;
        in vec3 surface;
        out vec4 color;
        void main(){color=vec4(surface*shade*alpha,alpha);}`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      matrix=gl.getUniformLocation(program,'matrix');
      alpha=gl.getUniformLocation(program,'alpha');
      vao=gl.createVertexArray();gl.bindVertexArray(vao);
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,corners,gl.STATIC_DRAW);
      for(let i=0;i<8;i++){
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,3,gl.FLOAT,false,96,i*12);
        gl.vertexAttribDivisor(i,1);
      }
      attributeBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,attributeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,attributes.byteLength,gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(8);
      gl.vertexAttribPointer(8,2,gl.FLOAT,false,20,0);
      gl.vertexAttribDivisor(8,1);
      gl.enableVertexAttribArray(9);
      gl.vertexAttribPointer(9,3,gl.FLOAT,false,20,8);
      gl.vertexAttribDivisor(9,1);
      gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
      view.attributesChanged=true;
    },
    render(gl,args){
      if(!visible()||!opacity())return;
      if(view.attributesChanged){
        let i=0;
        for(const m of models){
          const scale=1/Math.cos(m.anchor[1]*Math.PI/180);
          for(let j=0;j<m.volumes;j++){
            attributes[i++]=m.ground;attributes[i++]=scale;
            attributes.set(m.tint,i);i+=3;
          }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER,attributeBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,attributes);
        gl.bindBuffer(gl.ARRAY_BUFFER,null);
        view.attributesChanged=false;
      }
      gl.useProgram(program);gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(matrix,false,tileMatrix(args.defaultProjectionData.mainMatrix,tile,transform));
      gl.uniform1f(alpha,opacity());
      gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);gl.disable(gl.STENCIL_TEST);
      // Resolve the nearest surface first so internal floors and back walls
      // don't compound the opacity. Blend once against the existing basemap.
      gl.colorMask(false,false,false,false);
      gl.drawArraysInstanced(gl.TRIANGLES,0,36,instances);
      gl.colorMask(true,true,true,true);
      gl.depthFunc(gl.EQUAL);gl.depthMask(false);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES,0,36,instances);
      gl.depthFunc(gl.LEQUAL);gl.depthMask(true);
      gl.bindVertexArray(null);
    },
    onRemove(_,gl){
      gl.deleteVertexArray(vao);gl.deleteBuffer(buffer);gl.deleteBuffer(attributeBuffer);gl.deleteProgram(program);
    }
  };
}
const fmt=value=>value.toLocaleString('en-NZ',{maximumFractionDigits:2});
export function setupCapacity(map,{flyTo,popup,clearPopup,is3D,getZones,stop}){
  let dataset,worker,view=null,revision=0,request='',generation=0,loading=false;
  const show=el('capacity-show'),note=el('capacity-note'),scenario=el('capacity-scenario');
  const slider=el('capacity-opacity'),opacity=()=>Number(slider.value)/100;
  const key=el('capacity-key'),controls=el('capacity-controls');
  const initial=note.textContent;
  let expanded=false;
  const cityBounds=map.getMaxBounds(),minZoom=map.getMinZoom();
  const active=()=>dataset&&show.checked;
  const source=()=>map.getSource('capacity-data');
  const collection=features=>({type:'FeatureCollection',features});
  const level=()=>map.getZoom()-(map.fallback?1:0);
  map.addSource('capacity-data',{type:'geojson',data:collection([]),tolerance:0});
  map.addLayer({id:'capacity-outline',source:'capacity-data',type:'fill',layout:{visibility:'none'},
    paint:{'fill-color':['get','color'],'fill-opacity':.76,'fill-outline-color':'#28568c'}},'vehicle-hit');

  function position(){
    if(!view?.models||map.fallback)return;
    const terrain=!!map.getTerrain?.();
    // Source base elevations diverge from the map DEM in the hills.
    // Translate each site rigidly, preserving relative storey attributes.
    for(const m of view.models){
      const base=terrain?map.queryTerrainElevation(m.anchor):0;
      m.ground=(Number.isFinite(base)?base:0)-m.low;
    }
    view.attributesChanged=true;
    map.triggerRepaint();
  }
  function status(){
    if(!dataset)return;
    const models=view?.models;
    map.setPaintProperty('capacity-outline','fill-opacity',models?(is3D()?0:opacity()):.76);
    const prefix=fmt(dataset.count)+' modelled sites · ';
    let msg='Select a 250 m cell to explore its buildings.';
    if(!active())msg='Layer hidden.';
    else if(loading)msg='Loading nearby sites…';
    else if(view?.error)msg=view.error;
    else if(models)msg=models.length?fmt(models.length)+' nearby. '+(is3D()?'Select a model at its base.':'Select a model outline for details.'):'No models in this view.';
    note.textContent=prefix+msg;
  }
  function draw(recolourOnly=false){
    generation++;
    const models=view?.models,features=models||dataset.cells;
    const high=Math.max(...dataset.cells.map(c=>c.count));
    key.querySelector('span').textContent='1 to '+fmt(high)+' modelled sites per 250 m cell';
    key.hidden=!!models;
    el('capacity-opacity-control').hidden=!models?.length;
    const zones=getZones();
    el('capacity-zones').hidden=!(models?.length && zones);
    source().setData(collection(features.map((f,id)=>{
      let color='#1681ee';
      if(models){
        f.zone=zones ? zones(f.anchor)[0] : null;
        if(f.zone)color=zoneColour(f.zone.DPZoneCode);
        f.tint=color.slice(1).match(/../g).map(pair=>parseInt(pair,16)/255);
      }else{
        const t=(f.count-1)/Math.max(1,high-1);
        const a=t<.5?[168,237,241]:[49,152,223],b=t<.5?[49,152,223]:[21,50,139];
        color='rgb('+a.map((x,i)=>Math.round(x+(b[i]-x)*(t<.5?2*t:2*t-1))).join(',')+')';
      }
      return {type:'Feature',properties:{id,generation,color},geometry:{type:'Polygon',coordinates:[f.ring]}};
    })));
    if(recolourOnly){
      view.attributesChanged=true;
      map.triggerRepaint?.();
      return;
    }
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    if(!map.fallback&&models?.length)map.addLayer(meshLayer(view,()=>active()&&is3D(),opacity),'vehicle-hit');
    status();position();
  }
  function refresh(){
    if(!active())return;
    const b=map.getBounds();
    const bounds=level()>=14?[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]:null;
    const next=JSON.stringify(bounds);
    if(request===next)return;
    request=next;loading=!!bounds;
    worker.postMessage({id:++revision,bounds});
    if(!bounds){view=null;draw();}
    else status();
  }
  function update(){
    map.setLayoutProperty('capacity-outline','visibility',active()?'visible':'none');
    if(!dataset)return;
    status();position();refresh();
  }
  function exploreBlock(){
    stop();
    clearPopup();
    // A direct move avoids the zoom-out arc of a long flight across town.
    map.easeTo({center:[174.773,-41.337],zoom:map.fallback?17.6:16.6,
      pitch:is3D()?52:0,bearing:-23,duration:0});
    // Reopening at the same camera position may not trigger moveend.
    refresh();
  }
  function zoom(){
    stop();
    expanded=true;
    map.setMaxBounds([[172,-42.3],[177,-40.2]]);
    map.setMinZoom(map.fallback?9.8:8.8);
    const [w,s,e,n]=dataset.bounds;
    const width=Math.max(290,innerWidth-430),height=Math.max(240,innerHeight-260);
    const scale=Math.min(width*360/(512*(e-w)),height*270/(512*(n-s)));
    const zoom=Math.min(13.9,Math.max(8.8,Math.log2(scale)));
    const shift=innerWidth>700?135*360/(512*2**zoom):0;
    flyTo({center:[(w+e)/2-shift,(s+n)/2],zoom,pitch:0,bearing:0});
  }
  function close(){
    worker?.terminate();
    worker=null;dataset=null;view=null;request='';revision++;loading=false;
    if(expanded){
      expanded=false;
      map.setMinZoom(minZoom);
      map.setMaxBounds(cityBounds);
    }
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    source().setData(collection([]));
    controls.hidden=true;note.textContent=initial;
    update();
  }
  function fail(){
    show.checked=false;
    close();
    note.textContent='Unable to load this scenario. Switch it on to retry.';
  }
  const catalog=new URL('./data/capacity/scenarios.json',import.meta.url);
  async function open(){
    const ticket=++revision;
    note.textContent='Loading development capacity models…';
    try{
      if(!scenario.options.length){
        const entries=await (await fetch(catalog)).json();
        if(ticket!==revision)return;
        if(!entries.length)throw Error('Missing scenario');
        for(const entry of entries)scenario.add(new Option(entry.name,entry.overview));
        scenario.hidden=entries.length===1;
        el('capacity-name').hidden=!scenario.hidden;
        el('capacity-name').textContent=entries[0].name;
      }
      const current=new Worker(new URL('./capacity-worker.js',import.meta.url),{type:'module'});
      worker=current;
      current.onerror=()=>{if(worker===current)fail();};
      current.onmessage=({data})=>{
        if(worker!==current||(data.id!=null&&data.id!==revision))return;
        if(data.summary){
          dataset=data.summary;
          controls.hidden=false;
          key.hidden=el('capacity-opacity-control').hidden=true;
          map.setLayoutProperty('capacity-outline','visibility','visible');
          refresh();
        }else if(data.error&&!dataset)fail();
        else{
          loading=false;
          if(data.error)request='';
          view=data.view||{error:data.error};
          draw();
        }
      };
      current.postMessage({url:new URL(scenario.value,catalog).href});
    }catch{if(ticket===revision)fail();}
  }
  slider.oninput=()=>{
    el('capacity-opacity-value').textContent=slider.value+'%';
    if(is3D())map.triggerRepaint();
    else status();
  };
  show.onchange=()=>{clearPopup();if(show.checked)open();else close();};
  scenario.onchange=()=>{clearPopup();close();if(show.checked)open();};
  el('capacity-zoom').onclick=zoom;
  el('capacity-example').onclick=exploreBlock;
  map.on('moveend',refresh);
  map.on('resize',refresh);
  let updateGround;
  map.on('sourcedata',e=>{
    if(!active()||!view?.models||!is3D()||!['elevation','texture-elevation'].includes(e.sourceId))return;
    clearTimeout(updateGround);
    updateGround=setTimeout(position,140);
  });
  return {update,recolour(){if(view?.models)draw(true);},inspect(event,features){
    if(!active()||(view?.models&&!opacity()))return false;
    const hit=features.find(f=>f.layer.id==='capacity-outline'&&+f.properties.generation===generation);
    if(!hit)return false;
    const id=hit.properties.id;
    if(!view?.models){
      const cell=dataset.cells[id];
      if(!cell)return false;
      stop();
      const center=cell.center;
      flyTo({center,zoom:Math.min(map.fallback?18:19,Math.max(16.5,level()+1)),pitch:40});
      popup('Development capacity models',fmt(cell.count)+' modelled site'+(cell.count===1?'':'s')+' in this 250 m cell',center);
      return true;
    }
    const m=view.models[id];
    if(!m)return false;
    popup(scenario.selectedOptions[0].textContent,['Modelled site · '+fmt(m.row),
      ...(m.zone ? ['Zone · '+m.zone.DPZone+' ('+m.zone.DPZoneCode+')'] : []),
      'Vertical span · '+(m.high-m.low).toFixed(1)+' m',
      'Illustrative building form. No approval or construction is implied.'].join('\n'),event.lngLat);
    return true;
  }};
}
