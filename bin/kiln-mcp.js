#!/usr/bin/env node
/**
 * Kiln as an MCP server: any coding agent (Claude Code, Cursor, Codex) can model game assets as code.
 * The agent does the thinking on its own account; Kiln builds, renders and checks locally for free.
 *
 * Add to a project:   claude mcp add kiln -- node /path/to/kiln/bin/kiln-mcp.js
 * or in .mcp.json:    { "mcpServers": { "kiln": { "command": "node", "args": ["/path/to/kiln/bin/kiln-mcp.js"] } } }
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out'), ASSETS = path.join(ROOT, 'assets');
const NAME = z.string().regex(/^[a-z0-9_]+$/).describe('Asset name: lower case, digits and underscores, e.g. "wooden_chest"');
const cli = (args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT });
  let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => resolve({ ok: code === 0, out: out.trim() }));
});
const text = (t) => ({ type: 'text', text: t });
const image = (f) => (fs.existsSync(f) ? [{ type: 'image', data: fs.readFileSync(f).toString('base64'), mimeType: 'image/png' }] : []);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const reply = (r, pics = []) => ({ content: [text(r.out || (r.ok ? 'Done.' : 'Failed.')), ...pics], isError: !r.ok });

const server = new McpServer({ name: 'kiln', version: '0.1.0' }, {
  instructions: 'Kiln builds 3D game assets from code. Before a new asset, ask the user which graphic style it is in, or which existing batch it belongs to; then call kiln_guide with that style. Typical flow: kiln_placeholder (so the game runs now) -> kiln_write (your model code; returns renders to look at) -> fix and kiln_write again -> kiln_export into the game project. Every asset comes with a contract (size, parts, joints, anchors, options, usage code): read it with kiln_contract instead of guessing.',
});

server.registerTool('kiln_guide', {
  description: 'The Kiln modelling reference: every shape, part option, style preset, and the rules for options, moving parts and attachment points. Read this once before writing an asset.',
  inputSchema: { style: z.string().regex(/^[a-z0-9-]+$/).optional().describe('Also include this style guide. Leave out to list the styles.') },
}, async ({ style }) => ({ content: [text([read(path.join(ROOT, 'CHEATSHEET.md')), (style && read(path.join(ROOT, 'styles', style + '.md'))) || 'Styles: ' + fs.readdirSync(path.join(ROOT, 'styles')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).join(', ') + '. Kiln has no default style: ask the user which one, or which existing batch of theirs (batches in library.json), before modelling.'].join('\n\n'))] }));

server.registerTool('kiln_placeholder', {
  description: 'Make an instant stand-in model (a rounded box of the final size, same origin and conventions) so game code can be written and run before the real asset exists. The real asset later replaces it under the same name, so no game code changes.',
  inputSchema: { name: NAME, width: z.number().positive(), height: z.number().positive(), depth: z.number().positive().describe('Along +Z, the facing direction') },
}, async ({ name, width, height, depth }) => reply(await cli(['placeholder', name, `--size=${width}x${height}x${depth}`])));

server.registerTool('kiln_write', {
  description: 'Write (or replace) an asset\'s source code and build it. Returns the build report (triangles, size, errors, warnings) and a picture of the model from several views so you can judge it. Fix every ERROR line; then look at the picture and improve the model.',
  inputSchema: { name: NAME, source: z.string().describe('The full .kiln.js module: export const meta, optional export const options, export default (kit, options) => [parts...]'), views: z.string().optional().describe('Comma-separated views, default "3/4,front,side,back,top"') },
}, async ({ name, source, views }) => {
  fs.mkdirSync(ASSETS, { recursive: true }); fs.writeFileSync(path.join(ASSETS, name + '.kiln.js'), source);
  const r = await cli(['build', name, '--views=' + (views || '3/4,front,side,back,top')]);
  return reply(r, image(path.join(OUT, name + '.sheet.png')));
});

server.registerTool('kiln_source', { description: 'Read an asset\'s current source code (to edit one part and write it back).', inputSchema: { name: NAME } },
  async ({ name }) => { const s = read(path.join(ASSETS, name + '.kiln.js')); return { content: [text(s || `No asset "${name}".`)], isError: !s }; });

server.registerTool('kiln_look', {
  description: 'Render the last build again from chosen views. Views: 3/4, front, side, back, top, low, wire, silhouette, parts (labelled). Zoom with "front@0.5x2.2" (aim point up the model, zoom factor).',
  inputSchema: { name: NAME, views: z.string().describe('Comma-separated views') },
}, async ({ name, views }) => reply(await cli(['look', name, '--views=' + views]), image(path.join(OUT, name + '.sheet.png'))));

server.registerTool('kiln_contract', {
  description: 'The asset\'s contract as JSON: size in metres, axes, origin, every part with its bounds, movable joints (with the clip name baked into the GLB), named attachment points, options, and ready-to-paste Three.js usage code. Read this before writing game code that uses the asset.',
  inputSchema: { name: NAME },
}, async ({ name }) => reply(await cli(['contract', name])));

server.registerTool('kiln_set_options', {
  description: 'Choose values for an asset\'s options (for example paint=teal, wheel_size=0.45) and rebuild. No AI is involved: the same code runs with different settings.',
  inputSchema: { name: NAME, values: z.record(z.string(), z.union([z.string(), z.number()])) },
}, async ({ name, values }) => reply(await cli(['set', name, ...Object.entries(values).map(([k, v]) => `${k}=${v}`), '--views=3/4,front']), image(path.join(OUT, name + '.sheet.png'))));

server.registerTool('kiln_variants', {
  description: 'Build several variants of an asset by combining its options at random, and return one picture of them all. Use for crowds, traffic, loot tables, or to let the user pick a look. Keep one with kiln_set_options.',
  inputSchema: { name: NAME, count: z.number().int().min(2).max(12).optional(), seed: z.number().int().optional() },
}, async ({ name, count, seed }) => reply(await cli(['variants', name, '--n=' + (count || 6), ...(seed !== undefined ? ['--seed=' + seed] : [])]), image(path.join(OUT, 'variants', name, 'v.sheet.png'))));

server.registerTool('kiln_export', {
  description: 'Copy an asset into a game project folder: <name>.glb, <name>.contract.json, <name>.kiln.js (its source) and kiln-runtime.js (a small Three.js helper: kiln.load, kiln.move, kiln.animate, kiln.spin, kiln.anchor, kiln.part).',
  inputSchema: { name: NAME, folder: z.string().describe('Absolute path of the folder to copy into, e.g. /path/to/game/public/assets') },
}, async ({ name, folder }) => reply(await cli(['export', name, folder])));

server.registerTool('kiln_list', { description: 'List the assets Kiln has, with size and triangle count.', inputSchema: {} }, async () => {
  const rows = fs.readdirSync(ASSETS).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_')).map((f) => {
    const n = f.replace('.kiln.js', ''); let c = null; try { c = JSON.parse(read(path.join(OUT, n + '.contract.json'))); } catch { /* not built */ }
    return c ? `${n}: ${c.size.width} x ${c.size.height} x ${c.size.depth} m, ${c.triangles} triangles${c.placeholder ? ' (placeholder)' : ''}${c.joints.length ? `, ${c.joints.length} moving parts` : ''}${c.options.length ? `, ${c.options.length} options` : ''}` : `${n}: not built`;
  });
  return { content: [text(rows.join('\n') || 'No assets yet.')] };
});

await server.connect(new StdioServerTransport());
