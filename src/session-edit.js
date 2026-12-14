// One transaction per request. Resolve all sockets and validate the final
// assembly only after the complete list of changes has been applied.
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function editBrief(base,request){
  const brief=structuredClone(base);
  const {op,only,mode,image,revision,...body}=request;
  const edits=body.edits??[body];
  if(body.edits!==undefined&&Object.keys(body).length!==1)throw Error('Put all edits inside edits');
  if(!Array.isArray(edits)||!edits.length||edits.length>256)throw Error('Expected 1–256 edits');
  for(const edit of edits){
    if(!record(edit))throw Error('Invalid edit');
    const {add,remove,component,params,at,mount,overrides,...unknown}=edit;
    if(Object.keys(unknown).length)throw Error('Unknown edit field '+Object.keys(unknown)[0]);
    const actions=[add,remove,component].filter(x=>x!==undefined);
    if(actions.length>1||(!actions.length&&!overrides))throw Error('Specify add, remove, component or overrides');
    if(!component&&(params!==undefined||at!==undefined||mount!==undefined))throw Error('Missing component');
    if(add!==undefined){
      if(!record(add))throw Error('Expected component to add');
      const {placements,...defaults}=add;
      const slots=placements===undefined?[{}]:placements;
      if(!Array.isArray(slots)||!slots.length||slots.length+(brief.components?.length??0)>128)
        throw Error('Expected placements within 128 components');
      for(const slot of slots){
        if(!record(slot)||Object.keys(slot).some(k=>!['name','at','mount','params'].includes(k)))
          throw Error('Invalid placement');
        if([defaults.params,slot.params].some(v=>v!==undefined&&!record(v)))throw Error('Invalid placement params');
        const use={...defaults,...slot,params:{...defaults.params,...slot.params}};
        (brief.components??=[]).push(structuredClone(use));
      }
    }
    if(remove!==undefined||component!==undefined){
      const name=remove??component;
      const index=brief.components?.findIndex(c=>c.name===name)??-1;
      if(index<0)throw Error('Unknown component '+name);
      if(remove!==undefined)brief.components.splice(index,1);
      else{
        const c=brief.components[index];
        if(params!==undefined){
          if(!record(params))throw Error('Expected params object');
          c.params={...c.params,...params};
        }
        if(at!==undefined)c.at=structuredClone(at);
        if(mount===null)delete c.mount;
        else if(mount!==undefined)c.mount=structuredClone(mount);
      }
    }
    if(overrides!==undefined){
      if(!record(overrides))throw Error('Expected overrides object');
      for(const [key,patch] of Object.entries(overrides)){
        if(Object.hasOwn(Object.prototype,key)||patch!==null&&!record(patch))throw Error('Invalid override '+key);
        brief.overrides??={};
        if(patch===null)delete brief.overrides[key];
        else brief.overrides[key]={...brief.overrides[key],...structuredClone(patch)};
      }
    }
  }
  return brief;
}

export function checkScope(previous,hashes,only){
  const changed=[];
  for(const [name,hash] of hashes)if(previous.get(name)!==hash)changed.push(name);
  for(const name of previous.keys())if(!hashes.has(name))changed.push(name);
  if(only!==undefined){
    if(!Array.isArray(only))throw Error('Expected only array');
    const allowed=new Set(only),bad=changed.filter(n=>!allowed.has(n));
    if(bad.length)throw Error('Outside edit scope: '+bad.slice(0,8).join(', '));
  }
  return changed;
}
