// Where the API key and the API address come from.
// Key order: --key flag, then DRAWEVER_API_KEY, then the file `drawever login` writes.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;

export const DEFAULT_API_URL = 'https://www.drawever.com';
export const KEYS_PAGE = 'https://www.drawever.com/studio/account#api-keys';
export const BUY_PAGE = 'https://www.drawever.com/studio/checkout';
export const DOCS_PAGE = 'https://www.drawever.com/docs?section=cli';

// Keys look like dw_ followed by letters and digits
export const KEY_SHAPE = /^dw_[A-Za-z0-9]{16,100}$/;

export function configDir() {
  if (process.env.DRAWEVER_CONFIG_DIR) return process.env.DRAWEVER_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) return join(process.env.APPDATA, 'drawever');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'drawever');
}

export const configFile = () => join(configDir(), 'config.json');

export function readConfig() {
  try {
    const parsed = JSON.parse(readFileSync(configFile(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeConfig(config) {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const file = configFile();
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  // writeFileSync keeps the mode of a file that already exists
  try { chmodSync(file, 0o600); } catch { /* Windows */ }
  return file;
}

export function saveKey(key) {
  return writeConfig({ ...readConfig(), apiKey: key });
}

export function removeKey() {
  if (!existsSync(configFile())) return false;
  const config = readConfig();
  if (!config.apiKey) return false;
  delete config.apiKey;
  writeConfig(config);
  return true;
}

/** The key to use and where it came from, or null */
export function resolveKey(flagKey) {
  if (flagKey) return { key: String(flagKey).trim(), from: '--key' };
  const env = (process.env.DRAWEVER_API_KEY || '').trim();
  if (env) return { key: env, from: 'DRAWEVER_API_KEY' };
  const saved = String(readConfig().apiKey || '').trim();
  if (saved) return { key: saved, from: configFile() };
  return null;
}

export function apiUrl() {
  return (process.env.DRAWEVER_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
}

export const NO_KEY_MESSAGE =
  `No Drawever API key. Get one at ${KEYS_PAGE} (a key needs an account that has bought credits), ` +
  'then run `drawever login` or set DRAWEVER_API_KEY.';
