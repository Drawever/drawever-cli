// `drawever mcp`: an MCP server over stdio (https://modelcontextprotocol.io), for Claude Desktop,
// Claude Code, Cursor, VS Code, Codex and other MCP clients. Each Drawever tool is an MCP tool;
// results are saved as files and the reply gives the path (small pictures also come back inline).
// stdout carries only JSON-RPC messages; anything else goes to stderr.
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createClient, DraweverError } from './api.js';
import { TOOLS, toolById, creditsText, inputText } from './catalog.js';
import { resolveKey, NO_KEY_MESSAGE, KEYS_PAGE, BUY_PAGE, VERSION } from './config.js';
import { saveResult, resultName } from './files.js';
import { runTool } from './run.js';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INLINE_MAX = 750 * 1024;
const FIRST_WAIT = 50; // seconds: under the 60 s many clients allow a call

const mcpName = (id) => id.replace(/-/g, '_');
export const outputDir = () => process.env.DRAWEVER_OUTPUT_DIR || join(homedir(), 'Downloads', 'Drawever');

const HINTS = {
  API_KEY_REQUIRED: '',
  INVALID_API_KEY: `Make a new key at ${KEYS_PAGE}`,
  PAID_ACCOUNT_REQUIRED: `API keys work for accounts that have bought credits: ${BUY_PAGE}`,
  INSUFFICIENT_CREDITS: `The user can buy credits at ${BUY_PAGE}`,
};

function inputSchema(tool) {
  const properties = {};
  const required = [];
  for (const input of tool.inputs) {
    const p = { type: input.type === 'boolean' ? 'boolean' : 'string', description: inputText(input) };
    if (input.values) {
      if (input.values.length <= 30) p.enum = input.values;
      else p.description += ` One of ${input.values.length} voices: call list_voices to find one.`;
    }
    if (input.default !== undefined) p.default = input.default;
    if (input.maxLength) p.maxLength = input.maxLength;
    properties[input.name] = p;
    if (input.required && !input.optionalWhen) required.push(input.name);
  }
  properties.output_path = {
    type: 'string',
    description: `Where to save the result: a file path or a folder. Default: the folder ${outputDir()}. An existing file is never replaced.`,
  };
  properties.wait = {
    type: 'boolean',
    default: true,
    description: 'Wait for the result (default). false: start the job and return its id at once, then call get_job.',
  };
  return { type: 'object', properties, ...(required.length && { required }), additionalProperties: false };
}

