// The `drawever` command. Results go to stdout (the saved file's path, or JSON with --json);
// progress and errors go to stderr, so scripts and AI agents can read the output cleanly.
import { readFile } from 'node:fs/promises';
import { createClient, DraweverError } from './api.js';
import { COMMANDS, ALIASES, TOOLS, toolById, fieldFor, creditsText, creditsFor, inputText } from './catalog.js';
import { resolveKey, saveKey, removeKey, configFile, KEY_SHAPE, KEYS_PAGE, BUY_PAGE, DOCS_PAGE, VERSION, NO_KEY_MESSAGE } from './config.js';
import { saveResult, resultName } from './files.js';
import { runTool } from './run.js';

class UsageError extends Error {}

const GLOBAL_BOOLEANS = new Set(['json', 'quiet', 'force', 'help', 'version', 'wait', 'project', 'live']);
const GLOBAL_VALUES = new Set(['out', 'key', 'timeout', 'dir']);
const SHORT_FLAGS = { o: 'out', h: 'help', v: 'version', q: 'quiet', f: 'force' };
const squash = (s) => String(s).replace(/[-_]/g, '').toLowerCase();

const EXAMPLES = {
  anime: ['drawever anime selfie.jpg --style ghibli', 'drawever anime https://example.com/photo.jpg --pro -o anime.png'],
  edit: ['drawever edit room.jpg "make the walls light blue"', 'drawever edit portrait.png "add a red scarf" --pro'],
  restore: ['drawever restore grandma-1962.jpg'],
  colorize: ['drawever colorize old-photo.jpg -o colorized.png'],
  image: ['drawever image "a cozy bakery storefront at sunrise, photo" --ratio 16:9 -o public/hero.png', 'drawever image "flat icon of a paper plane" --pro'],
  upscale: ['drawever upscale small.png --scale x4'],
  'remove-bg': ['drawever remove-bg product.jpg -o product-cutout.png', 'drawever remove-bg person.jpg --background white'],
  hair: ['drawever hair me.jpg --color red'],
  enhance: ['drawever enhance sketch.jpg --style oil-painting'],
  video: ['drawever video "waves rolling onto a beach at sunset"', 'drawever video --image cat.jpg "the cat turns its head and blinks" --pro'],
  speak: ['drawever speak "Welcome to our shop!" -o welcome.mp3', 'cat script.txt | drawever speak - --voice English_radiant_girl'],
  captions: ['drawever captions talk.mp4 --style ocean --position center'],
};

// ------------------------------------------------------------------ output

let quiet = false;
let jsonMode = false;
const note = (line) => { if (!quiet && !jsonMode) process.stderr.write(line + '\n'); };
const print = (line) => process.stdout.write(line + '\n');

const HINTS = {
  API_KEY_REQUIRED: '',
  INVALID_API_KEY: `Check the key, or make a new one at ${KEYS_PAGE}`,
  PAID_ACCOUNT_REQUIRED: `API keys work for accounts that have bought credits: ${BUY_PAGE}`,
  INSUFFICIENT_CREDITS: `Buy credits: ${BUY_PAGE}`,
  RATE_LIMITED: 'Wait a moment, or run fewer jobs at once (3 at a time, 60 requests a minute).',
  NETWORK: 'Check your internet connection and try again.',
};

function fail(err) {
  if (err instanceof UsageError) {
    if (jsonMode) print(JSON.stringify({ error: { code: 'USAGE', message: err.message } }));
    else process.stderr.write(`drawever: ${err.message}\n`);
    return 2;
  }
  const code = err instanceof DraweverError ? err.code : 'ERROR';
  const message = err?.message || String(err);
  const hint = HINTS[code] || '';
  if (jsonMode) {
    print(JSON.stringify({ error: { code, message, ...(err?.queueId && { queueId: err.queueId }) } }));
  } else {
    process.stderr.write(`drawever: ${message}${code && code !== 'ERROR' ? ` (${code})` : ''}\n`);
    if (hint) process.stderr.write(`  ${hint}\n`);
  }
  return 1;
}

// ------------------------------------------------------------------ arguments

