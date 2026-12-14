// `drawever skill`: the skill file that teaches AI agents (Claude Code, Codex...) the commands.
import { copyFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DraweverError } from './api.js';
import { expandHome } from './files.js';

export const SKILL_FILE = fileURLToPath(new URL('../skills/drawever/SKILL.md', import.meta.url));

/** Copies SKILL.md to <skills folder>/drawever/SKILL.md: ~/.claude/skills by default, ./.claude/skills with project */
export async function installSkill({ project = false, dir, force = false } = {}) {
  const base = dir ? resolve(expandHome(String(dir))) : project ? resolve('.claude', 'skills') : join(homedir(), '.claude', 'skills');
  const target = join(base, 'drawever', 'SKILL.md');
  if (!force && existsSync(target)) throw new DraweverError('EXISTS', `${target} is already there. Add --force to replace it.`);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(SKILL_FILE, target);
  return target;
}
