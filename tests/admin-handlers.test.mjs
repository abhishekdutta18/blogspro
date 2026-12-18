/**
 * admin-handlers.test.mjs — every inline on* handler in admin.html must name a function that a
 * script the page really loads puts on window. A handler nothing defines is a dead button.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'admin.html'), 'utf8');
const BUILT_INS = new Set(['if', 'for', 'function', 'return', 'import', 'confirm', 'alert', 'prompt', 'setTimeout', 'String', 'Number', 'parseInt', 'encodeURIComponent']);

/** The page's scripts plus everything they statically import. */
function loadedSources() {
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const queue = [...html.matchAll(/<script[^>]*\bsrc="(js\/[^"?]+)/g)].map(m => join(ROOT, m[1]));
  const seen = new Map();
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    const source = readFileSync(file, 'utf8');
    seen.set(file, source);
    for (const m of source.matchAll(/^\s*(?:import\s+(?:[^'";()]*?\bfrom\s*)?|export\s[^'";()]*?\bfrom\s*)['"](\.[^'"?]+)/gm)) queue.push(resolve(dirname(file), m[1]));
  }
  return { inline: inline.join('\n'), modules: [...seen.values()].join('\n') };
}

test('every inline handler in admin.html is defined by a loaded script', () => {
  const { inline, modules } = loadedSources();
  const handlers = [...html.matchAll(/\son[a-z]+="([^"]*)"/g)].map(m => m[1]);
  const called = new Set(handlers.flatMap(code => [...code.matchAll(/(?<![.\w'])([A-Za-z_]\w*)\s*\(/g)].map(m => m[1])));
  const missing = [...called].filter(name => !BUILT_INS.has(name)
    && !new RegExp(`window\\.${name}\\s*=(?!=)`).test(`${modules}\n${inline}`)
    && !new RegExp(`^\\s*(?:async\\s+)?function\\s+${name}\\b`, 'm').test(inline));
  assert.deepEqual(missing.sort(), []);
});
