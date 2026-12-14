// One tool job, shared by the CLI and the MCP server: check the inputs, read local files,
// start the job, and wait for it (or not).
import { DraweverError } from './api.js';
import { checkFields } from './catalog.js';
import { resolveInput } from './files.js';

/**
 * Returns { job } when the job finished, or { pending: { queueId } } when it was left running
 * (wait: false, or still running when `firstWait` ran out and `keepWaiting` is false).
 */
export async function runTool(client, tool, given, {
  firstWait = 90,
  keepWaiting = true,
  timeoutMs = 15 * 60_000,
  onStart,
  onProgress,
  signal,
} = {}) {
  const fields = {};
  for (const [name, value] of Object.entries(given)) {
    if (value === undefined || value === null || value === '') continue;
    fields[name] = value;
  }
  const problem = checkFields(tool, fields);
  if (problem) throw new DraweverError('INVALID_INPUT', problem);

  const files = {};
  for (const input of tool.inputs) {
    if ((input.type !== 'image' && input.type !== 'video') || fields[input.name] === undefined) continue;
    const got = await resolveInput(input.name, fields[input.name], input.type);
    if (got.file) {
      files[input.name] = got.file;
      delete fields[input.name];
    } else {
      fields[input.name] = got.link;
    }
  }

  onStart?.();
  const first = await client.start(tool.id, fields, files, { waitSeconds: firstWait, signal });
  if (first.status === 'done') return { job: first };
  if (!first.queueId) throw new DraweverError('BAD_RESPONSE', 'The answer has no job id.');
  if (!keepWaiting) return { pending: first };
  const job = await client.waitForJob(first.queueId, { timeoutMs, onProgress, signal });
  return { job };
}
