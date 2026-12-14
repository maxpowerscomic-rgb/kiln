// Edges point to named load bearers. A joint parent and a support need not be the same.
export function supportOrder(rules) {
  const done = new Set(), active = new Set(), order = [];
  function visit(name) {
    if (!Object.hasOwn(rules, name)) throw Error('Unknown support ' + name);
    if (active.has(name)) throw Error('Cyclic support at ' + name);
    if (done.has(name)) return;
    const { supports = [], need = supports.length } = rules[name];
    if (!Array.isArray(supports) || new Set(supports).size !== supports.length ||
        !Number.isInteger(need) || need < 0 || need > supports.length) throw Error('Invalid supports for ' + name);
    active.add(name);
    supports.forEach(visit);
    active.delete(name);
    done.add(name);
    order.push(name);
  }
  Object.keys(rules).forEach(visit);
  return order;
}

export function resolveRelations(parts, rules) {
  const names = new Set(parts.map(p => p.name));
  if (names.size !== parts.length) throw Error('Duplicate part in assembly');
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw Error('Expected named relation rules');
  for (const [name, rule] of Object.entries(rules)) {
    if (!names.has(name)) throw Error('Unknown relation part ' + name);
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw Error('Invalid relation ' + name);
    if (rule.group !== undefined && (typeof rule.group !== 'string' || !rule.group)) throw Error('Invalid group ' + name);
    if (rule.essential !== undefined && typeof rule.essential !== 'boolean') throw Error('Invalid essential flag '+name);
    if (rule.detail !== undefined && (!Array.isArray(rule.detail) || !rule.detail.every(x => ['full','front','omit','auto'].includes(x))))
      throw Error('Invalid detail policy for ' + name);
  }
  const result = Object.fromEntries(parts.map(p => [p.name, Object.hasOwn(rules,p.name) ? rules[p.name] : {}]));
  assembly(result);
  return result;
}