function toolList() {
  const tools = TOOLS.map((tool) => ({
    name: mcpName(tool.id),
    title: tool.name,
    description: `${tool.description} Costs ${creditsText(tool)} from the user's Drawever credits${tool.credits.note ? ` (${tool.credits.note.replace(/\.$/, '')})` : ''}.` +
      `${tool.output === 'video' ? ' Takes 1 to 3 minutes.' : ''} Saves the result as a file and returns its path.`,
    inputSchema: inputSchema(tool),
    annotations: { title: tool.name, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }));
  tools.push(
    {
      name: 'get_job',
      title: 'Get a job',
      description: 'Gets the result of a Drawever job that was still running (a tool answered with a job id), saves it as a file and returns its path. Results are kept 30 minutes after the job ends.',
      inputSchema: {
        type: 'object',
        properties: {
          queue_id: { type: 'string', description: 'The job id a tool returned.' },
          output_path: { type: 'string', description: `Where to save the result: a file path or a folder. Default: ${outputDir()}.` },
        },
        required: ['queue_id'],
        additionalProperties: false,
      },
      annotations: { title: 'Get a job', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    {
      name: 'get_credits',
      title: 'Credits left',
      description: "The credits left on the user's Drawever account.",
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { title: 'Credits left', readOnlyHint: true, openWorldHint: true },
    },
    {
      name: 'list_voices',
      title: 'Voices for text to speech',
      description: 'Lists the text_to_speech voice ids, by language and/or a word in the name (male, female, girl, narrator...).',
      inputSchema: {
        type: 'object',
        properties: {
          language: { type: 'string', description: 'A language, such as English, Spanish, Arabic, Japanese.' },
          search: { type: 'string', description: 'A word in the voice id, such as female, narrator, calm.' },
        },
        additionalProperties: false,
      },
      annotations: { title: 'Voices', readOnlyHint: true, openWorldHint: false },
    },
  );
  return tools;
}

const text = (t, structured, isError = false) => ({
  content: [{ type: 'text', text: t }],
  ...(structured && { structuredContent: structured }),
  ...(isError && { isError: true }),
});

function errorResult(err) {
  const code = err instanceof DraweverError ? err.code : 'ERROR';
  const hint = HINTS[code];
  return text(`${err?.message || String(err)}${code !== 'ERROR' ? ` (${code})` : ''}${hint ? `\n${hint}` : ''}`, undefined, true);
}

function listVoices({ language, search } = {}) {
  const tts = toolById('text-to-speech');
  const voices = tts.inputs.find((i) => i.name === 'voice_id').values;
  const languages = tts.inputs.find((i) => i.name === 'language').values;
  const lang = String(language || '').trim().toLowerCase();
  const word = String(search || '').trim().toLowerCase();
  const found = voices.filter((v) => (!lang || v.toLowerCase().startsWith(lang)) && (!word || v.toLowerCase().includes(word)));
  return text(
    found.length
      ? `${found.length} voice${found.length === 1 ? '' : 's'}:\n${found.join('\n')}\n\nSet language too (one of: ${languages.join(', ')}).`
      : `No voice matches. Languages: ${languages.join(', ')}.`,
  );
}

/** Coerces "true"/"false" strings some clients send for booleans */
function cleanArgs(tool, args) {
  const out = { ...args };
  for (const input of tool.inputs) {
    if (input.type === 'boolean' && typeof out[input.name] === 'string') {
      if (/^(true|false)$/i.test(out[input.name])) out[input.name] = out[input.name].toLowerCase() === 'true';
    }
  }
  return out;
}

export async function startMcpServer({ input = process.stdin, output = process.stdout } = {}) {
  let protocol = PROTOCOLS[0];
  const running = new Map(); // request id -> AbortController
  const send = (message) => output.write(JSON.stringify(message) + '\n');
  const notify = (method, params) => send({ jsonrpc: '2.0', method, params });
  const structured = (s) => (PROTOCOLS.indexOf(protocol) <= PROTOCOLS.indexOf('2025-06-18') ? s : undefined);

  async function finished(job, tool, given, outputPath, client, signal) {
    const input = given.image || given.video;
    const saved = await saveResult(job, {
      out: outputPath,
      dir: outputDir(),
      baseName: tool ? resultName(tool.id, typeof input === 'string' ? input : null, job.queueId) : `drawever-${String(job.queueId).slice(-6)}`,
      apiBase: client.baseUrl,
      signal,
    });
    const link = typeof job.output === 'string' && /^https:/i.test(job.output) ? job.output : null;
    const lines = [`Saved: ${saved.path}`];
    if (link) lines.push(`Link: ${link}${job.expiresAt ? ` (works until ${job.expiresAt})` : ''}`);
    if (job.prompt) lines.push(`Prompt used: ${job.prompt}`);
    if (job.credits !== undefined) lines.push(`Credits: ${job.credits} used, ${job.remainingCredits ?? '?'} left.`);
    const result = text(lines.join('\n'), structured({
      file: saved.path,
      queueId: job.queueId,
      resultType: job.resultType,
      credits: job.credits,
      remainingCredits: job.remainingCredits,
      ...(link && { link, expiresAt: job.expiresAt }),
    }));
    if (job.resultType === 'image' && saved.bytes.length <= INLINE_MAX && /^image\/(png|jpeg|webp|gif)$/.test(saved.mime)) {
      result.content.push({ type: 'image', data: saved.bytes.toString('base64'), mimeType: saved.mime });
    }
    return result;
  }

  async function callTool(name, args, { progressToken, signal }) {
    if (name === 'list_voices') return listVoices(args);
    const found = resolveKey();
    if (!found) return text(NO_KEY_MESSAGE, undefined, true);
    const client = createClient({ key: found.key, client: 'mcp' });

    if (name === 'get_credits') {
      const { credits } = await client.me({ signal });
      return text(`${credits} credits left. More: ${BUY_PAGE}`, structured({ credits }));
    }

    if (name === 'get_job') {
      const id = String(args.queue_id || '').trim();
      if (!/^[a-f0-9]{24}$/i.test(id)) return text('queue_id must be the 24-character job id a tool returned.', undefined, true);
      let job = await client.job(id, { signal });
      if (job.status !== 'done') {
        // Keep reading for up to about 45 s, then say it is still running
        try {
          job = await client.waitForJob(id, { timeoutMs: 40_000, signal });
        } catch (err) {
          if (err instanceof DraweverError && err.code === 'STILL_RUNNING') {
            return text(`Job ${id} is still running. Call get_job again in about a minute.`, structured({ queueId: id, status: 'processing' }));
          }
          throw err;
        }
      }
      return finished({ ...job, queueId: job.queueId || id }, null, {}, args.output_path, client, signal);
    }

    const tool = TOOLS.find((t) => mcpName(t.id) === name);
    if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { rpcCode: -32602 });
    const { output_path: outputPath, wait = true, ...given } = cleanArgs(tool, args || {});
    let lastProgress = 0;
    const result = await runTool(client, tool, given, {
      firstWait: wait === false ? 0 : FIRST_WAIT,
      keepWaiting: wait !== false && progressToken !== undefined,
      timeoutMs: 10 * 60_000,
      signal,
      onProgress: (ms) => {
        if (progressToken === undefined) return;
        const seconds = Math.round(ms / 1000);
        // progress must grow with every note
        lastProgress = Math.max(lastProgress + 1, seconds);
        notify('notifications/progress', { progressToken, progress: lastProgress, message: `${tool.name}: still working (${seconds} s)` });
      },
    });
    if (result.pending) {
      const id = result.pending.queueId;
      return text(
        `${tool.name} is ${wait === false ? 'started' : 'still running'} (job ${id}). Call get_job with queue_id "${id}" in about a minute to get the result.`,
        structured({ queueId: id, status: 'processing' }),
      );
    }
    return finished(result.job, tool, given, outputPath, client, signal);
  }

  async function handle(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
    }
    const { id, method, params = {} } = message;
    const isRequest = id !== undefined && id !== null;
    if (!method) return null; // a response to us: we send no requests

    if (!isRequest) {
      if (method === 'notifications/cancelled') running.get(params.requestId)?.abort(new DraweverError('CANCELLED', 'Cancelled.'));
      return null;
    }
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const error = (code, msg) => ({ jsonrpc: '2.0', id, error: { code, message: msg } });

    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        protocol = PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0];
        return reply({
          protocolVersion: protocol,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'drawever', title: 'Drawever', version: VERSION, websiteUrl: 'https://www.drawever.com' },
          instructions:
            "Drawever makes and edits pictures, 5-second videos and voice-overs. Every tool call spends credits from the user's Drawever account " +
            '(most picture tools 1 credit, 3 with pro; background removal 2; video 7, or 15 with pro), so make one call per result the user wants ' +
            'and do not repeat a refused call unchanged. Pictures can be a file path on this computer, a public https link or a data URL. ' +
            `Results are saved as files (default folder ${outputDir()}; set output_path to choose) and the reply gives the path; ` +
            'small pictures also come back inline. Video takes 1 to 3 minutes: when a call returns a job id, call get_job with it.',
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: toolList() });
      case 'resources/list': return reply({ resources: [] });
      case 'resources/templates/list': return reply({ resourceTemplates: [] });
      case 'prompts/list': return reply({ prompts: [] });
      case 'tools/call': {
        const controller = new AbortController();
        running.set(id, controller);
        try {
          return reply(await callTool(String(params.name || ''), params.arguments || {}, {
            progressToken: params._meta?.progressToken,
            signal: controller.signal,
          }));
        } catch (err) {
          if (controller.signal.aborted) return null; // the client cancelled: no answer
          if (err?.rpcCode) return error(err.rpcCode, err.message);
          return reply(errorResult(err));
        } finally {
          running.delete(id);
        }
      }
      default: return error(-32601, `Method not found: ${method}`);
    }
  }

  async function onLine(line) {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    if (Array.isArray(message)) {
      const answers = (await Promise.all(message.map(handle))).filter(Boolean);
      if (answers.length) send(answers);
      return;
    }
    const answer = await handle(message);
    if (answer) send(answer);
  }

  const found = resolveKey();
  process.stderr.write(`drawever MCP server ${VERSION}: ${found ? `using the key from ${found.from}` : 'no API key yet (set DRAWEVER_API_KEY or run drawever login)'}; results go to ${outputDir()}\n`);

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => { onLine(line).catch((err) => process.stderr.write(`drawever MCP: ${err?.stack || err}\n`)); });
  await new Promise((resolve) => rl.on('close', resolve));
}
