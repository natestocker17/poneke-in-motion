import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {areaMembers} from '../dist/heritage.js';
import {positionOnTrip} from '../dist/transit.js';
import {indexPolygons, zoneColour} from '../dist/spatial.js';
import {tileMatrix,pickSurface} from '../dist/textured-buildings.js';

const read = path=>readFileSync(new URL('../dist/data/'+path,import.meta.url));
const json = path=>JSON.parse(read(path));
const binary = path=>gunzipSync(read(path+'.bin'));
const schedule=JSON.parse(binary('transit'));
const stops=[[0,10,0],[70,90,2]];
const route=[[0,0],[0,.1],[0,1]];
assert.deepEqual(positionOnTrip(route,stops,3),[0,0]);
assert.deepEqual(positionOnTrip(route,stops,40),[0,.5]);
assert.deepEqual(positionOnTrip(route,stops,80),[0,1]);
assert.equal(positionOnTrip(route,stops,95),null);
for (const [id,,shape,,times] of schedule.trips) {
  assert.ok(schedule.routes[id]);
  const p=positionOnTrip(schedule.shapes[shape],times,(times[0][0]+times.at(-1)[1])/2);
  assert.ok(p?.every(Number.isFinite));
}
const ids=new Set();
for (const [key,w,s,e,n] of json('buildings.json')) {
  for (const f of JSON.parse(binary('buildings/'+key))) {
    const id=f.properties.building_id;
    assert.ok(!ids.has(id));
    ids.add(id);
    const [x,y]=f.geometry.coordinates[0][0];
    assert.ok(w<=x && x<=e && y>=s && y<=n);
  }
}
const heritage=json('heritage-index.json');
const boundaries=json('heritage-areas.geojson').features;
const areas=areaMembers(heritage);
assert.deepEqual(new Set(boundaries.map(f=>f.properties.DPRef)),new Set(areas.keys()));
for(const members of areas.values())for(const id of members)assert.ok(ids.has(Number(id))||ids.has(id));
for(const [id,roof] of Object.entries(heritage.roofs)){
  for(const ref of roof.areas)assert.ok(areas.get(ref).has(id));
  for(const i of roof.records){
    const record=heritage.records[i];
    if(record.kind!=='listed')assert.ok(areas.get(record.ref).has(id));
  }
}
const areaAt=indexPolygons(boundaries);
for(const f of json('heritage-coastal.geojson').features){
  const ring=f.geometry.coordinates[0];
  assert.ok(areaAt(ring[0]).some(p=>p.DPRef===f.properties.area));
}
const tiles=json('textured-buildings.json');
let vertices=0;
for (const tile of tiles) {
  const raw=binary('models/'+tile.key);
  const count=raw.readUInt32LE(0);
  assert.equal(count%3,0);
  assert.equal(raw.readUInt16BE(4+count*10),0xffd8);
  assert.ok(tile.roofs.every(id=>ids.has(id)));
  vertices+=count;
}
const point=[174.7756,-41.2854];
const zoning=indexPolygons(json('zoning.geojson').features);
const grid=indexPolygons(json('zoning.geojson').features,true);
for(const xy of [point,[174.773,-41.337],[174.839,-41.169],[174.737,-41.284]]){
  assert.ok(grid(xy).length);
  assert.deepEqual(grid(xy),zoning(xy));
}
const height=indexPolygons(json('height.geojson').features);
assert.ok(zoning(point).some(p=>p.DPZoneCode==='CCZ'));
assert.ok(height(point).some(p=>p.HeightControl_Metres>0));
assert.notEqual(zoneColour('CCZ'),zoneColour('HRZ'));
const ring=(a,b)=>[[a,a],[a,b],[b,b],[b,a],[a,a]];
const holes=indexPolygons([{properties:{id:1},geometry:{type:'Polygon',coordinates:[ring(0,3),ring(1,2)]}}]);
assert.equal(holes([1.5,1.5]).length,0);
assert.equal(holes([.5,.5]).length,1);
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const unit={origin:[0,0,0],span:[100,100,10],metre:1/40030229};
const out=tileMatrix(identity,unit,new Float32Array(16));
assert.equal(out[12],.5);
assert.equal(out[13],.5);
assert.ok(out[5]<0 && out[0]>0);
const triangle={tile:unit,transform:identity,vertices:new Uint16Array([0,0,0,0,0,65535,0,0,0,0,0,65535,0,0,0])};
assert.ok(Math.abs(pickSurface([triangle],.3,.4)[0]-30/111319.49)<1e-9);
assert.equal(pickSurface([triangle],.9,.9),undefined);
console.log('Validated',ids.size,'roofs,',schedule.trips.length,'trips,',tiles.length,'tiles,',vertices,'vertices,',tiles.reduce((n,t)=>n+t.count,0),'survey features');
