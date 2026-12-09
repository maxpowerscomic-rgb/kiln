/**
 * Kiln surfaces in a Three.js game: one file to copy beside the textures (`kiln surface-export` does it).
 *
 *   import { loadKilnSurface, applyKilnSurface } from './kiln-surface.js';
 *   const sand = await loadKilnSurface('/textures/kiln/rr_sand.contract.json');          // phone size, variant 1
 *   const mat = new THREE.MeshStandardMaterial();
 *   applyKilnSurface(mat, sand, { mapping: 'world', fade: [40, 140] });
 *
 * What it adds to a MeshStandardMaterial (or Physical), through onBeforeCompile:
 * - Stochastic tiling (hex tiling after Mikkelsen 2022): the plane is split into hexagons, each reads the
 *   texture at its own random offset (and, for surfaces with no direction, its own rotation), and
 *   neighbours blend by height, so a large area never shows the tile repeating. 3 reads per map.
 * - Distance fade: from fade[0] to fade[1] metres the surface eases to its mean colour, roughness and
 *   occlusion and the normal flattens, so far ground neither shimmers nor shows a pattern.
 * - Two modes. 'replace': the set's colour is the colour. 'detail': the set's colour divided by its mean
 *   multiplies what the material already has (vertex colours, a tint), so a game keeps its own colour key
 *   and borrows only the light and shade, normal, roughness and occlusion.
 * - Mapping 'world' (planar on world X/Z, for ground: no UVs needed, slopes tilt correctly) or 'uv'.
 *
 * Cost per pixel with stochastic tiling: 9 texture reads (3 maps x 3) and about 60 ALU; with it off, 3 reads.
 * Past fade[1] only the mean is used (no reads), so far ground is cheap.
 * Needs WebGL 2 (textureGrad), which every Three.js release since r163 requires anyway.
 */
import * as THREE from 'three';

export const KILN_SURFACE_PARS = /* glsl */ `
uniform sampler2D ksColorMap;
uniform sampler2D ksNormalMap;
uniform sampler2D ksOrhMap;
uniform vec4 ksA;        // tile metres, stochastic (0/1), rotate (0/1), mode (0 replace, 1 detail)
uniform vec4 ksFade;     // fade start, fade end, height-blend contrast, normal strength
uniform vec4 ksMean;     // mean colour (linear), mean roughness
uniform vec4 ksMix;      // colour strength, roughness strength, occlusion strength, mean occlusion
varying vec3 vKsWorld;
#ifdef KS_UV
varying vec2 vKsUv;
#endif
vec3 ksCol; vec3 ksN; vec3 ksOrh; float ksFar;

vec2 ksHash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
mat2 ksRot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// One read of all three maps at a hex vertex: offset (and rotation) from the vertex id.
void ksTap(vec2 uv, vec2 dx, vec2 dy, vec2 id, out vec3 col, out vec3 nrm, out vec3 orh) {
  vec2 h = ksHash2(id);
  mat2 R = ksRot(ksA.z * floor(h.x * 4.0) * 1.5707963);      // quarter turns keep texel grids aligned
  vec2 st = R * uv + h * 7.31;
  vec2 gx = R * dx, gy = R * dy;
  col = textureGrad(ksColorMap, st, gx, gy).rgb;
  vec3 n = textureGrad(ksNormalMap, st, gx, gy).xyz * 2.0 - 1.0;
  n.xy = transpose(R) * n.xy;                                 // turn the normal back with the texture
  nrm = n;
  orh = textureGrad(ksOrhMap, st, gx, gy).rgb;
}

void ksSample(vec2 uv) {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (ksA.y < 0.5) {
    vec4 c = texture(ksColorMap, uv);
    ksCol = c.rgb; ksN = texture(ksNormalMap, uv).xyz * 2.0 - 1.0; ksOrh = texture(ksOrhMap, uv).rgb;
    return;
  }
  // Triangle grid over the plane (hexagons are the neighbourhoods of its vertices).
  vec2 g = uv * 2.0;                                           // about two hexes per tile
  vec2 sk = vec2(g.x - 0.57735027 * g.y, 1.15470054 * g.y);
  vec2 b = floor(sk); vec3 t = vec3(fract(sk), 0.0); t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  vec3 w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  vec2 v1 = b + vec2(s, s), v2 = b + vec2(s, 1.0 - s), v3 = b + vec2(1.0 - s, s);
  vec3 c1, c2, c3, n1, n2, n3, o1, o2, o3;
  ksTap(uv, dx, dy, v1, c1, n1, o1);
  ksTap(uv, dx, dy, v2, c2, n2, o2);
  ksTap(uv, dx, dy, v3, c3, n3, o3);
  // Height blend: where hexes meet, the higher material wins (pebbles over sand), with a short soft edge.
  vec3 hw = w + ksFade.z * vec3(o1.b, o2.b, o3.b);
  float m = max(hw.x, max(hw.y, hw.z)) - 0.18;
  vec3 bw = max(hw - m, 0.0); bw /= (bw.x + bw.y + bw.z);
  vec3 col = c1 * bw.x + c2 * bw.y + c3 * bw.z;
  // Keep the contrast a single read would have had (blending three reads flattens it).
  col = ksMean.rgb + (col - ksMean.rgb) / max(0.6, sqrt(dot(bw, bw)) * 1.0 + 0.25);
  ksCol = clamp(col, 0.0, 1.0);
  ksN = normalize(vec3(n1.xy * bw.x + n2.xy * bw.y + n3.xy * bw.z, n1.z * bw.x + n2.z * bw.y + n3.z * bw.z));
  ksOrh = o1 * bw.x + o2 * bw.y + o3 * bw.z;
}

// A tangent frame from screen derivatives, for UV mapping on meshes without tangents.
mat3 ksFrame(vec3 eye, vec3 n, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye); vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float d = max(dot(T, T), dot(B, B)); float sc = d == 0.0 ? 0.0 : inversesqrt(d);
  return mat3(T * sc, B * sc, n);
}
`;

