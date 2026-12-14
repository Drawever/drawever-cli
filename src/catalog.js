// The tools, as GET /api/v1/tools lists them (a copy ships in catalog.json; `npm run catalog` refreshes it),
// and the short command names the CLI gives them.
import { readFileSync } from 'node:fs';

const CATALOG = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));

export const TOOLS = CATALOG.tools;
export const toolById = (id) => TOOLS.find((t) => t.id === id) || null;

/**
 * Commands: the tool, its positional arguments (in order; `?` = optional), short flag names for its
 * fields, and fields it always sends. Every field can also be given by its own name (--aspectRatio,
 * --aspect-ratio and --aspect_ratio all work).
 */
export const COMMANDS = {
  anime: { tool: 'photo-to-anime', args: ['image'], summary: 'Turn a photo into anime, Ghibli, manga, comic, 3D, CGI or NeonSketch art' },
  edit: { tool: 'image-editor', args: ['image', 'prompt'], summary: 'Edit a picture from a written instruction' },
  restore: { tool: 'image-editor', args: ['image'], fixed: { style: 'restore' }, summary: 'Repair an old photo' },
  colorize: { tool: 'image-editor', args: ['image'], fixed: { style: 'colorize' }, summary: 'Add natural color to an old photo' },
  image: { tool: 'text-to-image', args: ['prompt'], flags: { ratio: 'aspectRatio' }, summary: 'Make a picture from a description' },
  upscale: { tool: 'image-upscaler', args: ['image'], flags: { scale: 'upscale' }, summary: 'Enlarge and sharpen a picture (x2 or x4)' },
  'remove-bg': { tool: 'background-remover', args: ['image'], flags: { background: 'background_color', bg: 'background_color' }, summary: 'Cut out the subject (transparent PNG or a new background)' },
  hair: { tool: 'hair-color-changer', args: ['image'], summary: 'Change the hair color in a photo' },
  enhance: { tool: 'drawing-enhancer', args: ['image'], summary: 'Turn a sketch into finished artwork' },
  video: { tool: 'image-to-video', args: ['prompt?'], flags: { 'last-frame': 'lastFrameImage' }, summary: 'Make a 5-second video with sound from a description, a picture (--image), or both' },
  speak: { tool: 'text-to-speech', args: ['text'], flags: { voice: 'voice_id' }, summary: 'Read text aloud (MP3), 300+ voices' },
  captions: { tool: 'video-captions', args: ['video'], flags: { size: 'textSize' }, summary: 'Add word-by-word captions to a video' },
};

export const ALIASES = {
  'remove-background': 'remove-bg', removebg: 'remove-bg', bg: 'remove-bg',
  generate: 'image', 'text-to-image': 'image', tts: 'speak', say: 'speak', caption: 'captions',
  'photo-to-anime': 'anime', 'image-editor': 'edit', 'image-upscaler': 'upscale', 'background-remover': 'remove-bg',
  'hair-color-changer': 'hair', 'drawing-enhancer': 'enhance', 'image-to-video': 'video', 'text-to-speech': 'speak',
  'video-captions': 'captions',
};

const squash = (s) => String(s).replace(/[-_]/g, '').toLowerCase();

/** The tool field a flag names, or null */
export function fieldFor(tool, flag, shortFlags = {}) {
  if (shortFlags[flag]) return shortFlags[flag];
  const wanted = squash(flag);
  const input = tool.inputs.find((i) => squash(i.name) === wanted);
  return input ? input.name : null;
}

/** An input's description for people and agents: picture and video inputs say what this client takes */
export function inputText(input) {
  if (input.type !== 'image' && input.type !== 'video') return input.description;
  const own = input.description.replace(/\s*A file\b.*$/, '');
  const size = input.type === 'video' ? 'up to 100 MB' : '25 MB at most';
  return `${own} A file on this computer, a public https link, or a data URL (${size}).`;
}

/** "1 credit, 3 with pro", "7 credits, 15 with pro", "1 credit per 150 characters" */
export function creditsText(tool) {
  const c = tool.credits || {};
  const n = (x) => `${x} credit${x === 1 ? '' : 's'}`;
  if (c.perCharacters) return `${n(c.base)} per ${c.perCharacters} characters`;
  return c.pro ? `${n(c.base)}, ${c.pro} with pro` : n(c.base);
}

/** The credits a job will take, as far as the inputs tell */
export function creditsFor(tool, fields) {
  const c = tool.credits || {};
  if (c.perCharacters) return Math.max(c.base || 1, Math.ceil(String(fields.text || '').length / c.perCharacters));
  if (tool.id === 'image-editor' && ['restore', 'colorize'].includes(fields.style)) return c.pro || c.base;
  return fields.pro && c.pro ? c.pro : c.base;
}

/**
 * Checks fields against the tool's inputs before anything is sent (the server checks again).
 * Returns an error message, or null.
 */
export function checkFields(tool, fields) {
  for (const name of Object.keys(fields)) {
    if (!tool.inputs.some((i) => i.name === name)) return `${tool.id} has no field "${name}".`;
  }
  for (const input of tool.inputs) {
    const value = fields[input.name];
    if (value === undefined) continue;
    if (input.type === 'boolean' && typeof value !== 'boolean') return `${input.name} must be true or false.`;
    if (input.type === 'string' && typeof value !== 'string') return `${input.name} must be text.`;
    if (input.type === 'string' && input.maxLength && value.length > input.maxLength) return `${input.name} is longer than ${input.maxLength} characters.`;
    if (input.values && !input.values.includes(value)) {
      const close = input.values.filter((v) => v.toLowerCase().includes(String(value).toLowerCase())).slice(0, 8);
      if (input.values.length > 12) {
        return `${input.name} "${value}" is not one of the ${input.values.length} choices.` +
          (close.length ? ` Close: ${close.join(', ')}.` : '') + ` All of them: drawever tools ${tool.id}`;
      }
      return `${input.name} must be one of: ${input.values.join(', ')}.`;
    }
  }
  for (const input of tool.inputs) {
    if (!input.required || fields[input.name] !== undefined) continue;
    const optional = Object.entries(input.optionalWhen || {}).some(([f, allowed]) => allowed.includes(String(fields[f] ?? '')));
    if (!optional) return `${input.name} is required.`;
  }
  if (tool.id === 'image-to-video') {
    if (!fields.prompt && !fields.image) return 'Give a prompt, an --image, or both.';
    if (fields.lastFrameImage && !fields.image) return '--last-frame needs --image (the first frame) too.';
  }
  return null;
}