function parse(argv, isBoolean) {
  const positionals = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positionals.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
      let value = eq === -1 ? undefined : a.slice(eq + 1);
      if (name.startsWith('no-') && isBoolean(name.slice(3)) && value === undefined) { opts[name.slice(3)] = false; continue; }
      if (isBoolean(name)) { opts[name] = value === undefined ? true : !/^(false|0|no|off)$/i.test(value); continue; }
      if (value === undefined) {
        value = argv[++i];
        if (value === undefined) throw new UsageError(`--${name} needs a value.`);
      }
      opts[name] = value;
    } else if (/^-[a-z]$/i.test(a)) {
      const name = SHORT_FLAGS[a.slice(1)];
      if (!name) throw new UsageError(`Unknown option ${a}.`);
      if (isBoolean(name)) { opts[name] = true; continue; }
      const value = argv[++i];
      if (value === undefined) throw new UsageError(`${a} needs a value.`);
      opts[name] = value;
    } else {
      positionals.push(a);
    }
  }
  return { positionals, opts };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function keyClient(opts) {
  const found = resolveKey(opts.key);
  if (!found) throw new DraweverError('API_KEY_REQUIRED', NO_KEY_MESSAGE, { status: 401 });
  return createClient({ key: found.key, client: 'cli' });
}

function timeoutOf(opts) {
  if (opts.timeout === undefined) return 15 * 60_000;
  const s = Number(opts.timeout);
  if (!Number.isFinite(s) || s <= 0) throw new UsageError('--timeout is a number of seconds.');
  return s * 1000;
}

// ------------------------------------------------------------------ help

function mainHelp() {
  const line = (cmd, args) => {
    const spec = COMMANDS[cmd];
    const tool = toolById(spec.tool);
    const cost = spec.fixed?.style ? `${tool.credits.pro || tool.credits.base} credits` : creditsText(tool);
    return `  ${(cmd + ' ' + args).padEnd(30)}${spec.summary} (${cost})`;
  };
  return `drawever ${VERSION}: Drawever's AI tools from the terminal, for you and for AI agents.

Usage: drawever <command> [inputs] [options]

Pictures
${line('anime', '<photo>')}
${line('edit', '<picture> "<change>"')}
${line('restore', '<photo>')}
${line('colorize', '<photo>')}
${line('image', '"<description>"')}
${line('upscale', '<picture>')}
${line('remove-bg', '<picture>')}
${line('hair', '<photo> --color <color>')}
${line('enhance', '<drawing>')}

Video and sound
${line('video', '["<description>"]')}
${line('speak', '"<text>"')}
${line('captions', '<video>')}

Account and more
  login                         Save your API key on this computer
  logout                        Forget the saved key
  credits                       Your credits
  tools [<command>]             Every tool with its options, choices and credits
  job <id>                      Get the result of a job that was still running
  run <tool-id> [--field value] Any API tool by its id (see: drawever tools)
  mcp                           Run as an MCP server (Claude Desktop, Claude Code, Cursor, VS Code, Codex)
  skill [install]               The skill file that teaches AI agents these commands

Options
  -o, --out <file|folder>       Where to save the result (default: this folder)
  --pro                         Drawever Pro: better results for more credits
  --json                        Print JSON (for scripts and agents), errors included
  --no-wait                     Start the job, print its id, and return; then: drawever job <id>
  --timeout <seconds>           How long to wait for a job (default 900)
  -f, --force                   Replace a file that is already there
  --key <key>                   Use this key (default: DRAWEVER_API_KEY, then the saved key)
  -q, --quiet                   No progress messages
  -h, --help                    Help for one command: drawever anime --help

Inputs can be a file on this computer, an https link, or a data URL.
API keys: ${KEYS_PAGE}
Docs: ${DOCS_PAGE}`;
}

function describeInput(input, spec, isPositional) {
  const short = Object.entries(spec?.flags || {}).find(([, field]) => field === input.name)?.[0];
  const flag = short || input.name;
  const head = isPositional
    ? `<${input.name}>`
    : input.type === 'boolean' ? `--${flag}` : `--${flag} <${input.type === 'string' ? 'value' : input.type}>`;
  const parts = [inputText(input)];
  if (input.values) {
    parts.push(input.values.length > 12 ? `${input.values.length} choices: drawever tools ${input.name === 'voice_id' ? 'speak' : spec?.tool}` : `One of: ${input.values.join(', ')}.`);
  }
  if (input.default !== undefined && input.type !== 'boolean') parts.push(`Default: ${input.default}.`);
  if (input.required && !input.optionalWhen) parts.push('Required.');
  return `  ${head.padEnd(26)}${parts.join(' ')}`;
}