const VERTEX_PARS = `varying vec3 vKsWorld;\n#ifdef KS_UV\nvarying vec2 vKsUv;\n#endif`;
const VERTEX_MAIN = /* glsl */ `
  { vec4 ksP = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    ksP = instanceMatrix * ksP;
  #endif
    vKsWorld = (modelMatrix * ksP).xyz; }
  #ifdef KS_UV
    vKsUv = uv;
  #endif
`;

const COLOR = /* glsl */ `
  {
  #ifdef KS_UV
    vec2 ksUv = vKsUv * KS_REPEAT;
  #else
    vec2 ksUv = vKsWorld.xz / ksA.x;
  #endif
    float ksDist = distance(vKsWorld, cameraPosition);
    ksFar = smoothstep(ksFade.x, ksFade.y, ksDist);
    if (ksFar < 0.999) { ksSample(ksUv); }
    else { ksCol = ksMean.rgb; ksN = vec3(0.0, 0.0, 1.0); ksOrh = vec3(ksMix.w, ksMean.a, 0.5); }
    ksCol = mix(ksCol, ksMean.rgb, ksFar);
    ksN = normalize(mix(ksN, vec3(0.0, 0.0, 1.0), ksFar));
    ksOrh = mix(ksOrh, vec3(ksMix.w, ksMean.a, ksOrh.b), ksFar);
  #ifdef KS_DETAIL
    diffuseColor.rgb *= mix(vec3(1.0), ksCol / max(ksMean.rgb, vec3(0.02)), ksMix.x);
  #else
    diffuseColor.rgb *= mix(ksMean.rgb, ksCol, ksMix.x);
  #endif
  }
`;

const ROUGH = `roughnessFactor = clamp(mix(roughnessFactor, roughnessFactor * ksOrh.g / max(0.05, ksMean.a), ksMix.y), 0.02, 1.0);\n`;
const ROUGH_REPLACE = `roughnessFactor = mix(roughnessFactor, ksOrh.g, ksMix.y);\n`;

