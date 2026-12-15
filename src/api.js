// The Drawever API v1 (https://www.drawever.com/docs?section=api): GET /api/v1/tools, GET /api/v1/me,
// POST /api/v1/tools/{tool} (answers when done, or 202 after `wait` seconds) and GET /api/v1/jobs/{id}.
import { apiUrl, NO_KEY_MESSAGE, VERSION } from './config.js';

export class DraweverError extends Error {
  constructor(code, message, { status = 0, body = null, queueId = null, retryAfter = 0 } = {}) {
    super(message);
    this.name = 'DraweverError';
    this.code = code;
    this.status = status;
    this.body = body;
    this.queueId = queueId;
    this.retryAfter = retryAfter;
  }
}

// Gateway and network trouble: worth another try when reading, never when starting a job
const PASSING = new Set([502, 503, 520, 521, 522, 523, 524]);
export function isPassing(err) {
  if (!(err instanceof DraweverError)) return false;
  if (err.body && err.body.status === 'failed') return false;
  return err.code === 'NETWORK' || err.code === 'TIMEOUT_NETWORK' || err.code === 'BAD_RESPONSE' || PASSING.has(err.status);
}

/** A signal that ends at `ms`, or when `outer` ends */
export function deadline(outer, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DraweverError('TIMEOUT_NETWORK', 'Drawever took too long to answer.')), ms);
  const stop = () => controller.abort(outer.reason);
  if (outer) {
    if (outer.aborted) stop();
    else outer.addEventListener('abort', stop, { once: true });
  }
  return {
    signal: controller.signal,
    clear: () => { clearTimeout(timer); if (outer) outer.removeEventListener('abort', stop); },
  };
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createClient({ key = null, client = 'cli', baseUrl = apiUrl(), fetchImpl = globalThis.fetch } = {}) {
  const userAgent = `drawever-${client}/${VERSION} (node ${process.versions.node}; ${process.platform})`;

  async function request(method, path, { body, headers = {}, timeoutMs = 60_000, auth = true, signal } = {}) {
    if (auth && !key) throw new DraweverError('API_KEY_REQUIRED', NO_KEY_MESSAGE, { status: 401 });
    const time = deadline(signal, timeoutMs);
    let res;
    let text;
    try {
      res = await fetchImpl(baseUrl + path, {
        method,
        body,
        redirect: 'error',
        signal: time.signal,
        headers: {
          'user-agent': userAgent,
          accept: 'application/json',
          ...(auth && { authorization: `Bearer ${key}` }),
          ...headers,
        },
      });
      text = await res.text();
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      if (err instanceof DraweverError) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') throw new DraweverError('TIMEOUT_NETWORK', 'Drawever took too long to answer.');
      throw new DraweverError('NETWORK', `Could not reach Drawever (${err?.cause?.code || err?.message || 'network error'}).`);
    } finally {
      time.clear();
    }

    let data = null;
    try { data = text ? JSON.parse(text) : {}; } catch { data = null; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new DraweverError('BAD_RESPONSE', `Drawever answered ${res.status} with something unexpected. Try again in a moment.`, { status: res.status });
    }
    if (res.status === 429) {
      const retryAfter = Math.min(120, Number(res.headers.get('retry-after')) || 10);
      throw new DraweverError(data.code || 'RATE_LIMITED', data.message || 'Too many requests. Slow down a little.', { status: 429, body: data, retryAfter });
    }
    if (res.status >= 400) {
      throw new DraweverError(data.code || `HTTP_${res.status}`, data.message || `Drawever answered ${res.status}.`, { status: res.status, body: data });
    }
    return { status: res.status, data };
  }

  /** GET /api/v1/tools (no key needed) */
  const tools = (opts) => request('GET', '/api/v1/tools', { auth: false, ...opts }).then((r) => r.data);

  /** GET /api/v1/me: { credits } */
  const me = (opts) => request('GET', '/api/v1/me', opts).then((r) => r.data);

  /** GET /api/v1/jobs/{id}: { status: 'processing' } or the finished job */
  const job = (queueId, opts) =>
    request('GET', `/api/v1/jobs/${encodeURIComponent(queueId)}`, { timeoutMs: 30_000, ...opts }).then((r) => r.data);

  /**
   * POST /api/v1/tools/{tool}. `fields` are the tool's inputs (strings, booleans, links, data URLs);
   * `files` are local files ({ bytes, mime, name } by field), sent as multipart with a `json` part.
   */
  async function start(toolId, fields, files = {}, { waitSeconds = 90, signal } = {}) {
    const names = Object.keys(files);
    let body;
    let headers = {};
    if (names.length) {
      body = new FormData();
      body.append('json', JSON.stringify(fields));
      for (const name of names) {
        const file = files[name];
        body.append(name, new Blob([file.bytes], { type: file.mime }), file.name);
      }
    } else {
      body = JSON.stringify(fields);
      headers = { 'content-type': 'application/json' };
    }
    // The server holds the request up to `waitSeconds`; uploads take their own time on top
    const { data } = await request('POST', `/api/v1/tools/${encodeURIComponent(toolId)}?wait=${waitSeconds}`, {
      body, headers, signal, timeoutMs: (waitSeconds + 120) * 1000,
    });
    return data;
  }

  /** Reads a job until it ends. Gateway hiccups and rate limits are waited out. */
  async function waitForJob(queueId, { timeoutMs = 15 * 60_000, intervalMs = Number(process.env.DRAWEVER_POLL_MS) || 5_000, onProgress, signal } = {}) {
    const started = Date.now();
    let misses = 0;
    for (;;) {
      await sleep(intervalMs, signal);
      let data;
      try {
        data = await job(queueId, { signal });
        misses = 0;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err instanceof DraweverError && err.status === 429) {
          await sleep(err.retryAfter * 1000, signal);
          continue;
        }
        if (isPassing(err) && ++misses <= 6) continue;
        if (err instanceof DraweverError) err.queueId = queueId;
        throw err;
      }
      if (data.status === 'done') return data;
      const elapsed = Date.now() - started;
      if (onProgress) onProgress(elapsed);
      if (elapsed > timeoutMs) {
        throw new DraweverError('STILL_RUNNING', `The job is still running. Get it later with: drawever job ${queueId}`, { queueId });
      }
    }
  }

  return { request, tools, me, job, start, waitForJob, baseUrl };
}