// A stable instance id, independent of style or LOD. Rectangle coordinates are
// local to the panel, lower left at (0,0). Use one shared mask for all consumers.
export function assembly(rules, {id = 'asset', seed = 1, onEvent = () => {}} = {}) {
  const order = supportOrder(rules), holes = new Map(), removed = new Set(), lost = new Set();
  const panels = new Map();
  for (const name of order) {
    const panel = rules[name].panel;
    if (!panel) continue;
    const {width, height, columns, rows} = panel;
    if (!(Number.isFinite(panel.depth ?? 0) && (panel.depth ?? 0)>=0) || ![width,height].every(v=>Number.isFinite(v) && v>0) ||
        ![columns,rows].every(v=>Number.isInteger(v) && v>0) || columns*rows>1048576)
      throw Error('Invalid panel '+name);
    panels.set(name,{...panel,dx:width/columns,dy:height/rows});
    holes.set(name,new Set());
  }
  const check = name => {
    if (!Object.hasOwn(rules,name)) throw Error('Unknown part '+name);
  };
  function panelOf(name) {
    if (!panels.has(name)) throw Error('Not a panel '+name);
    return panels.get(name);
  }
  function emit(name,phase,cause,at) {
    const key = JSON.stringify([id,name]);
    let hash = seed;
    for (const c of JSON.stringify([key,phase,cause,at])) hash = Math.imul(hash^c.charCodeAt(0),16777619);
    onEvent({key,name,phase,cause,at,seed:hash>>>0,material:rules[name].material,response:rules[name].response});
  }
  function resolve(cause, notify = true) {
    const previous = new Set(lost);
    lost.clear();
    for (const name of order) {
      const {supports = [],need = supports.length} = rules[name];
      if (removed.has(name) || supports.filter(k=>!lost.has(k)).length < need) lost.add(name);
    }
    if (notify) for (const name of order) {
      if (lost.has(name) && !previous.has(name)) emit(name,removed.has(name)?'removed':'unsupported',cause);
      if (!lost.has(name) && previous.has(name)) emit(name,'restored',cause);
    }
  }
  function solid(name,x,y) {
    const p = panelOf(name);
    return !lost.has(name) && x>=0 && y>=0 && x<p.width && y<p.height &&
      !holes.get(name).has(Math.floor(y/p.dy)*p.columns + Math.floor(x/p.dx));
  }
  // Clip a segment to each candidate cell expanded by a rectangular footprint.
  function sweep(name,from,to=from,{half=[0,0],cause='cut'}={}) {
    const p = panelOf(name), mask = holes.get(name);
    if (![from,to,half].every(v=>v.length===2 && v.every(Number.isFinite)) || half.some(v=>v<0)) throw Error('Invalid sweep');
    if (lost.has(name)) return 0;
    const step=[p.dx,p.dy], max=[p.columns-1,p.rows-1];
    const lo=step.map((s,i)=>Math.max(0,Math.floor((Math.min(from[i],to[i])-half[i])/s)));
    const hi=step.map((s,i)=>Math.min(max[i],Math.floor((Math.max(from[i],to[i])+half[i])/s)));
    const before=mask.size;
    for(let y=lo[1];y<=hi[1];y++) for(let x=lo[0];x<=hi[0];x++) {
      let enter=0, exit=1;
      for(let i=0;i<2;i++) {
        const d=to[i]-from[i], a=(i?y:x)*step[i]-half[i], b=(i?y+1:x+1)*step[i]+half[i];
        if (!d) { if (from[i]<a || from[i]>=b) exit=-1; continue; }
        const t=(a-from[i])/d, u=(b-from[i])/d;
        enter=Math.max(enter,Math.min(t,u)); exit=Math.min(exit,Math.max(t,u));
      }
      if(enter<=exit) mask.add(y*p.columns+x);
    }
    if(mask.size>before) {
      emit(name,'breach',cause,[...to]);
      if(mask.size===p.columns*p.rows) remove(name,cause);
    }
    return mask.size-before;
  }
  function remove(name,cause='remove') {
    check(name); removed.add(name); resolve(cause);
  }
  function repair(name) {
    check(name); removed.delete(name); holes.get(name)?.clear(); resolve('repair');
  }
  function snapshot() {
    return {id,removed:[...removed],holes:Object.fromEntries([...holes].map(([k,v])=>[k,[...v]]))};
  }
  function restore(data) {
    if(data.id!==id) throw Error('Instance mismatch');
    data.removed.forEach(check);
    const next = new Map();
    for(const [k,cells] of Object.entries(data.holes)) {
      const p=panelOf(k);
      if(!cells.every(i=>Number.isInteger(i)&&i>=0&&i<p.rows*p.columns)) throw Error('Invalid mask '+k);
      next.set(k,new Set(cells));
    }
    if(next.size!==panels.size) throw Error('Incomplete snapshot');
    removed.clear(); data.removed.forEach(k=>removed.add(k));
    next.forEach((v,k)=>holes.set(k,v)); resolve('restore',false);
  }
  // Merge adjacent filled cells within each row. Surface triangles and
  // contact queries share coordinates even when a different skin is loaded.
  function faces(name) {
    const p=panelOf(name), vertices=[];
    const quad=(a,b,c,d)=>vertices.push(...a,...b,...c,...a,...c,...d);
    const depth=p.depth||0;
    for(let j=0;j<p.rows;j++){
      const y=j*p.dy, h=(j+1)*p.dy;
      const filled=(i,r)=>solid(name,(i+.5)*p.dx,(r+.5)*p.dy);
      for(let i=0;i<p.columns;){
        if(!filled(i,j)){ i++; continue; }
        const x=i*p.dx;
        while(i<p.columns && filled(i,j)){
          const l=i*p.dx, r=(i+1)*p.dx;
          if(depth && !filled(i,j-1)) quad([l,y,-depth],[r,y,-depth],[r,y,0],[l,y,0]);
          if(depth && !filled(i,j+1)) quad([l,h,0],[r,h,0],[r,h,-depth],[l,h,-depth]);
          i++;
        }
        const w=i*p.dx;
        quad([x,y,0],[w,y,0],[w,h,0],[x,h,0]);
        if(depth){
          quad([x,h,-depth],[w,h,-depth],[w,y,-depth],[x,y,-depth]);
          quad([x,h,0],[x,h,-depth],[x,y,-depth],[x,y,0]);
          quad([w,y,0],[w,y,-depth],[w,h,-depth],[w,h,0]);
        }
      }
    }
    return new Float32Array(vertices);
  }
  return {solid,sweep,remove,repair,snapshot,restore,faces,alive:name=>{check(name);return !lost.has(name);}};
}
