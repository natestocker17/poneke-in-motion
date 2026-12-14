import {hull,toNZTM,toDegrees} from './multipatch.js';

// Project around Wellington to preserve precision in the shared float buffer.
const radius=6378137;
const project=([lon,lat])=>[radius*lon*Math.PI/180,radius*Math.asinh(Math.tan(lat*Math.PI/180))];
const origin=project([174.78,-41.28]);
const intersects=([w,s,e,n],[x,y,u,v])=>e>=x&&n>=y&&w<=u&&s<=v;

export function decode(buffer,tile,viewport){
  if(buffer.byteLength!==tile.bytes)throw Error('Incomplete capacity tile');
  const data=new DataView(buffer);
  const models=[];
  let pos=0;
  for(let row=tile.first;row<tile.first+tile.count;row++){
    const volumes=data.getUint32(pos,true);
    const box=[4,8,12,16].map(i=>data.getInt32(pos+i,true)/100);
    pos+=20;
    if(!intersects(viewport,box)){pos+=96*volumes;continue;}
    const corners=new Float32Array(volumes*24);
    const locations=new Map();
    let low=Infinity,high=-Infinity;
    for(let i=0;i<corners.length;i+=3){
      const x=data.getInt32(pos,true)/100,y=data.getInt32(pos+4,true)/100;
      const z=data.getInt32(pos+8,true)/100;
      pos+=12;
      const key=x+','+y;
      if(!locations.has(key))locations.set(key,{xy:[x,y],meters:project(toDegrees([x,y]))});
      const {meters}=locations.get(key);
      corners[i]=meters[0]-origin[0];corners[i+1]=meters[1]-origin[1];corners[i+2]=z;
      low=Math.min(low,z);high=Math.max(high,z);
    }
    const ring=hull(Array.from(locations.values(),p=>p.xy));
    const anchor=toDegrees([(box[0]+box[2])/2,(box[1]+box[3])/2]);
    models.push({row,low,high,ring,anchor,corners,volumes});
  }
  if(pos!==buffer.byteLength)throw Error('Unexpected capacity tile length');
  return models;
}

const cache=new Map();
async function loadTile(url,signal){
  if(cache.has(url)){
    const hit=cache.get(url);
    cache.delete(url);cache.set(url,hit);
    return hit;
  }
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error('Capacity tile unavailable');
  const body=response.body.pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(body).arrayBuffer();
  cache.set(url,buffer);
  if(cache.size>16)cache.delete(cache.keys().next().value);
  return buffer;
}

export async function nearby(overview,tiles,[w,s,e,n],signal){
  const extent=[[w,s],[w,n],[e,s],[e,n]].map(p=>toNZTM(p));
  const x=extent.map(p=>p[0]),y=extent.map(p=>p[1]);
  const viewport=[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
  const hits=tiles.filter(tile=>intersects(tile.box,viewport));
  const models=[];
  let length=0;
  for(let i=0;i<hits.length;i+=4){
    const batch=hits.slice(i,i+4);
    const data=await Promise.all(batch.map(t=>loadTile(new URL(t.file,overview).href,signal)));
    for(const [j,tile] of batch.entries()){
      signal.throwIfAborted();
      for(const model of decode(data[j],tile,viewport)){
        length+=model.corners.length;
        models.push(model);
      }
    }
  }
  // One instance per floor volume, including all eight original XYZ corners.
  const corners=new Float32Array(length);
  let offset=0;
  for(const m of models){
    corners.set(m.corners,offset);
    offset+=m.corners.length;
    delete m.corners;
  }
  return {models,corners,origin};
}
