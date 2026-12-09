// Catalogue: every baked surface on a rounded block.
import { SURFS } from '../src/surfs.js';
export const meta = { name: '_surfs', budget: 12000, texture: 4096 };
export default ({ box, cyl, part, draw }) => [...Object.keys(SURFS).map((t, i) => part(t, box(0.8, 0.8, 0.8, { round: 0.08, seg: 2 }).at((i % 8) * 1 - 3.5, 0, Math.floor(i / 8) * -1.0 + 1.5), { surf: t })), draw('front', [{ text: 'R7', at: [-2.5, 0.4], size: 0.5, color: '#ffffff' }, { rect: [-1.5, 0.4, 0.5, 0.5, 0.05], groove: 0.01, outline: true, width: 0.015 }], { range: [1.5, 3] })];