function toolHelp(name, spec, tool) {
  const argNames = spec.args.map((a) => a.replace('?', ''));
  const shownArgs = spec.args.map((a) => (a.endsWith('?') ? `["<${a.slice(0, -1)}>"]` : `<${a}>`)).join(' ');
  const inputs = tool.inputs.filter((i) => !(spec.fixed && i.name in spec.fixed));
  const lines = [
    `drawever ${name} ${shownArgs} [options]`,
    '',
    spec.summary + '.',
    `Cost: ${spec.fixed?.style ? `${tool.credits.pro || tool.credits.base} credits` : creditsText(tool)}. Result: ${tool.output === 'audio' ? 'an MP3 file' : tool.output === 'image' ? 'an image file' : 'a video file'}.`,
    '',
    'Inputs',
    ...argNames.map((a) => tool.inputs.find((i) => i.name === a)).filter(Boolean).map((i) => describeInput(i, spec, true)),
    ...inputs.filter((i) => !argNames.includes(i.name)).map((i) => describeInput(i, spec, false)),
  ];
  if (EXAMPLES[name]) lines.push('', 'Examples', ...EXAMPLES[name].map((e) => `  ${e}`));
  lines.push('', 'Also: -o/--out, --json, --no-wait, --timeout, --force, --key, --quiet (drawever --help).');
  return lines.join('\n');
}

// ------------------------------------------------------------------ tool jobs

async function toolCommand(name, spec, argv) {
  const tool = toolById(spec.tool);
  if (!tool) throw new UsageError(`This version of drawever doesn't know the tool ${spec.tool}. Update: npx drawever@latest`);
  const isBoolean = (n) => GLOBAL_BOOLEANS.has(n) || tool.inputs.some((i) => i.type === 'boolean' && squash(i.name) === squash(n));
  const { positionals, opts } = parse(argv, isBoolean);
  setModes(opts);
  if (opts.help) { print(toolHelp(name, spec, tool)); return 0; }

  const fields = {};
  const args = spec.args.map((a) => a.replace('?', ''));
  const last = args[args.length - 1];
  const textLast = last === 'prompt' || last === 'text';
  if (positionals.length > args.length && !textLast) {
    throw new UsageError(`Too many inputs. Usage: drawever ${name} ${args.map((a) => `<${a}>`).join(' ')} [options]`);
  }
  args.forEach((arg, i) => {
    if (positionals[i] === undefined) return;
    // A description or text can come unquoted: drawever image a red fox in snow
    fields[arg] = arg === last && textLast ? positionals.slice(i).join(' ') : positionals[i];
  });
  for (const [flag, value] of Object.entries(opts)) {
    if (GLOBAL_BOOLEANS.has(flag) || GLOBAL_VALUES.has(flag)) continue;
    const field = fieldFor(tool, flag, spec.flags);
    if (!field) throw new UsageError(`Unknown option --${flag} for ${name}. See: drawever ${name} --help`);
    fields[field] = value;
  }
  for (const field of ['text', 'prompt']) {
    if (fields[field] === '-') fields[field] = (await readStdin()).trim();
  }
  Object.assign(fields, spec.fixed || {});
  return runAndSave(tool, fields, opts);
}

async function runAndSave(tool, fields, opts) {
  const client = keyClient(opts);
  const wait = opts.wait !== false;
  const credits = creditsFor(tool, fields);
  const { job, pending } = await runTool(client, tool, fields, {
    firstWait: wait ? 90 : 0,
    keepWaiting: wait,
    timeoutMs: timeoutOf(opts),
    onStart: () => note(`${tool.name}: running (${credits} credit${credits === 1 ? '' : 's'})...`),
    onProgress: (ms) => note(`  still working, ${Math.round(ms / 1000)} s`),
  });
  if (pending) {
    if (jsonMode) print(JSON.stringify({ queueId: pending.queueId, status: 'processing' }));
    else {
      print(pending.queueId);
      note(`Started. Get the result with: drawever job ${pending.queueId}`);
    }
    return 0;
  }
  const input = fields.image || fields.video;
  return saveAndReport(job, client, opts, resultName(tool.id, typeof input === 'string' ? input : null, job.queueId));
}

async function saveAndReport(job, client, opts, baseName) {
  const saved = await saveResult(job, { out: opts.out, baseName, overwrite: !!opts.force, apiBase: client.baseUrl });
  const link = typeof job.output === 'string' && /^https:/i.test(job.output) ? job.output : undefined;
  if (jsonMode) {
    print(JSON.stringify({
      file: saved.path,
      queueId: job.queueId,
      resultType: job.resultType,
      credits: job.credits,
      remainingCredits: job.remainingCredits,
      ...(job.prompt && { prompt: job.prompt }),
      ...(link && { link, expiresAt: job.expiresAt }),
    }, null, 2));
  } else {
    print(saved.path);
    const used = Number(job.credits);
    if (Number.isFinite(used)) note(`${used} credit${used === 1 ? '' : 's'} used, ${job.remainingCredits ?? '?'} left.`);
  }
  return 0;
}

