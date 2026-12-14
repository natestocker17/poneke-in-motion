import {tileMatrix} from './textured-buildings.js';
const el=id=>document.getElementById(id);
function meshLayer(models,visible){
  let program,vao,buffer,matrix;
  const transform=new Float32Array(16);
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
        layout(location=0) in vec4 vertex;
        uniform mat4 matrix;
        out float shade;
        void main(){gl_Position=matrix*vec4(vertex.xyz,1.0);shade=vertex.w;}`);
      shader(gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        in float shade;
        out vec4 color;
        void main(){color=vec4(vec3(0.12,0.64,1.0)*shade,1.0);}`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      matrix=gl.getUniformLocation(program,'matrix');
      vao=gl.createVertexArray();gl.bindVertexArray(vao);
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,models.reduce((n,m)=>n+m.mesh.byteLength,0),gl.STATIC_DRAW);
      let offset=0;
      for(const m of models){
        m.first=offset/16;
        gl.bufferSubData(gl.ARRAY_BUFFER,offset,m.mesh);
        offset+=m.mesh.byteLength;
        m.tile={origin:[...m.origin,0],span:[1,1,1],metre:window.maplibregl.MercatorCoordinate.fromLngLat(m.center).meterInMercatorCoordinateUnits()};
      }
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,4,gl.FLOAT,false,16,0);
      gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
    },
    render(gl,args){
      if(!visible())return;
      gl.useProgram(program);gl.bindVertexArray(vao);
      gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);gl.disable(gl.STENCIL_TEST);
      for(const m of models){
        m.tile.origin[2]=m.ground||0;
        gl.uniformMatrix4fv(matrix,false,tileMatrix(args.defaultProjectionData.mainMatrix,m.tile,transform));
        gl.drawArrays(gl.TRIANGLES,m.first,m.mesh.length/4);
      }
      gl.bindVertexArray(null);
    },
    onRemove(_,gl){gl.deleteVertexArray(vao);gl.deleteBuffer(buffer);gl.deleteProgram(program);}
  };
}
const fmt=value=>value.toLocaleString('en-NZ',{maximumFractionDigits:2});
export function setupCapacity(map,{flyTo,popup,clearPopup,is3D,historic,stop}){
  let dataset,worker,restore=false,view=null,revision=0,request='',generation=0,loading=false;
  const show=el('capacity-show'),note=el('capacity-note'),scenario=el('capacity-scenario');
  const key=el('capacity-key'),controls=el('capacity-controls');
  const buildings=document.querySelector('[data-layer="buildings"]');
  const initial=note.textContent;
  const cityBounds=map.getMaxBounds(),minZoom=map.getMinZoom();
  const active=()=>dataset&&show.checked&&!historic();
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
    // Translate each site rigidly, preserving relative storey heights.
    for(const m of view.models){
      const base=terrain?map.queryTerrainElevation(m.anchor):0;
      m.ground=(Number.isFinite(base)?base:0)-m.low;
    }
    map.triggerRepaint();
  }
  function status(){
    if(!dataset)return;
    const models=view?.models;
    if(!map.fallback)map.setPaintProperty('capacity-outline','fill-opacity',models&&is3D()?0:.76);
    const prefix=fmt(dataset.count)+' modelled sites · ';
    let msg='Select a 250 m cell to explore its buildings.';
    if(!active())msg=historic()?'Hidden during history.':'Layer hidden.';
    else if(loading)msg='Loading nearby sites…';
    else if(view?.error)msg=view.error;
    else if(view?.dense)msg='Zoom closer to see individual models.';
    else if(models)msg=models.length?fmt(models.length)+' nearby. '+(is3D()?'Select a blue building at its base.':'Select a blue outline for details.'):'No models in this view.';
    note.textContent=prefix+msg;
  }
  function draw(){
    generation++;
    const models=view?.models,features=models||dataset.cells;
    const high=Math.max(...dataset.cells.map(c=>c.count));
    key.querySelector('span').textContent='1 to '+fmt(high)+' modelled sites per 250 m cell';
    key.hidden=!!models;
    source().setData(collection(features.map((f,id)=>{
      let color='#1681ee';
      if(!models){
        const t=(f.count-1)/Math.max(1,high-1);
        const a=t<.5?[168,237,241]:[49,152,223],b=t<.5?[49,152,223]:[21,50,139];
        color='rgb('+a.map((x,i)=>Math.round(x+(b[i]-x)*(t<.5?2*t:2*t-1))).join(',')+')';
      }
      return {type:'Feature',properties:{id,generation,color},geometry:{type:'Polygon',coordinates:[f.ring]}};
    })));
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    if(!map.fallback&&models?.length)map.addLayer(meshLayer(models,()=>active()&&is3D()),'earthquakes');
    status();position();
  }
  function refresh(){
    if(!active())return;
    const b=map.getBounds();
    const bounds=level()>=15?[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]:null;
    const next=JSON.stringify(bounds);
    if(request===next)return;
    request=next;loading=!!bounds;
    worker.postMessage({id:++revision,bounds});
    if(!bounds&&view){view=null;draw();}
    else status();
  }
  function update(){
    map.setLayoutProperty('capacity-outline','visibility',active()?'visible':'none');
    if(!dataset)return;
    status();position();refresh();
  }
  function zoom(){
    stop();
    if(historic())document.querySelector('[data-base="street"]').click();
    const [w,s,e,n]=dataset.bounds;
    const width=Math.max(290,innerWidth-430),height=Math.max(240,innerHeight-260);
    const scale=Math.min(width*360/(512*(e-w)),height*270/(512*(n-s)));
    const zoom=Math.min(14,Math.max(8.8,Math.log2(scale)));
    const shift=innerWidth>700?135*360/(512*2**zoom):0;
    flyTo({center:[(w+e)/2-shift,(s+n)/2],zoom,pitch:0,bearing:0});
  }
  function close(){
    worker?.terminate();
    const reset=!!dataset;
    worker=null;dataset=null;view=null;request='';revision++;loading=false;
    if(reset){
      map.setMinZoom(minZoom);
      map.setMaxBounds(cityBounds);
    }
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    source().setData(collection([]));
    controls.hidden=true;note.textContent=initial;
    if(restore){restore=false;if(!buildings.checked)buildings.click();}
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
    note.textContent='Loading citywide scenario…';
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
          map.setMaxBounds([[172,-42.3],[177,-40.2]]);
          map.setMinZoom(map.fallback?9.8:8.8);
          if(buildings.checked){restore=true;buildings.click();}
          dataset=data.summary;
          controls.hidden=false;
          draw();
          map.setLayoutProperty('capacity-outline','visibility','visible');
          zoom();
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
  show.onchange=()=>{clearPopup();if(show.checked)open();else close();};
  scenario.onchange=()=>{clearPopup();close();if(show.checked)open();};
  el('capacity-zoom').onclick=zoom;
  el('capacity-example').onclick=()=>{
    stop();
    if(historic())document.querySelector('[data-base="street"]').click();
    flyTo({center:[174.773,-41.337],zoom:16.6,pitch:52,bearing:-23});
  };
  map.on('moveend',refresh);
  map.on('resize',refresh);
  let updateGround;
  map.on('sourcedata',e=>{
    if(!active()||!view?.models||!is3D()||!['elevation','texture-elevation'].includes(e.sourceId))return;
    clearTimeout(updateGround);
    updateGround=setTimeout(position,140);
  });
  return {update,inspect(event,features){
    if(!active())return false;
    const hit=features.find(f=>f.layer.id==='capacity-outline'&&+f.properties.generation===generation);
    if(!hit)return false;
    const id=hit.properties.id;
    if(!view?.models){
      const cell=dataset.cells[id];
      if(!cell)return false;
      stop();
      const center=view?.dense?(event.lngLat.toArray?.()||event.lngLat):cell.center;
      flyTo({center,zoom:Math.min(map.fallback?18:19,Math.max(16.5,level()+1)),pitch:40});
      popup('Development potential',fmt(cell.count)+' modelled site'+(cell.count===1?'':'s')+' in this 250 m cell',center);
      return true;
    }
    const m=view.models[id];
    if(!m)return false;
    popup(scenario.selectedOptions[0].textContent,['Modelled site · '+fmt(m.row),
      'Vertical span · '+(m.high-m.low).toFixed(1)+' m',
      'Illustrative building form. No approval or construction is implied.'].join('\n'),event.lngLat);
    return true;
  }};
}
