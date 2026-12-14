// The MCP server (drawever mcp) over stdio, against the stand-in API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, GOOD_KEY, PNG, MP4 } from './mock-api.js';

const BIN = fileURLToPath(new URL('../bin/drawever.js', import.meta.url));
// The Node that runs drawever (DRAWEVER_TEST_NODE tries another version: the tests need Node 20+, drawever 18.18+)
const NODE = process.env.DRAWEVER_TEST_NODE || process.execPath;
let mock;
let home;
let outDir;
let photo;
let secret;

before(async () => {
  mock = await startMock();
  home = realpathSync(mkdtempSync(join(tmpdir(), 'drawever-mcp-')));
  outDir = join(home, 'results');
  photo = join(home, 'photo.png');
  secret = join(home, 'id_rsa');
  writeFileSync(photo, PNG);
  writeFileSync(secret, '-----BEGIN OPENSSH PRIVATE KEY-----\nnot real\n');
});
after(() => mock.close());

/** A running `drawever mcp`, spoken to as an MCP client would */
function server({ key = GOOD_KEY } = {}) {
  const child = spawn(NODE, [BIN, 'mcp'], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      DRAWEVER_CONFIG_DIR: join(home, 'config'),
      DRAWEVER_API_URL: mock.base,
      DRAWEVER_OUTPUT_DIR: outDir,
      DRAWEVER_POLL_MS: '20',
      ...(key && { DRAWEVER_API_KEY: key }),
    },
  });
  const waiting = new Map();
  const notes = [];
  const lines = [];
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    lines.push(line);
    const msg = JSON.parse(line); // every stdout line must be JSON-RPC
    if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } else notes.push(msg);
  });
  let next = 1;
  const request = (method, params) => new Promise((resolve) => {
    const id = next++;
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  const call = (name, args, meta) => request('tools/call', { name, arguments: args, ...(meta && { _meta: meta }) });
  const close = () => new Promise((resolve) => { child.on('close', resolve); child.stdin.end(); });
  return { request, notify, call, notes, lines, close, stderr: () => stderr };
}

test('initialize, list tools', async () => {
  const s = server();
  const init = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'drawever');
  assert.ok(init.result.capabilities.tools);
  assert.match(init.result.instructions, /credits/);
  s.notify('notifications/initialized', {});
  const old = await s.request('initialize', { protocolVersion: '2023-01-01', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(old.result.protocolVersion, '2025-11-25');
  const { result } = await s.request('tools/list', {});
  const names = result.tools.map((t) => t.name);
  assert.deepEqual(names, ['photo_to_anime', 'image_editor', 'text_to_image', 'image_upscaler', 'background_remover', 'hair_color_changer', 'drawing_enhancer', 'image_to_video', 'text_to_speech', 'video_captions', 'get_job', 'get_credits', 'list_voices']);
  for (const t of result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.description.length > 20);
  }
  const anime = result.tools[0];
  assert.deepEqual(anime.inputSchema.required, ['image']);
  assert.deepEqual(anime.inputSchema.properties.style.enum, ['anime', '3d', 'ghibli', 'manga', 'comic', 'cgi', 'neonsketch']);
  const tts = result.tools.find((t) => t.name === 'text_to_speech');
  assert.equal(tts.inputSchema.properties.voice_id.enum, undefined); // 300+ voices: list_voices instead
  assert.deepEqual((await s.request('ping')).result, {});
  assert.equal((await s.request('no/such/method')).error.code, -32601);
  await s.close();
});

test('photo_to_anime: saves the file, returns the path and the picture', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const r = (await s.call('photo_to_anime', { image: photo, style: 'manga', pro: 'true' })).result;
  assert.equal(r.isError, undefined, JSON.stringify(r));
  assert.match(r.content[0].text, /^Saved: /);
  assert.equal(r.content[1].type, 'image');
  assert.equal(r.content[1].mimeType, 'image/png');
  assert.equal(r.structuredContent.file, join(outDir, 'photo-anime.png'));
  assert.deepEqual(readFileSync(r.structuredContent.file), PNG);
  const post = mock.calls.filter((c) => c.method === 'POST').at(-1);
  assert.deepEqual(post.fields, { style: 'manga', pro: true });
  assert.equal(post.query.wait, '50');
  assert.match(post.headers['user-agent'], /^drawever-mcp\//);
  // into a folder the assistant picks
  const r2 = (await s.call('text_to_image', { prompt: 'a lighthouse', output_path: join(home, 'site', 'hero.png') })).result;
  assert.equal(r2.structuredContent.file, join(home, 'site', 'hero.png'));
  await s.close();
});

test('old protocol: no structuredContent', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '1' } });
  const r = (await s.call('text_to_image', { prompt: 'a cat' })).result;
  assert.equal(r.structuredContent, undefined);
  assert.match(r.content[0].text, /Saved: /);
  await s.close();
});

test('a file that is not a picture is refused and never sent', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const before = mock.calls.filter((c) => c.method === 'POST').length;
  const r = (await s.call('photo_to_anime', { image: secret })).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /not a picture/);
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, before);
  const bad = (await s.call('photo_to_anime', { image: photo, style: 'pixar' })).result;
  assert.equal(bad.isError, true);
  const extra = (await s.call('photo_to_anime', { image: photo, colour: 'red' })).result;
  assert.equal(extra.isError, true);
  assert.equal((await s.call('no_such_tool', {})).error.code, -32602);
  await s.close();
});

test('video without progress support: returns the job id, get_job gets it', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const r = (await s.call('image_to_video', { prompt: 'waves' })).result;
  assert.equal(r.structuredContent.status, 'processing');
  const id = r.structuredContent.queueId;
  assert.match(r.content[0].text, /get_job/);
  const got = (await s.call('get_job', { queue_id: id })).result;
  assert.equal(got.isError, undefined, JSON.stringify(got));
  assert.ok(got.structuredContent.file.endsWith('.mp4'));
  assert.deepEqual(readFileSync(got.structuredContent.file), MP4);
  assert.equal(got.content.length, 1); // no inline picture for a video
  await s.close();
});

test('video with a progress token: progress notes, then the result', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const r = (await s.call('image_to_video', { prompt: 'waves', image: photo }, { progressToken: 'p1' })).result;
  assert.equal(r.isError, undefined, JSON.stringify(r));
  assert.ok(existsSync(r.structuredContent.file));
  const progress = s.notes.filter((n) => n.method === 'notifications/progress');
  assert.ok(progress.length >= 1);
  assert.equal(progress[0].params.progressToken, 'p1');
  await s.close();
});

test('get_credits, list_voices', async () => {
  const s = server();
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const credits = (await s.call('get_credits', {})).result;
  assert.equal(credits.structuredContent.credits, 50);
  const voices = (await s.call('list_voices', { language: 'arabic' })).result;
  assert.match(voices.content[0].text, /Arabic_/);
  assert.doesNotMatch(voices.content[0].text, /English_/);
  await s.close();
});

test('no key: tools still listed, calls explain how to get one', async () => {
  const s = server({ key: null });
  await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal((await s.request('tools/list', {})).result.tools.length, 13);
  const r = (await s.call('photo_to_anime', { image: photo })).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /studio\/account#api-keys/);
  assert.match(s.stderr(), /no API key yet/);
  // stdout carried JSON-RPC only
  for (const line of s.lines) assert.equal(JSON.parse(line).jsonrpc, '2.0');
  await s.close();
});