// ------------------------------------------------------------------ other commands

async function loginCommand(argv) {
  const { opts } = parse(argv, (n) => GLOBAL_BOOLEANS.has(n));
  setModes(opts);
  let key = opts.key;
  if (!key) {
    if (process.stdin.isTTY) {
      process.stderr.write(`Make a key at ${KEYS_PAGE}\n`);
      key = await askHidden('Paste your API key (it stays hidden): ');
    } else {
      key = (await readStdin()).trim();
    }
  }
  key = String(key || '').replace(/\x1b\[[0-9;]*[~A-Za-z]/g, '').trim();
  if (!KEY_SHAPE.test(key)) throw new UsageError(`That doesn't look like a Drawever API key (they start with dw_). Keys: ${KEYS_PAGE}`);
  const client = createClient({ key, client: 'cli' });
  let credits = null;
  try {
    credits = (await client.me()).credits;
  } catch (err) {
    if (err instanceof DraweverError && err.status && err.status < 500) throw err;
    note(`Could not check the key right now (${err.message}); saving it anyway.`);
  }
  const file = saveKey(key);
  if (jsonMode) print(JSON.stringify({ saved: file, credits }));
  else print(`Saved in ${file}${credits === null ? '' : `. You have ${credits} credits.`}`);
  return 0;
}

function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const done = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stderr.write('\n');
      resolve(value);
    };
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n' || c === '\u0004') return done();
        if (c === '\u0003') { stdin.setRawMode(false); process.stderr.write('\n'); process.exit(130); }
        if (c === '\u007f' || c === '\b') { value = value.slice(0, -1); continue; }
        value += c;
      }
    };
    stdin.on('data', onData);
  });
}

async function creditsCommand(argv) {
  const { opts } = parse(argv, (n) => GLOBAL_BOOLEANS.has(n));
  setModes(opts);
  const { credits } = await keyClient(opts).me();
  if (jsonMode) print(JSON.stringify({ credits }));
  else print(`${credits} credits`);
  return 0;
}

async function toolsCommand(argv) {
  const { positionals, opts } = parse(argv, (n) => GLOBAL_BOOLEANS.has(n));
  setModes(opts);
  let tools = TOOLS;
  if (opts.live) tools = (await createClient({ client: 'cli' }).tools()).tools;
  const wanted = positionals[0];
  if (!wanted) {
    if (jsonMode) { print(JSON.stringify({ tools }, null, 2)); return 0; }
    const byTool = Object.fromEntries(Object.entries(COMMANDS).filter(([, s]) => !s.fixed).map(([n, s]) => [s.tool, n]));
    print('Command      Tool id              Credits                       What it does');
    for (const t of tools) {
      print(`${(byTool[t.id] || 'run ' + t.id).padEnd(13)}${t.id.padEnd(21)}${creditsText(t).padEnd(30)}${t.description}`);
    }
    print('\nDetails: drawever tools <command>   Run any tool by id: drawever run <tool-id> --field value');
    return 0;
  }
  const name = ALIASES[wanted] || wanted;
  const spec = COMMANDS[name];
  const tool = tools.find((t) => t.id === (spec ? spec.tool : wanted));
  if (!tool) throw new UsageError(`No tool "${wanted}". See: drawever tools`);
  if (jsonMode) { print(JSON.stringify(tool, null, 2)); return 0; }
  print(`${tool.name} (${tool.id}): ${tool.description}`);
  print(`Credits: ${creditsText(tool)}${tool.credits.note ? `; ${tool.credits.note}` : ''}${tool.paidOnly ? ' Needs purchased credits.' : ''}`);
  for (const input of tool.inputs) {
    print(`\n${input.name} (${input.type}${input.required ? input.optionalWhen ? ', required unless ' + Object.entries(input.optionalWhen).map(([f, v]) => `${f} is ${v.join(' or ')}`).join(', ') : ', required' : ''})`);
    print(`  ${inputText(input)}`);
    if (input.default !== undefined) print(`  Default: ${input.default}`);
    if (input.values) print(`  Choices: ${input.values.join(', ')}`);
  }
  return 0;
}

