// The CLI against the stand-in API. Run: npm test (node --test)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, GOOD_KEY, BROKE_KEY, PNG, MP4 } from './mock-api.js';

const BIN = fileURLToPath(new URL('../bin/drawever.js', import.meta.url));
// The Node that runs drawever (DRAWEVER_TEST_NODE tries another version: the tests need Node 20+, drawever 18.18+)
const NODE = process.env.DRAWEVER_TEST_NODE || process.execPath;
let mock;
let home;
let work;

before(async () => {
  mock = await startMock();
  home = realpathSync(mkdtempSync(join(tmpdir(), 'drawever-home-')));
  work = realpathSync(mkdtempSync(join(tmpdir(), 'drawever-work-')));
  writeFileSync(join(work, 'photo.png'), PNG);
  writeFileSync(join(work, 'secret.txt'), 'not a picture, should never be sent\n'.repeat(3));
  writeFileSync(join(work, 'clip.mp4'), MP4);
});
after(() => mock.close());

function cli(args, { key = GOOD_KEY, input, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(NODE, [BIN, ...args], {
      cwd: work,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        DRAWEVER_CONFIG_DIR: join(home, 'config'),
        DRAWEVER_API_URL: mock.base,
        DRAWEVER_POLL_MS: '20',
        ...(key && { DRAWEVER_API_KEY: key }),
        ...env,
      },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.end(input ?? '');
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

const posts = () => mock.calls.filter((c) => c.method === 'POST');

test('help and version', async () => {
  const help = await cli(['--help'], { key: null });
  assert.equal(help.code, 0);
  for (const cmd of ['anime', 'edit', 'image', 'remove-bg', 'video', 'speak', 'captions', 'mcp', 'skill']) assert.match(help.out, new RegExp(`\\b${cmd}\\b`));
  assert.equal((await cli(['--version'], { key: null })).out, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  const anime = await cli(['anime', '--help'], { key: null });
  assert.equal(anime.code, 0);
  assert.match(anime.out, /ghibli/);
});

test('tools lists all ten tools without a key', async () => {
  const r = await cli(['tools'], { key: null });
  assert.equal(r.code, 0);
  for (const id of ['photo-to-anime', 'image-editor', 'text-to-image', 'image-upscaler', 'background-remover', 'hair-color-changer', 'drawing-enhancer', 'image-to-video', 'text-to-speech', 'video-captions']) {
    assert.match(r.out, new RegExp(id));
  }
  const live = await cli(['tools', '--live', '--json'], { key: null });
  assert.equal(JSON.parse(live.out).tools.length, 10);
});

test('no key: a clear message and no request', async () => {
  const before = mock.calls.length;
  const r = await cli(['credits'], { key: null });
  assert.equal(r.code, 1);
  assert.match(r.err, /studio\/account#api-keys/);
  assert.equal(mock.calls.length, before);
});

test('credits', async () => {
  const r = await cli(['credits']);
  assert.equal(r.code, 0);
  assert.equal(r.out, '50 credits');
  const json = await cli(['credits', '--json']);
  assert.deepEqual(JSON.parse(json.out), { credits: 50 });
  const last = mock.calls.at(-1);
  assert.equal(last.headers.authorization, `Bearer ${GOOD_KEY}`);
  assert.match(last.headers['user-agent'], /^drawever-cli\//);
});

test('anime: uploads the photo as a file and saves the result', async () => {
  const r = await cli(['anime', 'photo.png', '--style', 'ghibli', '-o', 'out/']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, join(work, 'out', 'photo-anime.png'));
  assert.deepEqual(readFileSync(r.out), PNG);
  assert.match(r.err, /1 credit used, 49 left/);
  const post = posts().at(-1);
  assert.equal(post.path, '/api/v1/tools/photo-to-anime');
  assert.equal(post.query.wait, '90');
  assert.match(post.contentType, /^multipart\/form-data/);
  assert.deepEqual(post.fields, { style: 'ghibli' });
  assert.deepEqual(post.files.image, { type: 'image/png', size: PNG.length, name: 'photo.png' });
});

test('an existing file is kept: the next result gets a new name', async () => {
  const first = await cli(['anime', 'photo.png', '-o', 'keep.png']);
  const second = await cli(['anime', 'photo.png', '-o', 'keep.png']);
  assert.equal(first.out, join(work, 'keep.png'));
  assert.equal(second.out, join(work, 'keep-2.png'));
  const forced = await cli(['anime', 'photo.png', '-o', 'keep.png', '--force']);
  assert.equal(forced.out, join(work, 'keep.png'));
});

test('the saved extension always matches the file type', async () => {
  const r = await cli(['anime', 'photo.png', '-o', 'notes.txt']);
  assert.equal(r.out, join(work, 'notes.txt.png'));
  const jpg = await cli(['anime', 'photo.png', '-o', 'pic.jpg']);
  assert.equal(jpg.out, join(work, 'pic.png'));
});

test('a file that is not a picture is never sent', async () => {
  const before = posts().length;
  const r = await cli(['anime', 'secret.txt']);
  assert.equal(r.code, 1);
  assert.match(r.err, /not a image|not a picture|Drawever can read/);
  assert.equal(posts().length, before);
});

test('wrong choices and unknown options are caught before any request', async () => {
  const before = posts().length;
  const style = await cli(['anime', 'photo.png', '--style', 'pixar']);
  assert.equal(style.code, 1);
  assert.match(style.err, /one of: anime, 3d, ghibli/);
  const unknown = await cli(['anime', 'photo.png', '--colour', 'red']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /Unknown option --colour/);
  const missing = await cli(['image']);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /prompt is required/);
  assert.equal(posts().length, before);
});

test('image: unquoted words become the description, JSON output', async () => {
  const r = await cli(['image', 'a', 'red', 'fox', 'in', 'snow', '--ratio', '16:9', '--pro', '--json']);
  assert.equal(r.code, 0, r.err);
  const data = JSON.parse(r.out);
  assert.equal(data.credits, 1);
  assert.ok(existsSync(data.file));
  const post = posts().at(-1);
  assert.equal(post.contentType, 'application/json');
  assert.deepEqual(post.fields, { prompt: 'a red fox in snow', aspectRatio: '16:9', pro: true });
});

test('restore always sends style restore', async () => {
  const r = await cli(['restore', 'photo.png']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(posts().at(-1).fields, { style: 'restore' });
});

test('video: waits for a running job and downloads the result', async () => {
  const r = await cli(['video', 'waves on a beach', '--image', 'photo.png', '-o', 'vid']);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.endsWith('.mp4'), r.out);
  assert.deepEqual(readFileSync(r.out), MP4);
  assert.match(r.err, /7 credits used/);
});

test('--no-wait prints the job id; job gets the result', async () => {
  const started = await cli(['anime', 'photo.png', '--no-wait']);
  assert.equal(started.code, 0, started.err);
  assert.match(started.out, /^[a-f0-9]{24}$/);
  assert.equal(posts().at(-1).query.wait, '0');
  const got = await cli(['job', started.out, '-o', 'jobs/']);
  assert.equal(got.code, 0, got.err);
  assert.ok(existsSync(got.out));
});

test('out of credits: the code, the message and where to buy', async () => {
  const r = await cli(['anime', 'photo.png'], { key: BROKE_KEY });
  assert.equal(r.code, 1);
  assert.match(r.err, /INSUFFICIENT_CREDITS/);
  assert.match(r.err, /studio\/checkout/);
  const json = await cli(['anime', 'photo.png', '--json'], { key: BROKE_KEY });
  assert.equal(JSON.parse(json.out).error.code, 'INSUFFICIENT_CREDITS');
});

test('bad key', async () => {
  const r = await cli(['credits'], { key: `dw_${'z'.repeat(40)}` });
  assert.equal(r.code, 1);
  assert.match(r.err, /INVALID_API_KEY/);
});

test('speak reads text from stdin with -', async () => {
  const r = await cli(['speak', '-', '--voice', 'English_radiant_girl'], { input: 'Hello there, welcome!\n' });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(posts().at(-1).fields, { text: 'Hello there, welcome!', voice_id: 'English_radiant_girl' });
});

test('run: any tool by id, fields by name in any spelling', async () => {
  const r = await cli(['run', 'background-remover', '--image', 'photo.png', '--background-color', 'white']);
  assert.equal(r.code, 0, r.err);
  const post = posts().at(-1);
  assert.equal(post.path, '/api/v1/tools/background-remover');
  assert.deepEqual(post.fields, { background_color: 'white' });
  assert.equal(post.files.image.type, 'image/png');
});

test('login saves the key privately; logout removes it', async () => {
  const bad = await cli(['login'], { key: null, input: 'hello\n' });
  assert.equal(bad.code, 2);
  const r = await cli(['login'], { key: null, input: `${GOOD_KEY}\n` });
  assert.equal(r.code, 0, r.err);
  const file = join(home, 'config', 'config.json');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).apiKey, GOOD_KEY);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(r.out + r.err, new RegExp(GOOD_KEY));
  const credits = await cli(['credits'], { key: null });
  assert.equal(credits.out, '50 credits');
  const out = await cli(['logout'], { key: null });
  assert.equal(out.code, 0);
  assert.equal((await cli(['credits'], { key: null })).code, 1);
});

test('skill: prints and installs the skill file', async () => {
  const shown = await cli(['skill'], { key: null });
  assert.match(shown.out, /^---\nname: drawever\n/);
  const installed = await cli(['skill', 'install', '--project'], { key: null });
  assert.equal(installed.code, 0, installed.err);
  assert.equal(installed.out, join(work, '.claude', 'skills', 'drawever', 'SKILL.md'));
  const again = await cli(['skill', 'install', '--project'], { key: null });
  assert.equal(again.code, 1);
  assert.ok(readdirSync(join(work, '.claude', 'skills', 'drawever')).includes('SKILL.md'));
});