const NORMAL_WORLD = /* glsl */ `
  {
    vec3 ksNw = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    vec3 ksT = normalize(vec3(1.0, 0.0, 0.0) - ksNw * ksNw.x);
    vec3 ksB = cross(ksT, ksNw);
    vec3 ksTn = vec3(ksN.xy * ksFade.w, ksN.z);
    vec3 ksPw = normalize(ksT * ksTn.x + ksB * ksTn.y + ksNw * ksTn.z);
    normal = normalize((viewMatrix * vec4(ksPw, 0.0)).xyz);
  }
`;
const NORMAL_UV = /* glsl */ `
  {
    mat3 ksTBN = ksFrame(-vViewPosition, normal, vKsUv * KS_REPEAT);
    normal = normalize(ksTBN * vec3(ksN.xy * ksFade.w, ksN.z));
  }
`;
const AO = `{ float ksAo = mix(1.0, ksOrh.r, ksMix.z); reflectedLight.indirectDiffuse *= ksAo; reflectedLight.indirectSpecular *= ksAo; reflectedLight.directDiffuse *= mix(1.0, ksAo, 0.35); }\n`;

/**
 * Loads a surface's textures from its contract. Returns { contract, textures: { color, normal, orh }, mean }.
 *   size     which exported size (default: the smallest, the phone size)
 *   variant  1-based (default 1)
 */
export async function loadKilnSurface(contractUrl, { size, variant = 1, loader = new THREE.TextureLoader(), anisotropy = 4 } = {}) {
  const contract = await (await fetch(contractUrl)).json(), base = contractUrl.replace(/[^/]*$/, '');
  const sizes = contract.exported?.sizes || contract.sizes, sz = size || Math.min(...sizes);
  const v = contract.variants[Math.max(0, Math.min(contract.variants.length - 1, variant - 1))];
  const file = (map) => base + (contract.exported?.files || v.files)[map].replace('{size}', sz).replace('{variant}', v.n);
  const load = (map, srgb) => new Promise((res, rej) => loader.load(file(map), (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = anisotropy; res(t); }, undefined, rej));
  const [color, normal, orh] = await Promise.all([load('color', true), load('normal', false), load('orh', false)]);
  return { contract, textures: { color, normal, orh }, mean: v.mean || contract.mean };
}

/**
 * Adds a Kiln surface to a MeshStandardMaterial. Returns the uniforms, so a game can change them live.
 *   mapping   'world' (planar on X/Z, tile from the contract) or 'uv' (the mesh's UVs; repeat = tiles per UV unit)
 *   mode      'replace' (default) or 'detail' (keeps the material's own colours, see above)
 *   stochastic  default true; rotate  default from the contract (off for directional surfaces like ripples)
 *   fade      [start, end] metres          strength  { color, roughness, ao, normal } 0..1 (normal can exceed 1)
 */
export function applyKilnSurface(material, surface, { mapping = 'world', repeat = 1, mode = 'replace', stochastic = true, rotate, fade = [40, 140], strength = {}, heightBlend = 0.6, tile } = {}) {
  const c = surface.contract, mean = surface.mean || c.mean, mc = new THREE.Color(mean.color);
  const u = {
    ksColorMap: { value: surface.textures.color }, ksNormalMap: { value: surface.textures.normal }, ksOrhMap: { value: surface.textures.orh },
    ksA: { value: new THREE.Vector4(tile || c.tile.metres, stochastic ? 1 : 0, (rotate ?? c.tiling?.rotate ?? true) ? 1 : 0, mode === 'detail' ? 1 : 0) },
    ksFade: { value: new THREE.Vector4(fade[0], Math.max(fade[0] + 1, fade[1]), heightBlend, strength.normal ?? 1) },
    ksMean: { value: new THREE.Vector4(mc.r, mc.g, mc.b, mean.roughness) },
    ksMix: { value: new THREE.Vector4(strength.color ?? 1, strength.roughness ?? 1, strength.ao ?? 1, mean.ao) },
  };
  const prev = material.onBeforeCompile, prevKey = material.customProgramCacheKey?.bind(material);
  material.defines = { ...(material.defines || {}), ...(mapping === 'uv' && { KS_UV: '', KS_REPEAT: Number(repeat).toFixed(4) }), ...(mode === 'detail' && { KS_DETAIL: '' }) };
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${KILN_SURFACE_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${mode === 'detail' ? ROUGH : ROUGH_REPLACE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${mapping === 'uv' ? NORMAL_UV : NORMAL_WORLD}`)
      .replace('#include <aomap_fragment>', `${AO}#include <aomap_fragment>`);
  };
  material.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|kiln-surface-${mapping}-${mode}-${repeat}`;
  material.needsUpdate = true;
  return u;
}