async function runCommand(argv) {
  const [id, ...rest] = argv;
  if (!id || id.startsWith('-')) throw new UsageError('Usage: drawever run <tool-id> --field value ...  (tool ids: drawever tools)');
  const tool = toolById(id);
  if (!tool) throw new UsageError(`No tool "${id}" in this version. See: drawever tools --live, or update: npx drawever@latest`);
  const isBoolean = (n) => GLOBAL_BOOLEANS.has(n) || tool.inputs.some((i) => i.type === 'boolean' && squash(i.name) === squash(n));
  const { positionals, opts } = parse(rest, isBoolean);
  setModes(opts);
  if (opts.help) { print(`drawever run ${tool.id} --field value ...\n`); return toolsCommand([tool.id]); }
  if (positionals.length) throw new UsageError(`drawever run takes every input as --field value (got "${positionals[0]}").`);
  const fields = {};
  for (const [flag, value] of Object.entries(opts)) {
    if (GLOBAL_BOOLEANS.has(flag) || GLOBAL_VALUES.has(flag)) continue;
    const field = fieldFor(tool, flag);
    if (!field) throw new UsageError(`${tool.id} has no field --${flag}. See: drawever tools ${tool.id}`);
    fields[field] = value;
  }
  return runAndSave(tool, fields, opts);
}

async function jobCommand(argv) {
  const { positionals, opts } = parse(argv, (n) => GLOBAL_BOOLEANS.has(n));
  setModes(opts);
  const id = positionals[0];
  if (!id || !/^[a-f0-9]{24}$/i.test(id)) throw new UsageError('Usage: drawever job <job id>  (the 24-character id a --no-wait job printed)');
  const client = keyClient(opts);
  let job = await client.job(id);
  if (job.status !== 'done') {
    if (opts.wait === false) {
      if (jsonMode) print(JSON.stringify({ queueId: id, status: job.status }));
      else print(`${id} is still running.`);
      return 0;
    }
    note('Still running, waiting...');
    job = await client.waitForJob(id, { timeoutMs: timeoutOf(opts), onProgress: (ms) => note(`  still working, ${Math.round(ms / 1000)} s`) });
  }
  return saveAndReport({ ...job, queueId: job.queueId || id }, client, opts, `drawever-${id.slice(-6)}`);
}

async function skillCommand(argv) {
  const { positionals, opts } = parse(argv, (n) => GLOBAL_BOOLEANS.has(n));
  setModes(opts);
  const { installSkill, SKILL_FILE } = await import('./skill.js');
  if (positionals[0] === 'install') {
    const path = await installSkill({ project: !!opts.project, dir: opts.dir, force: !!opts.force });
    print(path);
    note('Installed. Claude Code picks it up in new sessions.');
    return 0;
  }
  if (positionals[0] && positionals[0] !== 'show') throw new UsageError('Usage: drawever skill [install] [--project | --dir <skills folder>] [--force]');
  print(await readFile(SKILL_FILE, 'utf8'));
  return 0;
}

function setModes(opts) {
  quiet = !!opts.quiet;
  jsonMode = !!opts.json;
}

// ------------------------------------------------------------------ main

export async function main(argv) {
  try {
    const [first, ...rest] = argv;
    if (!first || first === 'help' || first === '--help' || first === '-h') {
      if (rest[0] && (COMMANDS[ALIASES[rest[0]] || rest[0]])) return main([rest[0], '--help']);
      print(mainHelp());
      return 0;
    }
    if (first === '--version' || first === '-v' || first === 'version') { print(VERSION); return 0; }
    switch (first) {
      case 'login': return await loginCommand(rest);
      case 'logout': {
        const removed = removeKey();
        print(removed ? `Removed the key from ${configFile()}` : 'No saved key.');
        if (process.env.DRAWEVER_API_KEY) note('DRAWEVER_API_KEY is still set in this shell.');
        return 0;
      }
      case 'credits': case 'me': case 'balance': return await creditsCommand(rest);
      case 'tools': return await toolsCommand(rest);
      case 'run': return await runCommand(rest);
      case 'job': return await jobCommand(rest);
      case 'skill': return await skillCommand(rest);
      case 'mcp': {
        const { startMcpServer } = await import('./mcp.js');
        await startMcpServer();
        return null; // runs until the client closes it
      }
      default: {
        const name = ALIASES[first] || first;
        const spec = COMMANDS[name];
        if (!spec) throw new UsageError(`Unknown command "${first}". See: drawever --help`);
        return await toolCommand(name, spec, rest);
      }
    }
  } catch (err) {
    return fail(err);
  }
}
