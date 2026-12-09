#!/usr/bin/env node
/**
 * Smoke test for the Kiln MCP server: starts it over stdio, lists the tools, builds "barrel"
 * twice (cold renderer, then warm), then calls kiln_inspect and kiln_list_assets.
 *   node mcp/test-client.mjs
 * Exits non-zero if anything is missing or wrong.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXPECTED = ['build', 'look', 'compare', 'inspect', 'profile', 'palette', 'list_assets', 'read_asset', 'write_asset', 'notes', 'snapshot', 'versions', 'restore'].map((t) => 'kiln_' + t);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? '  pass' : '  FAIL'}  ${what}`); if (!ok) failures++; };

function describe(block) {
  if (block.type === 'text') return `text, ${block.text.length} chars`;
  if (block.type === 'image') {
    const buf = Buffer.from(block.data, 'base64');
    const dims = buf.subarray(0, 8).equals(PNG) ? `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)} px` : 'NOT A PNG';
    return `image ${block.mimeType}, ${dims}, ${buf.length} bytes (${block.data.length} base64 chars)`;
  }
  return block.type;
}

async function timed(client, name, args) {
  const t0 = performance.now();
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
  return { res, ms: Math.round(performance.now() - t0) };
}

const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(HERE, 'server.js')], stderr: 'inherit' });
const client = new Client({ name: 'kiln-test-client', version: '0.1.0' });
const tStart = performance.now();
await client.connect(transport);
console.log(`connected in ${Math.round(performance.now() - tStart)} ms`);

try {
  const { tools } = await client.listTools();
  console.log(`\n${tools.length} tools:`);
  for (const t of tools) console.log(`  ${t.name.padEnd(18)} ${t.title || ''}`);
  for (const name of EXPECTED) check(tools.some((t) => t.name === name), `tool ${name} is registered`);

  const builds = [];
  for (const label of ['first (cold renderer)', 'second (warm renderer)']) {
    const { res, ms } = await timed(client, 'kiln_build', { asset: 'barrel' });
    builds.push(ms);
    console.log(`\nkiln_build barrel, ${label}: ${ms} ms`);
    res.content.forEach((b, i) => console.log(`  content[${i}]: ${describe(b)}`));
    const txt = res.content.find((b) => b.type === 'text'), img = res.content.find((b) => b.type === 'image');
    if (label.startsWith('first') && txt) console.log(txt.text.split('\n').map((l) => '    | ' + l).join('\n'));
    check(!res.isError, 'build succeeded');
    check(!!txt && /barrel: \d+ tris/.test(txt.text), 'text report names the asset and its triangle count');
    check(!!img && img.mimeType === 'image/png' && Buffer.from(img.data, 'base64').subarray(0, 8).equals(PNG), 'contact sheet came back as a PNG image block');
  }
  console.log(`\nbuild timings: first ${builds[0]} ms, second ${builds[1]} ms`);
  check(builds[1] < builds[0], 'second build is faster than the first (renderer stayed warm)');

  const inspect = await timed(client, 'kiln_inspect', { glb: 'out/barrel.glb' });
  console.log(`\nkiln_inspect out/barrel.glb: ${inspect.ms} ms`);
  inspect.res.content.forEach((b, i) => console.log(`  content[${i}]: ${describe(b)}`));
  const info = JSON.parse(inspect.res.content[0].text);
  console.log(`    | ${info.tris} tris, size ${info.size.join(' x ')} m, parts: ${info.parts.map((p) => p.name).join(', ')}`);
  check(!inspect.res.isError && info.tris > 0 && info.parts.length > 0, 'inspect returned triangles and parts');

  const list = await timed(client, 'kiln_list_assets', {});
  console.log(`\nkiln_list_assets: ${list.ms} ms`);
  list.res.content.forEach((b, i) => console.log(`  content[${i}]: ${describe(b)}`));
  const { assets } = JSON.parse(list.res.content[0].text);
  for (const a of assets) console.log(`    | ${a.name.padEnd(14)} ${a.built ? `${a.tris} tris` : 'not built'}${a.match != null ? `, match ${a.match}` : ''}, ${a.versions} versions, ${a.notes} notes`);
  check(!list.res.isError && assets.some((a) => a.name === 'barrel' && a.built), 'list includes a built "barrel"');

  // Guard rails: bad names and paths outside the workspace are refused as tool errors.
  const badName = await timed(client, 'kiln_read_asset', { asset: '../package' });
  check(badName.res.isError === true, 'asset name with a path is refused');
  const badPath = await timed(client, 'kiln_inspect', { glb: '/etc/hosts.glb' });
  check(badPath.res.isError === true, 'GLB path outside the workspace is refused');
} finally {
  await client.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
