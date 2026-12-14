import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {decode} from '../dist/capacity-tiles.js';
const catalog=new URL('../dist/data/capacity/scenarios.json',import.meta.url);
for(const entry of JSON.parse(readFileSync(catalog))){
  const url=new URL(entry.overview,catalog);
  const {cells,tiles,count,omitted}=JSON.parse(readFileSync(url));
  assert.equal(cells.reduce((n,c)=>n+c.count,0),count);
  let total=0,triangles=0;
  for(const t of tiles){
    const data=gunzipSync(readFileSync(new URL(t.file,url)));
    const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
    const models=decode(buffer,t,t.box);
    assert.equal(models.length,t.count);
    assert.equal(t.first,total+1);
    assert.equal(decode(buffer,t,[0,0,1,1]).length,0);
    for(const m of models){
      assert.ok(m.high>m.low&&m.ring.length>=4&&m.corners.every(Number.isFinite));
      assert.equal(m.corners.length,m.volumes*24);
      triangles+=m.volumes*12;
    }
    total+=models.length;
  }
  assert.equal(total,count);
  console.log(entry.name,total,'sites,',omitted,'excluded,',triangles,'triangles,',tiles.length,'tiles');
}
