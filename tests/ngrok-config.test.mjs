// Guards the tracked ngrok tunnel config against carrying a credential.
// The repo is public: an authtoken committed here is usable by anyone. The token belongs in
// ngrok's own per-user config (`ngrok config add-authtoken`), which the LaunchAgent loads
// after this file so the user's token applies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONFIG_PATH = fileURLToPath(new URL('../scripts/ngrok-swarm.yml', import.meta.url));
const CREDENTIAL_KEY = /^\s*(authtoken|api_key)\s*:\s*\S/m;

test('the tracked ngrok config carries no authtoken or API key', () => {
  const config = readFileSync(CONFIG_PATH, 'utf8');
  // assert.ok with a fixed message: a match assertion would echo the file, token included,
  // into the public CI log.
  assert.ok(!CREDENTIAL_KEY.test(config),
    'scripts/ngrok-swarm.yml contains a credential key; move it to `ngrok config add-authtoken`');
});

test('the tracked ngrok config still defines the swarm terminal tunnel', () => {
  const config = readFileSync(CONFIG_PATH, 'utf8');
  assert.match(config, /^version:\s*"?2"?/m);
  assert.match(config, /^\s{2}sw-terminal:/m);
  assert.match(config, /^\s+addr:\s*3000\b/m);
});
