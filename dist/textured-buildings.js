// WCC/AAM 2022. See scripts/prepare-textured-buildings.py for the tile format.
const world = 2 * Math.PI * 6378137;
const byId = id => document.getElementById(id);
const checked = id => document.querySelector('[data-layer="' + id + '"]').checked;

// Precompose the translation in double precision. At Wellington's longitude
// rounding the global origin to float32 first would displace a wall by metres.
export function tileMatrix(m, tile, out) {
  const [x,y,z] = tile.origin, [w,h,d] = tile.span;
  const metre = tile.metre;
  for (let i=0; i<4; i++) {
    out[i] = m[i]*w/world;
    out[i+4] = -m[i+4]*h/world;
    out[i+8] = m[i+8]*d*metre;
    out[i+12] = m[i]*(.5+x/world) + m[i+4]*(.5-y/world) + m[i+8]*z*metre + m[i+12];
  }
  return out;
}

// Find the front surface under the cursor. Interpolate in perspective so a
// tall roof is inspected at its own footprint instead of the street behind it.
export function pickSurface(meshes,x,y) {
  let depth=Infinity, result;
  const px=new Float64Array(3), py=new Float64Array(3);
  const pz=new Float64Array(3), pw=new Float64Array(3);
  for (const {vertices:buffer,transform:m,tile} of meshes) {
    const v=new Uint16Array(buffer.buffer,buffer.byteOffset,buffer.byteLength/2);
    for (let i=0;i<v.length;i+=15) {
      for (let k=0;k<3;k++) {
        const j=i+5*k, a=v[j]/65535,b=v[j+1]/65535,c=v[j+2]/65535;
        const w=m[3]*a+m[7]*b+m[11]*c+m[15];
        px[k]=(m[0]*a+m[4]*b+m[8]*c+m[12])/w-x;
        py[k]=(m[1]*a+m[5]*b+m[9]*c+m[13])/w-y;
        pz[k]=(m[2]*a+m[6]*b+m[10]*c+m[14])/w;
        pw[k]=w;
      }
      if (pw[0]<=0 || pw[1]<=0 || pw[2]<=0) continue;
      const a=px[1]*py[2]-py[1]*px[2], b=px[2]*py[0]-py[2]*px[0], c=px[0]*py[1]-py[0]*px[1];
      const sum=a+b+c;
      if (!sum || a*sum<0 || b*sum<0 || c*sum<0) continue;
      const z=(pz[0]*a+pz[1]*b+pz[2]*c)/sum;
      if (z>=depth || z < -1 || z > 1) continue;
      depth=z;
      const r=a/pw[0],s=b/pw[1],t=c/pw[2];
      const at=j=>tile.origin[j]+tile.span[j]*(v[i+j]*r+v[i+j+5]*s+v[i+j+10]*t)/((r+s+t)*65535);
      result=[360*at(0)/world, Math.atan(Math.sinh(at(1)/6378137))*180/Math.PI];
    }
  }
  return result;
}

function shaders(gl) {
  const program = gl.createProgram();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 tex;
    uniform mat4 matrix;
    out vec2 uv;
    void main(){gl_Position=matrix*vec4(position,1.);uv=tex;}`);
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D photo;
    in vec2 uv;
    out vec4 color;
    void main(){color=vec4(texture(photo, uv).rgb,1.);}`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  return program;
}

async function decode(tile, scale, signal) {
  const response = await fetch('./data/models/' + tile.key + '.bin', {signal});
  if (!response.ok) throw Error('Model '+response.status);
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const count = new DataView(buffer).getUint32(0,true);
  const end = 4 + 10*count;
  if (!count || count%3 || end>=buffer.byteLength) throw Error('Invalid mesh');
  const jpeg = new Blob([new Uint8Array(buffer,end)], {type:'image/jpeg'});
  let photo = await createImageBitmap(jpeg);
  if (scale>1) {
    const original = photo;
    try {
      photo = await createImageBitmap(original, {resizeWidth:photo.width/scale, resizeHeight:photo.height/scale});
    } finally { original.close(); }
  }
  return {tile,scale,count,photo,vertices:new Uint8Array(buffer,4,10*count)};
}

