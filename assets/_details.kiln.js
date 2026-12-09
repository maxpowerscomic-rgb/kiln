// One post and one slab per surface detail. Not a real asset.
export const meta = { name: '_details', budget: 20000 };
export default ({ cyl, box, part }) => {
  const d = [['woodgrain', 'wood'], ['planks', 'wood_light'], ['bark', 'bark'], ['stone', 'stone'], ['brushed', 'steel'], ['hammered', 'copper'], ['weave', 'cream'], ['leather', 'leather'], ['scales', 'teal']];
  return d.flatMap(([name, sw], i) => [
    part(name + '_post', cyl(0.07, 0.4, { seg: 12 }).at(i * 0.3 - 1.2, 0, 0), { swatch: sw, detail: name, smooth: 60, finish: name === 'brushed' || name === 'hammered' ? 'metal' : null }),
    part(name + '_slab', box(0.24, 0.24, 0.04).at(i * 0.3 - 1.2, 0, 0.3), { swatch: sw, detail: name, detailSize: 0.24 }),
  ]);
};
