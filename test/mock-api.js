// A stand-in for the Drawever API v1, for tests: same paths, answers and error shapes.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../src/catalog.json', import.meta.url), 'utf8'));
export const GOOD_KEY = `dw_${'a'.repeat(40)}`;
export const BROKE_KEY = `dw_${'b'.repeat(40)}`;
// A 1x1 PNG
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// The start of an MP4
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(32)]);

export async function startMock() {
  const jobs = new Map();
  const calls = [];
  let count = 0;
  let base = '';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers };
    calls.push(call);
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const key = String(req.headers.authorization || '').replace(/^Bearer /, '');

    if (req.method === 'GET' && url.pathname === '/api/v1/tools') return send(200, catalog);
    if (req.method === 'GET' && url.pathname.startsWith('/files/')) { res.writeHead(200, { 'content-type': 'video/mp4' }); return res.end(MP4); }
    if (!key) return send(401, { code: 'API_KEY_REQUIRED', message: 'Send your API key in the Authorization header: Bearer <key>.' });
    if (key !== GOOD_KEY && key !== BROKE_KEY) return send(401, { code: 'INVALID_API_KEY', message: 'Invalid or disabled API key.' });
    if (req.method === 'GET' && url.pathname === '/api/v1/me') return send(200, { credits: key === BROKE_KEY ? 0 : 50 });

    const run = url.pathname.match(/^\/api\/v1\/tools\/([a-z-]+)$/);
    if (req.method === 'POST' && run) {
      const type = String(req.headers['content-type'] || '');
      const files = {};
      let fields;
      if (type.startsWith('multipart/form-data')) {
        const form = await new Request('http://mock', { method: 'POST', headers: { 'content-type': type }, body }).formData();
        fields = JSON.parse(form.get('json'));
        for (const [name, value] of form.entries()) if (name !== 'json') files[name] = { type: value.type, size: value.size, name: value.name };
      } else {
        fields = JSON.parse(body.toString('utf8') || '{}');
      }
      call.fields = fields;
      call.files = files;
      call.contentType = type;
      if (key === BROKE_KEY) return send(402, { code: 'INSUFFICIENT_CREDITS', message: 'Not enough credits: this needs 1 and you have 0.' });
      const id = (++count).toString(16).padStart(24, '0');
      const tool = run[1];
      const isVideo = tool === 'image-to-video' || tool === 'video-captions';
      const done = {
        queueId: id,
        output: isVideo ? `${base}/files/${id}.mp4` : `data:image/png;base64,${PNG.toString('base64')}`,
        resultType: isVideo ? 'video' : 'image',
        credits: isVideo ? 7 : 1,
        remainingCredits: isVideo ? 43 : 49,
        expiresAt: isVideo ? new Date(Date.now() + 900_000).toISOString() : null,
        status: 'done',
      };
      if (url.searchParams.get('wait') === '0' || isVideo) {
        jobs.set(id, { done, reads: 0 });
        res.writeHead(202, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ queueId: id, status: 'processing', pollUrl: `/api/v1/jobs/${id}` }));
      }
      return send(200, done);
    }
    const read = url.pathname.match(/^\/api\/v1\/jobs\/([a-f0-9]{24})$/);
    if (req.method === 'GET' && read) {
      const job = jobs.get(read[1]);
      if (!job) return send(404, { code: 'JOB_NOT_FOUND', message: 'No such job for this account.' });
      job.reads++;
      if (job.reads < 3) return send(200, { queueId: read[1], status: 'processing' });
      return send(200, job.done);
    }
    return send(404, { code: 'NOT_FOUND', message: 'Not here.' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}
