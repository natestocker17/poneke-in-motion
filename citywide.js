import {checkProjection,parseRecord,table,toDegrees,toNZTM} from './multipatch.js';

const MB=1024*1024;
const cellSize=250;
const corners=([w,s,e,n])=>[[w,s],[e,s],[e,n],[w,n],[w,s]];
const extent=()=>[Infinity,Infinity,-Infinity,-Infinity];
function extend(box,[w,s,e,n]){
  box[0]=Math.min(box[0],w); box[1]=Math.min(box[1],s);
  box[2]=Math.max(box[2],e); box[3]=Math.max(box[3],n);
  return box;
}
function transform(box,project){
  return corners(box).map(p=>project(p)).reduce((b,[x,y])=>extend(b,[x,y,x,y]),extent());
}
const intersects=([w,s,e,n],[x,y,u,v])=>e>=x&&n>=y&&w<=u&&s<=v;
async function read(file,offset,size){
  return new DataView(await file.slice(offset,offset+size).arrayBuffer());
}
function add(totals,properties){
  for(const [key,value] of Object.entries(properties)){
    if(typeof value!=='number')continue;
    const entry=totals[key]??={sum:0,count:0};
    entry.sum+=value;
    entry.count++;
  }
}

// Scan record headers in bounded windows. Keep only the file locations,
// envelopes and grid statistics. DBF strings are read on demand.
export async function buildIndex(files,progress=()=>{}){
  const groups=new Map();
  for(const file of files){
    const match=/^(.+)\.(shp|dbf|prj|cpg|shx)$/i.exec(file.name.toLowerCase());
    if(!match)continue;
    const [,name,ext]=match;
    if(!groups.has(name))groups.set(name,{});
    const group=groups.get(name);
    if(group[ext])throw Error('Duplicate file name. Give each batch a unique name.');
    group[ext]=file;
  }
  const cells=new Map(),bounds=extent(),totals=Object.create(null);
  let count=0,skipped=0,missing=0,part=0;
  if(!groups.size)throw Error('Choose NZTM multipatch shapefiles.');
  for(const [name,group] of groups){
    const {shp,dbf,prj,cpg}=group;
    if(!shp)throw Error('Missing '+name+'.shp. Select matching files together.');
    checkProjection(await prj?.text());
    const encoding=/utf-?8|65001/i.test(await cpg?.text()||'')?'utf-8':'windows-1252';
    const rows=dbf?table((await read(dbf,0,65536)).buffer,encoding,dbf.size):null;
    if(!rows)missing++;
    let base=0,block=await read(shp,0,4*MB),records,first=0,row=0;
    if(block.byteLength<100||block.getInt32(0)!==9994||block.getInt32(32,true)!==31||
      block.getUint32(24)*2!==shp.size)throw Error('Check MultiPatch type and file length in '+shp.name);
    progress(++part,groups.size,count);
    const file={shp,dbf,rows,part};
    for(let pos=100;pos<shp.size;row++){
      if(pos-base+52>block.byteLength){
        base=pos; block=await read(shp,pos,4*MB);
        progress(part,groups.size,count);
      }
      const i=pos-base,offset=pos,size=8+2*block.getUint32(i+4);
      pos+=size;
      if(size<12||pos>shp.size)throw Error('Invalid record in '+shp.name);
      let properties={};
      if(rows){
        if(row>=rows.count)throw Error('Too few DBF rows for '+shp.name);
        if(!records||(row-first+1)*rows.width>records.byteLength){
          first=row;
          records=await read(dbf,rows.start+row*rows.width,MB);
        }
        properties=rows.read(row-first,records,true);
      }
      const type=block.getInt32(i+8,true);
      if(!type||!properties){skipped++;continue;}
      const points=block.getInt32(i+48,true),parts=block.getInt32(i+44,true);
      if(type!==31||points<3||parts<1||68+parts*8+points*24>size)
        throw Error('Invalid multipatch in '+shp.name+' at row '+(row+1));
      const box=[12,20,28,36].map(d=>block.getFloat64(i+d,true));
      const [w,s,e,n]=box;
      const center=[(w+e)/2,(s+n)/2];
      const [lon,lat]=toDegrees(center);
      if(!(e>=w&&n>=s&&lon>=174.58&&lon<=175.13&&lat>=-41.43&&lat<=-41.10))
        throw Error('Check Wellington extent and NZTM2000 coordinates in '+shp.name+' at row '+(row+1));
      const [x,y]=center.map(a=>cellSize*Math.floor(a/cellSize)),key=x+','+y;
      if(!cells.has(key)){
        const ring=corners([x,y,x+cellSize,y+cellSize]).map(p=>toDegrees(p));
        cells.set(key,{bounds:extent(),records:[],summary:{ring,center:[lon,lat],count:0,totals:Object.create(null)}});
      }
      const cell=cells.get(key);
      extend(bounds,box);extend(cell.bounds,box);
      cell.records.push({file,offset,size,row,points,box});
      cell.summary.count++;count++;
      add(totals,properties);add(cell.summary.totals,properties);
    }
    if(rows&&row!==rows.count)throw Error('DBF and SHP record counts differ for '+shp.name);
  }
  if(!count)throw Error('No multipatches found.');
  const summary={count,skipped,missing,parts:part,totals,bounds:transform(bounds,toDegrees),
    cells:Array.from(cells.values(),c=>c.summary)};
  return {cells,summary};
}

// Limit work per view. A dense area stays aggregated until the camera
// gets closer. Never return a misleading partial sample of that area.
export async function detail(index,bounds,cancelled=()=>false){
  const viewport=transform(bounds,toNZTM);
  const batch=[];
  let points=0,bytes=0;
  for(const cell of index.cells.values()){
    if(!intersects(cell.bounds,viewport))continue;
    for(const rec of cell.records){
      if(!intersects(rec.box,viewport))continue;
      if(rec.points>450000||rec.size>32*MB)throw Error('Split the large feature in '+rec.file.shp.name+' at row '+(rec.row+1)+' before viewing it.');
      batch.push(rec);
      points+=rec.points;bytes+=rec.size;
      if(batch.length>2000||points>450000||bytes>32*MB)return {dense:true};
    }
  }
  batch.sort((a,b)=>a.file.part-b.file.part||a.offset-b.offset);
  let file,geometry,attributes,start,first,skipped=0;
  const models=[];
  for(const r of batch){
    if(cancelled())return null;
    if(file!==r.file){file=r.file;geometry=attributes=null;}
    const {shp,dbf,rows}=file;
    if(!geometry||r.offset-start+r.size>geometry.byteLength){
      start=r.offset;
      geometry=await read(shp,start,Math.max(65536,r.size));
    }
    if(rows&&(!attributes||(r.row-first+1)*rows.width>attributes.byteLength)){
      first=r.row;
      attributes=await read(dbf,rows.start+first*rows.width,65536);
    }
    const properties=rows?rows.read(r.row-first,attributes):{};
    const i=r.offset-start;
    const model=parseRecord(geometry,i+8,i+r.size,r.row+1,properties);
    if(model)models.push({...model,file:shp.name});
    else skipped++;
  }
  return {models,skipped};
}
