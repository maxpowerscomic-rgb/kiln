// Adapter for the archived 50-bay recipe. Leave the source untouched.
export function relations(names) {
  return Object.fromEntries(names.map(name=>{
    const group=/^lot_\d+/.exec(name)?.[0];
    if (!group) throw Error('Expected a parcel part: '+name);
    const essential=/Glass_|_pier_|_door_/.test(name);
    return [name,{group,essential,detail:[/Glass_|_canopy_/.test(name)?'full':'front', essential?'front':'omit']}];
  }));
}
