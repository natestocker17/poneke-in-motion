import {earcut,proj4} from './vendor/geo-bundle.js';
const nztm='+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +units=m +no_defs';
const projection=proj4(nztm,'EPSG:4326');
export const toDegrees=projection.forward;
export const toNZTM=projection.inverse;
const valid=(ok,message='Invalid or truncated MultiPatch shapefile')=>{if(!ok)throw Error(message)};

export function table(buffer,encoding,length=buffer?.byteLength){
  if(!buffer)return null;
  const view=new DataView(buffer);
  const decode=new TextDecoder(encoding);
  const text=(a,b)=>decode.decode(new Uint8Array(buffer,a,b)).replaceAll('\0','').trim();
  const count=view.getUint32(4,true), start=view.getUint16(8,true), width=view.getUint16(10,true);
  valid(start>=33 && width && start+count*width<=length,'Invalid DBF table');
  const fields=[];
  let offset=1;
  for(let i=32;i+32<=start && view.getUint8(i)!==13;i+=32){
    const name=text(i,11),size=view.getUint8(i+16);
    fields.push({name,offset,size,numeric:['N','F'].includes(text(i+11,1))});
    offset+=size;
  }
  valid(offset<=width,'Invalid DBF field length');
  return {count,start,width,read(i,block=view,numericOnly=false){
    const a=(block===view?start:0)+i*width;
    if(block.getUint8(a)===42)return null;
    const row=Object.create(null);
    for(const f of fields){
      if(numericOnly&&!f.numeric)continue;
      const raw=decode.decode(new Uint8Array(block.buffer,block.byteOffset+a+f.offset,f.size)).replaceAll('\0','').trim();
      if(raw)row[f.name]=f.numeric && Number.isFinite(+raw)?Number(raw):raw;
    }
    return row;
  }};
}

export function hull(points){
  const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  function chain(list){
    const out=[];
    for(const p of list){
      while(out.length>1){
        const a=out.at(-2),b=out.at(-1);
        if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0]))break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  }
  const ring=chain(sorted).concat(chain(sorted.reverse()));
  return [...ring,ring[0]].map(p=>toDegrees(p.slice(0,2)));
}

// Triangulate each surface on its dominant plane so vertical walls survive.
function faces(parts,emit){
  for(let i=0;i<parts.length;i++){
    const {type,pts}=parts[i];
    if(type<2){
      for(let j=2;j<pts.length;j++)emit(pts[type===0?j-2:0],pts[j-1],pts[j]);
      continue;
    }
    valid(type===2||type===4,'Orphan ring in multipatch');
    const rings=[pts];
    while(parts[i+1]?.type===type+1)rings.push(parts[++i].pts);
    const normal=[0,0,0];
    pts.forEach((a,j)=>{
      const b=pts[(j+1)%pts.length];
      for(let k=0;k<3;k++)normal[k]+=(a[(k+1)%3]-b[(k+1)%3])*(a[(k+2)%3]+b[(k+2)%3]);
    });
    const abs=normal.map(Math.abs),drop=abs.indexOf(Math.max(...abs));
    const flat=[],holes=[],all=[];
    for(const ring of rings){
      if(all.length)holes.push(all.length);
      for(const p of ring){
        all.push(p);
        flat.push(p[(drop+1)%3],p[(drop+2)%3]);
      }
    }
    const idx=earcut(flat,holes,2);
    for(let j=0;j<idx.length;j+=3)emit(all[idx[j]],all[idx[j+1]],all[idx[j+2]]);
  }
}

export function checkProjection(prj){
  valid(!prj || /NZGD[_ ]?2000[_ ]New[_ ]Zealand[_ ]Transverse[_ ]Mercator|NZTM|2193|NZGD[_ ]2000[_ ]Transverse[_ ]Mercator|New[_ ]Zealand[_ ]Transverse[_ ]Mercator[_ ]2000/i.test(prj),'Export in NZTM2000 (EPSG:2193).');
}

