import {capabilities} from './capabilities.js';
const stages={
 reference:'look palette compare notes',
 body:'draft build inspect compare',
 styling:'palette patch_bake look compare',
 rig:'motion inspect engine_check snapshot',
 expression:'motion look compare inspect',
 delivery:'engine_check inspect snapshot versions'
};
export const milestones=Object.keys(stages);
const hints=['humanoid reference','humanoid loft','hair skirt animated swap','humanoid animated swap','performance speech','verify'];
export function guide({stage,focus='',prefer=[],later=[],sort='relevance'},dir){
 const index=milestones.indexOf(stage);
 if(index<0)throw Error('Unknown milestone');
 const {matches}=capabilities(focus+' '+hints[index],dir,25);
 const rows=stages[stage].split(' ').map((k,i)=>({id:'kiln_'+k,category:'MCP',score:12-i}));
 for(const m of matches)rows.push({id:m.id,category:m.type,score:m.score,description:m.summary});
 const rank=r=>prefer.includes(r.id)?100-prefer.indexOf(r.id):later.includes(r.id)?-100:0;
 rows.sort((a,b)=>rank(b)-rank(a)||(sort==='category'?a.category.localeCompare(b.category):0)||
 (sort==='name'?0:b.score-a.score)||a.id.localeCompare(b.id));
 return {stage,next:milestones[index+1]??null,suggestions:rows.map(({score,...item})=>item)};
}
