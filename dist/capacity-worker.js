import {buildIndex,detail} from './citywide.js';

let index,latest;
self.onmessage=async({data:{files,bounds,id}})=>{
  latest=id;
  try{
    if(files){
      index=await buildIndex(files,(part,parts,count)=>self.postMessage({progress:{part,parts,count}}));
      self.postMessage({summary:index.summary});
    }else if(bounds){
      const view=await detail(index,bounds,()=>id!==latest);
      if(view&&id===latest)self.postMessage({id,view},view.models?.map(m=>m.mesh.buffer)||[]);
    }
  }catch(error){
    if(id===latest)self.postMessage({id,error:error.message});
  }
};