// A record may be a slice from a multi-gigabyte scenario.
export function parseRecord(view,start,offset,row,properties){
  const int=i=>view.getInt32(i,true),num=i=>view.getFloat64(i,true);
  const m=int(start+36),n=int(start+40),parts=start+44,xy=parts+8*m,z=xy+16*n+16;
  valid(int(start)===31 && m>0 && n>=3 && z+8*n<=offset && int(parts)===0);
  const points=[];
  for(let j=0;j<n;j++){
    const x=num(xy+16*j),y=num(xy+16*j+8),h=num(z+8*j);
    valid(x>1700000 && x<1800000 && y>5380000 && y<5500000 && h>-500 && h<3000,'Check NZTM2000 coordinates, Wellington extent and Z values in metres.');
    points.push([x,y,h]);
  }
  const patches=[];
  for(let j=0;j<m;j++){
    const a=int(parts+4*j),b=j+1<m?int(parts+4*j+4):n,type=int(parts+4*(m+j));
    valid(type>=0 && type<=5 && b-a>=3 && b<=n);
    patches.push({type,pts:points.slice(a,b)});
  }
  return makeModel(points,patches,row,properties);
}

export function makeModel(points,patches,row,properties={}){
  const ring=hull(points);
  const center=toDegrees(points[0].slice(0,2));
  valid(center[0]>=174.58 && center[0]<=175.13 && center[1]>=-41.43 && center[1]<=-41.10,'The model is outside the Wellington map.');
  // Project vertices once. Keep offsets local to preserve centimetre precision.
  const project=([lon,lat])=>[6378137*lon*Math.PI/180,6378137*Math.asinh(Math.tan(lat*Math.PI/180))];
  const origin=project(center);
  const coords=new Map();
  let low=Infinity,high=-Infinity;
  for(const p of points){
    const [x,y,h]=p,key=x+','+y;
    if(!coords.has(key))coords.set(key,project(toDegrees([x,y])));
    const q=coords.get(key);
    p[0]=q[0]-origin[0];p[1]=q[1]-origin[1];
    low=Math.min(low,h);high=Math.max(high,h);
  }
  const mesh=[];
  faces(patches,(a,b,c)=>{
    const [x,y,z]=b.map((v,i)=>v-a[i]),[u,v,w]=c.map((v,i)=>v-a[i]);
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u,len=Math.hypot(nx,ny,nz);
    if(len<1e-8)return;
    const shade=.51+.43*Math.abs((-.38*nx+.46*ny+.8*nz)/len);
    mesh.push(...a,shade,...b,shade,...c,shade);
  });
  if(!mesh.length)return null;
  return {row,properties,origin,center,low,high,ring,mesh:new Float32Array(mesh)};
}

export function parseMultipatch(buffer,dbf,prj='',encoding='windows-1252'){
  checkProjection(prj);
  const rows=table(dbf,encoding);
  const view=new DataView(buffer),int=i=>view.getInt32(i,true);
  valid(buffer.byteLength>=100 && view.getInt32(0)===9994 && int(32)===31,'Select an Esri MultiPatch .shp (type 31).');
  valid(view.getInt32(24)*2===buffer.byteLength);
  const models=[],bounds=[Infinity,Infinity,-Infinity,-Infinity];
  let row=0,total=0,skipped=0;
  for(let offset=100;offset<buffer.byteLength;){
    const start=offset+8;
    offset=start+view.getInt32(offset+4)*2;
    valid(offset>=start+4 && offset<=buffer.byteLength);
    const properties=rows?rows.read(row):{};
    row++;
    if(int(start)===0||!properties){skipped++;continue;}
    const model=parseRecord(view,start,offset,row,properties);
    if(!model){skipped++;continue;}
    total+=model.mesh.length/12;
    valid(total<=1200000,'Use the indexed reader for large imports.');
    models.push(model);
    for(const [x,y] of model.ring){
      bounds[0]=Math.min(x,bounds[0]);bounds[1]=Math.min(y,bounds[1]);
      bounds[2]=Math.max(x,bounds[2]);bounds[3]=Math.max(y,bounds[3]);
    }
  }
  valid(!rows||row===rows.count,'The DBF and SHP record counts differ.');
  valid(models.length,'No renderable multipatches found.');
  return {models,bounds,skipped};
}
