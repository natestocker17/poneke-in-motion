"""Exercise the browser reader on a synthetic city larger than the old limits."""
import runpy
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def test(folder):
    runpy.run_path(str(root / "scripts/check-capacity.py"))["fixture"](folder)
    shp = (folder / 'Synthetic.shp').read_bytes()
    dbf = (folder / 'Synthetic.dbf').read_bytes()
    size = 8 + 2 * struct.unpack_from('>I', shp, 104)[0]
    header, width = struct.unpack_from('<HH', dbf, 8)
    record = bytearray(shp[100:100+size])
    parts, points = struct.unpack_from('<ii', record, 44)
    offsets = [12, 28] + [52 + 8*parts + 16*j for j in range(points)]
    coords = [(a, *struct.unpack_from('<dd', record, a)) for a in offsets]
    for file in range(2):
        name = folder / ('Batch%d' % file)
        count = 51200
        head = bytearray(shp[:100])
        struct.pack_into('>i', head, 24, (100 + count*size)//2)
        with name.with_suffix('.shp').open('wb') as out:
            out.write(head)
            for i in range(count):
                dx = (i % 320 - 160)*30
                dy = (i // 320 + file*160 - 100)*50
                struct.pack_into('>i', record, 0, i+1)
                for offset, x, y in coords:
                    struct.pack_into('<dd', record, offset, x+dx, y+dy)
                out.write(record)
        data = bytearray(dbf[:header])
        struct.pack_into('<I', data, 4, count)
        name.with_suffix('.dbf').write_bytes(data + dbf[header:header+width]*count)
        name.with_suffix('.prj').write_bytes((folder / 'Synthetic.prj').read_bytes())
    subprocess.run(['node', '--input-type=module', '-e', """
import {openAsBlob} from 'node:fs';
import assert from 'node:assert/strict';
import {buildIndex,detail} from './dist/citywide.js';
const files=[];
for(const id of [0,1])for(const ext of ['shp','dbf','prj']){
  const name='Batch'+id+'.'+ext;
  const blob=await openAsBlob(process.argv[1]+'/'+name);
  if(ext==='shp')assert.ok(blob.size>40*1024*1024);
  files.push(new File([blob],name));
}
const index=await buildIndex(files);
const {count,totals,cells,bounds}=index.summary;
assert.equal(count,102400);
assert.equal(totals.UNITS.sum,1228800);
assert.equal(cells.reduce((s,c)=>s+c.totals.UNITS.sum,0),1228800);
assert.equal((await detail(index,bounds)).dense,true);
const local=[174.7749,-41.2861,174.7751,-41.2859];
const {models}=await detail(index,local);
assert.equal(models.length,1);
assert.equal(models[0].properties.UNITS,12);
assert.equal(models[0].row,32161);
assert.equal(models[0].mesh.length,144);
assert.equal((await detail(index,[174.76,-41.22,174.762,-41.218])).models[0].file,'Batch1.shp');
assert.equal((await detail(index,[174.69,-41.29,174.70,-41.28])).models.length,0);
assert.equal(await detail(index,local,()=>true),null);
await assert.rejects(buildIndex([files[0],files[0]]),/Duplicate/);
await assert.rejects(buildIndex([files[1]]),/Missing/);
console.log(count,'synthetic multipatches,',cells.length,'grid cells,',totals.UNITS.sum,'units,',models.length,'local mesh');
""", str(folder)], cwd=root, check=True)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        test(Path(sys.argv[1] if len(sys.argv)>1 else tmp))
