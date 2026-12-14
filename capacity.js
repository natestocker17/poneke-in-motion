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
  let dataset,worker,restore=false,view=null,revision=0,request='',generation=0;
  const input=el('capacity-file'),show=el('capacity-show'),note=el('capacity-note'),field=el('capacity-field');
  const key=el('capacity-key'),cancel=el('capacity-cancel');
  const buildings=document.querySelector('[data-layer="buildings"]');
  const initial=note.textContent;
  const cityBounds=map.getMaxBounds(),minZoom=map.getMinZoom();
  const active=()=>dataset&&show.checked&&!historic();
  const source=()=>map.getSource('capacity-data');
  const collection=features=>({type:'FeatureCollection',features});
  map.addSource('capacity-data',{type:'geojson',data:collection([]),tolerance:0});
  map.addLayer({id:'capacity-outline',source:'capacity-data',type:'fill',layout:{visibility:'none'},
    paint:{'fill-color':['get','color'],'fill-opacity':.7,'fill-outline-color':'#003f99'}},'vehicle-hit');
  function position(){
    if(!view?.models||map.fallback)return;
    const relative=el('z-mode').value==='ground';
    for(const m of view.models)m.ground=relative?(map.queryTerrainElevation(m.center)||0):0;
    map.triggerRepaint();
  }
  const cellValue=c=>field.value?c.totals[field.value]?.sum:c.count;
  function draw(){
    generation++;
    const models=view?.models;
    const features=models||dataset.cells;
    let low=Infinity,high=-Infinity;
    if(!models){
      for(const c of features){
        const v=cellValue(c);
        if(v==null)continue;
        low=Math.min(low,v);high=Math.max(high,v);
      }
      key.querySelector('span').textContent=fmt(low)+' to '+fmt(high)+' '+(field.value||'records')+' per cell · grey if missing';
    }
    key.hidden=!!models;
    source().setData(collection(features.map((f,id)=>{
      let color='#1681ee';
      if(!models){
        const value=cellValue(f),t=high===low ? .5 : (value-low)/(high-low);
        const a=t<.5?[168,237,241]:[49,152,223],b=t<.5?[49,152,223]:[21,50,139];
        color=value==null?'#919ba4':'rgb('+a.map((x,i)=>Math.round(x+(b[i]-x)*(t<.5?2*t:2*t-1))).join(',')+')';
      }
      return {type:'Feature',properties:{id,generation,color},geometry:{type:'Polygon',coordinates:[f.ring]}};
    })));
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    if(!map.fallback&&models?.length)map.addLayer(meshLayer(models,()=>active()&&is3D()),'earthquakes');
    status();
    position();
  }
  function status(){
    if(!dataset)return;
    const models=view?.models;
    if(!map.fallback)map.setPaintProperty('capacity-outline','fill-opacity',models&&is3D()?0:.7);
    let message=fmt(dataset.count)+' records · '+fmt(dataset.parts)+' file'+(dataset.parts===1?'':'s')+'. ';
    if(!active())message+=historic()?'Hidden during history.':'Hidden.';
    else if(view?.error)message+=view.error;
    else if(models)message+=fmt(models.length)+' loaded here. '+(is3D()?'Select blue models at ground level.':'Blue outlines are approximate.')+
      (view.skipped?' '+view.skipped+' with no renderable faces.':'');
    else message+=view?.dense?'Dense area. Zoom closer for individual models.':'250 m cells. Select a cell or zoom in for individual models.';
    if(dataset.skipped)message+=' '+fmt(dataset.skipped)+' null or deleted records excluded.';
    if(dataset.missing)message+=' Missing DBF for '+dataset.missing+' file(s).';
    note.textContent=message;
  }
  const level=()=>map.getZoom()-(map.fallback?1:0);
  function refresh(){
    if(!active())return;
    const b=map.getBounds();
    const bounds=level()>=15?[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]:null;
    const next=JSON.stringify(bounds);
    if(request===next)return;
    request=next;
    worker.postMessage({id:++revision,bounds});
    if(!bounds){
      if(view){view=null;draw();}
    }else note.textContent='Loading nearby models…';
  }
  function update(){
    map.setLayoutProperty('capacity-outline','visibility',active()?'visible':'none');
    if(!dataset)return;
    status();position();refresh();
  }
  function toggle(){
    clearPopup();
    if(show.checked&&buildings.checked){restore=true;buildings.click();}
    else if(!show.checked&&restore){restore=false;if(!buildings.checked)buildings.click();}
    update();
  }
  function zoom(){
    stop();
    if(historic())document.querySelector('[data-base="street"]').click();
    if(!show.checked){show.checked=true;toggle();}
    const [w,s,e,n]=dataset.bounds;
    const width=Math.max(290,innerWidth-430),height=Math.max(240,innerHeight-250);
    const scale=Math.min(width*360/(512*(e-w)),height*270/(512*(n-s)));
    const zoom=Math.min(17.2,Math.max(8.8,Math.log2(scale)));
    // Centre the full extent in the space to the right of the controls.
    const shift=zoom<15&&innerWidth>700?135*360/(512*2**zoom):0;
    flyTo({center:[(w+e)/2-shift,(s+n)/2],zoom,pitch:zoom>=15?45:0,bearing:zoom>=15?-20:0});
  }
  function clear(keep=false){
    worker?.terminate();
    const reset=!!dataset;
    worker=null;dataset=null;view=null;request='';revision++;
    if(reset){
      map.setMinZoom(minZoom);
      map.setMaxBounds(cityBounds);
    }
    show.checked=false;toggle();
    if(map.getLayer('capacity-mesh'))map.removeLayer('capacity-mesh');
    source().setData(collection([]));
    if(keep!==true)input.value='';
    field.replaceChildren();
    cancel.hidden=el('capacity-controls').hidden=true;note.textContent=initial;
  }
  function sum(){
    const total=dataset.totals[field.value];
    el('capacity-sum').textContent=total?'Full scenario · '+fmt(total.sum)+' '+field.value+' across '+fmt(total.count)+' of '+fmt(dataset.count)+' records. Repeated values count each time.':'Full scenario · '+fmt(dataset.count)+' multipatches';
    if(!view?.models)draw();
  }
  input.onchange=()=>{
    if(!input.files.length)return;
    const files=Array.from(input.files);
    clear(true);
    note.textContent='Indexing local multipatches…';
    cancel.hidden=false;
    worker=new Worker(new URL('./capacity-worker.js',import.meta.url),{type:'module'});
    worker.onerror=()=>{clear();note.textContent='Import failed. Check file access and format.';};
    worker.onmessage=({data})=>{
      if(data.id!=null&&data.id!==revision)return;
      if(data.progress){
        const {part,parts,count}=data.progress;
        note.textContent='Indexing file '+part+' of '+parts+' · '+fmt(count)+' records';
      }else if(data.summary){
        map.setMaxBounds([[172,-42.3],[177,-40.2]]);
        map.setMinZoom(map.fallback?9.8:8.8);
        dataset=data.summary;
        field.add(new Option('Multipatch count',''));
        for(const k of Object.keys(dataset.totals))field.add(new Option(k,k));
        cancel.hidden=true;el('capacity-controls').hidden=false;
        sum();zoom();
      }else if(data.error&&!dataset){
        clear();note.textContent=data.error;
      }else{
        view=data.view||{error:data.error};
        draw();
      }
    };
    worker.postMessage({files});
  };
  el('capacity-zoom').onclick=zoom;
  cancel.onclick=el('capacity-clear').onclick=clear;
  field.onchange=sum;show.onchange=toggle;
  el('z-mode').onchange=position;
  map.on('moveend',refresh);
  map.on('resize',refresh);
  map.on('sourcedata',e=>{if(active()&&e.isSourceLoaded&&['elevation','texture-elevation'].includes(e.sourceId))position();});
  return {update,inspect(event,features){
    if(!active())return false;
    const hit=features.find(f=>f.layer.id==='capacity-outline'&&+f.properties.generation===generation);
    if(!hit)return false;
    const id=hit.properties.id;
    if(!view?.models){
      const cell=dataset.cells[id];
      if(!cell)return false;
      const v=cellValue(cell);
      const lines=[fmt(cell.count)+' multipatches in this 250 m cell'];
      if(field.value)lines.push(field.value+' · '+(v==null?'No data':fmt(v)));
      stop();
      const center=view?.dense?(event.lngLat.toArray?.()||event.lngLat):cell.center;
      flyTo({center,zoom:Math.min(map.fallback?18:19,Math.max(16.5,level()+1)),pitch:40});
      popup('Development potential',lines.join('\n'),center);
      return true;
    }
    const m=view.models[id];
    if(!m)return false;
    const lines=[m.file,'Vertical span · '+(m.high-m.low).toFixed(1)+' m','Source Z · '+m.low.toFixed(1)+' to '+m.high.toFixed(1)+' m',
      ...Object.entries(m.properties).map(([k,v])=>k+' · '+v)];
    popup('Capacity model · '+m.row,lines.join('\n'),event.lngLat);
    return true;
  }};
}