function upload(gl, item) {
  const vao = gl.createVertexArray(), vbo = gl.createBuffer(), tex = gl.createTexture();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
  gl.bufferData(gl.ARRAY_BUFFER,item.vertices,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0,3,gl.UNSIGNED_SHORT,true,10,0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1,2,gl.UNSIGNED_SHORT,true,10,6);
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,item.photo);
  gl.generateMipmap(gl.TEXTURE_2D);
  item.photo.close();
  return {tile:item.tile, scale:item.scale, count:item.count, vao, tex,
    vertices:item.vertices.slice(),transform:new Float32Array(16),
    dispose(){gl.deleteVertexArray(vao);gl.deleteBuffer(vbo);gl.deleteTexture(tex);}};
}

function renderer(map, report) {
  let program, matrix, active = false, dirty = false, failed = false;
  const pending = new Map(), ready = new Map(), drawn = new Map(), errors = new Set();
  let wanted = new Map();
  let lastMask = '';
  let timer;
  function sync() {
    clearTimeout(timer);
    timer = null;
    const key = [...drawn.keys()].sort().join(',');
    if (key !== lastMask) {
      lastMask = key;
      const ids = [...new Set([...drawn.values()].flatMap(item=>item.tile.roofs))];
      const covered = ['in',['get','building_id'],['literal',ids]];
      map.setFilter('buildings',ids.length ? ['!',covered] : null);
    }
    report(drawn.size, wanted.size, errors.size, failed);
  }
  function schedule() { timer ??= setTimeout(sync,160); }
  function pump() {
    if (!active || failed) return;
    for (const [key, {tile,scale}] of wanted) {
      if (pending.size+ready.size>=5) break;
      if (pending.has(key) || ready.has(key) || errors.has(key) || drawn.get(key)?.scale===scale) continue;
      const controller = new AbortController();
      pending.set(key,controller);
      decode(tile,scale,AbortSignal.any([controller.signal,AbortSignal.timeout(18000)])).then(item=>{
        if (controller.signal.aborted) item.photo.close();
        else { ready.set(key,item); map.triggerRepaint(); }
      }).catch(()=>{
        if (!controller.signal.aborted) { errors.add(key); schedule(); }
      }).finally(()=>{
        if (pending.get(key)===controller) pending.delete(key);
        pump();
      });
    }
  }
  const layer = {
    id:'survey-buildings', type:'custom', renderingMode:'3d',
    onAdd(_,gl) {
      try {
        program = shaders(gl);
        matrix = gl.getUniformLocation(program,'matrix');
      } catch (error) { console.warn(error); failed = true; schedule(); }
    },
    render(gl, args) {
      if (!active || failed || (!drawn.size && !ready.size)) return;
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      // Limit uploads per frame even on a warm HTTP cache.
      let budget = 2;
      for (const [key,item] of ready) {
        if (!budget--) break;
        ready.delete(key);
        try {
          const gpu = upload(gl,item);
          drawn.get(key)?.dispose();
          drawn.set(key,gpu);
        } catch (error) { item.photo.close(); errors.add(key); console.warn(error); }
        dirty = true;
      }
      for (const gpu of drawn.values()) {
        gl.uniformMatrix4fv(matrix,false,tileMatrix(args.defaultProjectionData.mainMatrix,gpu.tile,gpu.transform));
        gl.bindVertexArray(gpu.vao);
        gl.bindTexture(gl.TEXTURE_2D,gpu.tex);
        gl.drawArrays(gl.TRIANGLES,0,gpu.count);
      }
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER,null);
      gl.bindTexture(gl.TEXTURE_2D,null);
      if (dirty) { dirty=false; schedule(); pump(); }
      if (ready.size) map.triggerRepaint();
    },
    onRemove(_,gl){setTiles([]);gl.deleteProgram(program);}
  };
  function setTiles(tiles) {
    active = !!tiles.length;
    if (active && !map.getLayer(layer.id)) map.addLayer(layer,map.getLayer('capacity-mesh')?'capacity-mesh':'vehicle-hit');
    wanted = new Map();
    errors.clear();
    let pixels = 0;
    for (const tile of tiles) {
      // Full resolution near the camera, smaller atlases at the horizon.
      const scale = pixels < 22e6 ? 1 : pixels < 34e6 ? 2 : 4;
      pixels += tile.pixels/(scale*scale);
      wanted.set(tile.key,{tile,scale});
    }
    for (const [key,job] of pending) if (!wanted.has(key)) { job.abort(); pending.delete(key); }
    for (const [key,item] of ready) if (!wanted.has(key)) { item.photo.close(); ready.delete(key); }
    for (const [key,item] of drawn) if (!wanted.has(key)) { item.dispose(); drawn.delete(key); }
    sync();
    pump();
    map.triggerRepaint();
  }
  setTiles.pick = point=>{
    if (!drawn.size) return;
    const canvas=map.getCanvas();
    return pickSurface(drawn.values(),2*point.x/canvas.clientWidth-1,1-2*point.y/canvas.clientHeight);
  };
  return setTiles;
}

