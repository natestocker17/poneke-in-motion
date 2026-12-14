import {nearby} from './capacity-tiles.js';
let overview,tiles,controller;
self.onmessage=async({data:{url,bounds,id}})=>{
  controller?.abort();
  controller=new AbortController();
  const {signal}=controller;
  try{
    if(url){
      const response=await fetch(url,{signal});
      if(!response.ok)throw Error('Unable to fetch scenario');
      const {tiles:index, ...summary}=await response.json();
      if(summary.version!==1||!summary.count||!index.length)throw Error('Invalid capacity index');
      overview=url;tiles=index;
      self.postMessage({summary});
    }else if(bounds){
      const view=await nearby(overview,tiles,bounds,signal);
      if(!signal.aborted)self.postMessage({id,view},view.models?.map(m=>m.mesh.buffer)||[]);
    }
  }catch(error){
    if(!signal.aborted)self.postMessage({id,error:'Could not load development models. Try again.'});
  }
};
