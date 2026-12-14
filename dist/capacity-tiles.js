import {makeModel,toNZTM,toDegrees} from './multipatch.js';

const faces=[[0,1,2,3],[4,5,6,7],[1,0,5,4],[0,3,6,5],[3,2,7,6],[2,1,4,7]];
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
    const points=[],patches=[];
    for(let v=0;v<volumes;v++){
      const corners=[];
      for(let i=0;i<8;i++){
        const p=[0,4,8].map(j=>data.getInt32(pos+j,true)/100);
        corners.push(p);points.push(p);
        pos+=12;
      }
      for(const face of faces)patches.push({type:2,pts:face.map(k=>corners[k])});
    }
    const model=makeModel(points,patches,row);
    if(!model)throw Error('Unrenderable capacity model');
    model.anchor=toDegrees([(box[0]+box[2])/2,(box[1]+box[3])/2]);
    models.push(model);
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
  const corners=[[w,s],[w,n],[e,s],[e,n]].map(p=>toNZTM(p));
  const x=corners.map(p=>p[0]),y=corners.map(p=>p[1]);
  const viewport=[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
  const hits=tiles.filter(tile=>intersects(tile.box,viewport));
  const models=[];
  let bytes=0;
  for(let i=0;i<hits.length;i+=4){
    const batch=hits.slice(i,i+4);
    const data=await Promise.all(batch.map(t=>loadTile(new URL(t.file,overview).href,signal)));
    for(const [j,tile] of batch.entries()){
      signal.throwIfAborted();
      for(const model of decode(data[j],tile,viewport)){
        bytes+=model.mesh.byteLength;
        if(models.length>=2500||bytes>32*1024*1024)return {dense:true};
        models.push(model);
      }
    }
  }
  return {models};
}