export function setupTexturedBuildings(map,{loadJSON,is3D}) {
  const note = byId('texture-note'), credit = byId('texture-credit');
  let manifest, revision = 0, gpu;
  function message(text,visible=false) {
    note.textContent = text;
    credit.hidden = !visible;
  }
  function report(n,total,errors,failed) {
    if (!total) return;
    if (failed) return message('3D rendering unavailable. Showing building outlines.');
    if (errors) return message('Some 2022 tiles failed. Move the map to retry.',n>0);
    message(n===total ? 'WCC 2022 · Wellington Central and Te Aro' : 'Loading 2022 models · '+n+' / '+total+' tiles',n>0);
  }
  function off(text) {
    gpu?.([]);
    map.clearOblique?.();
    message(text);
  }
  async function update() {
    const token = ++revision;
    if (byId('heritage-area').value || byId('graphics-quality').value!=='high' || !checked('buildings')) return off('');
    if (byId('building-style').value!=='neutral') return off('Choose City model to see photographs.');
    if (!map.fallback && (!is3D() || !checked('terrain'))) return off('Enable 3D and terrain for the 2022 models.');
    if (map.getZoom() < (map.fallback?15:14.1)) return off('Zoom in for the 2022 models.');
    try {
      manifest ??= loadJSON('./data/textured-buildings.json');
      const tiles = await manifest;
      if (token!==revision) return;
      const b = map.getBounds(), c = map.getCenter();
      const visible = tiles.filter(({bounds:[w,s,e,n]})=>w<b.getEast() && e>b.getWest() && s<b.getNorth() && n>b.getSouth());
      if (!visible.length) return off('2022 models cover Wellington Central and Te Aro.');
      if (map.fallback) {
        if (credit.hidden) message('Loading the 2022 city view…');
        await map.showOblique(loadJSON);
        if (token===revision) message('2022 fixed-angle view · interactive 3D needs WebGL2.',true);
        return;
      }
      for (const tile of visible) {
        const [w,s,e,n] = tile.bounds;
        tile.metre ??= window.maplibregl.MercatorCoordinate.fromLngLat([(w+e)/2,(s+n)/2]).meterInMercatorCoordinateUnits();
        tile.distance = Math.hypot(((w+e)/2-c.lng)*.75,(s+n)/2-c.lat);
      }
      gpu ??= renderer(map,report);
      gpu(visible.sort((a,b)=>a.distance-b.distance));
    } catch(error) {
      if (token!==revision) return;
      console.warn(error);
      manifest = undefined;
      off('2022 models unavailable. Move the map to retry.');
    }
  }
  byId('building-style').addEventListener('change',update);
  map.on('moveend',update);
  if (!map.fallback) map.on('webglcontextrestored',()=>{
    gpu?.([]);
    if (map.getLayer('survey-buildings')) map.removeLayer('survey-buildings');
    gpu = undefined;
    update();
  });
  return {update,pick:point=>gpu?.pick(point)};
}
