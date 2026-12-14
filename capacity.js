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
export function setupCapacity(map,{flyTo,popup,clearPopup,is3D,historic,stop}){
  let dataset,worker,restore=false;
  const input=el('capacity-file'),show=el('capacity-show'),note=el('capacity-note'),field=el('capacity-field');
  const buildings=document.querySelector('[data-layer="buildings"]');
  const initial=note.textContent;
  const active=()=>dataset&&show.checked&&!historic();
  const source=()=>map.getSource('capacity-data');
  const collection=features=>({type:'FeatureCollection',features});
  map.addSource('capacity-data',{type:'geojson',data:collection([]),tolerance:0});
  map.addLayer({id:'capacity-outline',source:'capacity-data',type:'fill',layout:{visibility:'none'},
    paint:{'fill-color':'#1681ee','fill-opacity':.7,'fill-outline-color':'#003f99'}},'vehicle-hit');
  function position(){
    if(!dataset || map.fallback)return;
    const relative=el('z-mode').value==='ground';
    for(const m of dataset.models)m.ground=relative?(map.queryTerrainElevation(m.center)||0):0;
    map.triggerRepaint();
  }
  function update(){
    const visible=!!active();
    map.setLayoutProperty('capacity-outline','visibility',visible?'visible':'none');
    if(!map.fallback)map.setPaintProperty('capacity-outline','fill-opacity',is3D()?0:.7);
    if(!dataset)return;
    const {models,skipped}=dataset;
    note.textContent=models.length.toLocaleString('en-NZ')+' features · '+(historic()?'Hidden during history':!visible?'Hidden':is3D()?'Blue 3D mesh · select at ground level.':'Blue 2D hulls · approximate.')+
      (skipped?' · '+skipped+' skipped':'')+(models.some(m=>Object.keys(m.properties).length)?'':' · No attributes. Add a matching .dbf.')+' Files stay in this tab.';
    position();
  }
  function toggle(){
    clearPopup();
    if(show.checked && buildings.checked){restore=true;buildings.click();}
    else if(!show.checked && restore){restore=false;if(!buildings.checked)buildings.click();}
    update();
  }
  function zoom(){
    stop();
    if(historic())document.querySelector('[data-base="street"]').click();
    const [w,s,e,n]=dataset.bounds;
    const span=Math.max((e-w)*.75,n-s,.0005);
    flyTo({center:[(w+e)/2,(s+n)/2],zoom:Math.min(17.2,Math.max(11,Math.log2(130/span))),pitch:48,bearing:-25});
  }
  function clear(keep=false){
    worker?.terminate();
    show.checked=false;toggle();
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    source().setData(collection([]));
    dataset=null;if(keep!==true)input.value='';field.replaceChildren();
    el('capacity-controls').hidden=true;note.textContent=initial;
  }
  function sum(){
    const values=dataset.models.map(m=>m.properties[field.value]).filter(v=>typeof v==='number');
    el('capacity-sum').textContent=field.value?'Total '+values.reduce((s,v)=>s+v,0).toLocaleString('en-NZ')+' · '+values.length+' records. Repeated site values count each time.':'';
  }
  input.onchange=()=>{
    if(!input.files.length)return;
    const files=Array.from(input.files);
    clear(true);
    note.textContent='Reading local multipatches…';
    worker=new Worker(new URL('./capacity-worker.js',import.meta.url),{type:'module'});
    worker.onerror=()=>{note.textContent='Import failed. Check file size and format.';worker.terminate();};
    worker.onmessage=({data})=>{
      worker.terminate();
      if(data.error){note.textContent=data.error;return;}
      dataset=data;
      source().setData(collection(data.models.map((m,id)=>({type:'Feature',properties:{id},geometry:{type:'Polygon',coordinates:[m.ring]}}))));
      if(!map.fallback)map.addLayer(meshLayer(data.models,()=>active()&&is3D()),'earthquakes');
      const fields=new Set();
      for(const m of data.models)for(const [k,v] of Object.entries(m.properties))if(typeof v==='number')fields.add(k);
      field.add(new Option('Choose a field',''));
      for(const k of fields)field.add(new Option(k,k));
      sum();
      el('capacity-controls').hidden=false;
      show.checked=true;toggle();zoom();
    };
    worker.postMessage(files);
  };
  el('capacity-zoom').onclick=zoom;
  el('capacity-clear').onclick=clear;
  field.onchange=sum;show.onchange=toggle;
  el('z-mode').onchange=position;
  map.on('moveend',position);
  map.on('sourcedata',e=>{if(dataset && e.isSourceLoaded && ['elevation','texture-elevation'].includes(e.sourceId))position();});
  return {update,inspect(event,features){
    if(!active())return false;
    const hit=features.find(f=>f.layer.id==='capacity-outline');
    if(!hit)return false;
    const m=dataset.models[hit.properties.id];
    const lines=['Vertical span · '+(m.high-m.low).toFixed(1)+' m','Source Z · '+m.low.toFixed(1)+' to '+m.high.toFixed(1)+' m',
      ...Object.entries(m.properties).map(([k,v])=>k+' · '+v)];
    popup('Capacity model · '+m.row,lines.join('\n'),event.lngLat);
    return true;
  }};
}
