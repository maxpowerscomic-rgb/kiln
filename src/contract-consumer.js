/**
 * A game, as far as the contract test needs one. It is given only an asset's contract and a way to load its GLB, and
 * uses contract fields alone (no geometry inspection, no knowledge of the asset) through the shipped runtime
 * (runtime/kiln-runtime.js, runtime/kiln-break.js). Shared by test/contract-integration.test.js (Node), src/enginecheck-core.js and
 * scripts/contract-check-browser.js (a real browser page).
 *
 *   const game = await useAsset({ contract, loader, scene, THREE });   // loader: anything with loadAsync(url) -> gltf
 *   game.place([x, y, z]); game.state('open'); game.jointToLimit('lid'); game.attach('handle', prop); game.play('walk', 0.5); game.breakAll();
 */
import { kiln } from '../runtime/kiln-runtime.js';
import { kilnBreak } from '../runtime/kiln-break.js';

export async function useAsset({ contract, loader, scene, THREE }) {
  if (contract.contractVersion !== 2) throw new Error(`contract version ${contract.contractVersion ?? 1}: this game reads version 2`);
  const root = await kiln.load(loader, contract.files.model);
  scene.add(root);
  const settle = (seconds = 2) => { for (let t = 0; t < seconds; t += 1 / 30) kiln.update(1 / 30); root.updateMatrixWorld(true); };
  return {
    root,
    /** Stand it on the ground at `spot`, facing +Z (the contract's convention says where its origin and front are). */
    place(spot) {
      if (contract.conventions.forward !== '+Z' || contract.conventions.up !== '+Y') throw new Error('unknown conventions');
      const lift = /base/.test(contract.conventions.origin) ? 0 : -contract.bounds.min[1];   // a held prop's origin is its grip: lift it so its lowest point touches the ground
      root.position.set(spot[0], spot[1] + lift, spot[2]); root.rotation.set(0, 0, 0); root.updateMatrixWorld(true);
    },
    /** Switch to a named state from contract.states. */
    state(name) {
      const s = contract.states.find((x) => x.state === name); if (!s) throw new Error(`no state ${name} in the contract`);
      kiln.state(root, name, 0.2); settle(); return s;
    },
    /** Move a joint to the end of its range, as the contract gives it. */
    jointToLimit(part) {
      const j = contract.joints.find((x) => x.part === part); if (!j) throw new Error(`no joint ${part} in the contract`);
      kiln.move(root, part, j.type === 'spin' ? 0.25 : 1); root.updateMatrixWorld(true); return j;
    },
    /** Attach a prop at a named anchor. */
    attach(anchor, prop) {
      const a = contract.anchors.find((x) => x.name === anchor); if (!a) throw new Error(`no anchor ${anchor} in the contract`);
      kiln.anchor(root, a.name).add(prop); root.updateMatrixWorld(true); return a;
    },
    /** Play a clip from contract.rig.clips for `seconds`. */
    play(clip, seconds = 0.5) {
      const c = contract.rig?.clips.find((x) => x.name === clip); if (!c) throw new Error(`no clip ${clip} in the contract`);
      kiln.play(root, clip, { fade: 0 }); settle(seconds); return c;
    },
    /** Break all of it, if the contract says it breaks. */
    breakAll() {
      if (!contract.breakable) throw new Error('the contract says this does not break');
      kilnBreak.setup({ scene }); kilnBreak.shatter(root); for (let t = 0; t < 1; t += 1 / 30) kilnBreak.update(1 / 30); scene.updateMatrixWorld(true);
      return kilnBreak.left(root);
    },
  };
}
