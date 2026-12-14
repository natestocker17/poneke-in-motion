import {parseMultipatch} from './multipatch.js';
self.onmessage=async({data:files})=>{
  try {
    const input=Array.from(files);
    const shapes=input.filter(f=>/\.shp$/i.test(f.name));
    if(shapes.length!==1)throw Error('Select one .shp with its matching sidecar files.');
    const root=shapes[0].name.slice(0,-4).toLowerCase();
    const get=ext=>input.find(f=>f.name.toLowerCase()===root+'.'+ext);
    if(input.some(f=>!f.name.toLowerCase().startsWith(root+'.')))throw Error('Select files from one export with matching names.');
    if(input.reduce((n,f)=>n+f.size,0)>40*1024*1024)throw Error('Select a smaller export (40 MB maximum).');
    const model=parseMultipatch(await get('shp').arrayBuffer(),await get('dbf')?.arrayBuffer(),await get('prj')?.text(),
      /utf-?8|65001/i.test(await get('cpg')?.text()||'')?'utf-8':'windows-1252');
    self.postMessage(model,model.models.map(m=>m.mesh.buffer));
  }catch(e){self.postMessage({error:e.message});}
};
