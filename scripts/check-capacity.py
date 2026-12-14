"""Create a temporary synthetic NZTM MultiPatch test. Requires pyshp, pyproj and Node."""
import tempfile, subprocess, sys
from pathlib import Path
import shapefile
from pyproj import Transformer,CRS

def fixture(folder):
    name=Path(folder)/'Synthetic'
    x,y=Transformer.from_crs(4326,2193,always_xy=True).transform(174.775,-41.286)
    with shapefile.Writer(str(name),shapeType=31) as writer:
        writer.field('UNITS','N',8,0)
        for offset in (0,40):
            a,b,c,d=[(x+offset+dx,y+dy,5) for dx,dy in [(0,0),(20,0),(20,18),(0,18)]]
            top=[(i,j,35) for i,j,k in [a,b,c,d]]
            u,v,w,t=top
            writer.multipatch([[a,b,v,u,a],[b,c,w,v,b],[c,d,t,w,c],[d,a,u,t,d],top,[a,b,d,c]],[2,2,4,2,1,0])
            writer.record(12)
    name.with_suffix('.prj').write_text(CRS(2193).to_wkt('WKT1_ESRI'))
    subprocess.run(['node','--input-type=module','-e',"""
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {parseMultipatch} from './dist/multipatch.js';
const read=ext=>readFileSync(process.argv[1]+ext);
const buf=ext=>new Uint8Array(read(ext)).buffer;
const args=[buf('.shp'),buf('.dbf'),read('.prj').toString()];
const {models}=parseMultipatch(...args);
assert.equal(models.length,2);
assert.equal(models.reduce((n,m)=>n+m.properties.UNITS,0),24);
assert.equal(models[0].mesh.length,12*3*4);
assert.equal(models[0].high-models[0].low,30);
assert.ok(Math.abs(models[0].center[0]-174.775)<1e-6);
assert.throws(()=>parseMultipatch(args[0],null,'WGS84'));
assert.throws(()=>parseMultipatch(args[0].slice(0,120)));
console.log('Synthetic NZTM multipatches passed');
""",str(name)],check=True,cwd=Path(__file__).resolve().parents[1])

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        fixture(sys.argv[1] if len(sys.argv)>1 else folder)
