// Refreshes src/catalog.json from the live API (GET /api/v1/tools). Run: npm run catalog
import { writeFileSync } from 'node:fs';
const base = (process.env.DRAWEVER_API_URL || 'https://www.drawever.com').replace(/\/+$/, '');
const res = await fetch(`${base}/api/v1/tools`, { headers: { accept: 'application/json' } });
if (!res.ok) throw new Error(`GET /api/v1/tools answered ${res.status}`);
const catalog = await res.json();
if (!Array.isArray(catalog.tools) || !catalog.tools.length) throw new Error('No tools in the answer');
writeFileSync(new URL('../src/catalog.json', import.meta.url), JSON.stringify(catalog, null, 1) + '\n');
console.log(`${catalog.tools.length} tools: ${catalog.tools.map((t) => t.id).join(', ')}`);
