/**
 * pulse.js — starts a BlogsPro pulse run on the content VPS.
 * The API server holds an SSH key whose authorized_keys entry on the VPS forces one command
 * (deploy/vps/dispatch-pulse.sh), so even a stolen key can only start these three units.
 * The frequency is checked here as well, and is the only value that reaches ssh.
 */
import { execFile } from 'node:child_process';

export const PULSE_FREQUENCIES = Object.freeze(['hourly', 'daily', 'weekly']);
const SSH_TIMEOUT_MS = 20_000;
const CONNECT_TIMEOUT_S = 10;

export const isPulseFrequency = value => typeof value === 'string' && PULSE_FREQUENCIES.includes(value);

/**
 * @param {{host: string, keyPath: string, knownHostsPath: string}} pulse
 * @param {{execFileImpl?: typeof execFile}} [deps] injectable for tests
 * @returns {(frequency: string) => Promise<void>} resolves once the VPS has queued the run
 */
export function createPulseStarter(pulse, { execFileImpl = execFile } = {}) {
  const base = [
    // The API service runs with ProtectHome, so no per-user ssh config is read.
    '-F', '/dev/null',
    '-i', pulse.keyPath,
    '-o', 'IdentitiesOnly=yes',
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${pulse.knownHostsPath}`,
    '-o', `ConnectTimeout=${CONNECT_TIMEOUT_S}`
  ];
  return frequency => new Promise((resolve, reject) => {
    if (!isPulseFrequency(frequency)) return reject(new Error(`Unknown pulse frequency: ${frequency}`));
    execFileImpl('ssh', [...base, pulse.host, frequency], { timeout: SSH_TIMEOUT_MS }, (error, _stdout, stderr) => {
      if (error) return reject(new Error(`ssh to the pulse host failed: ${String(stderr || error.message).trim()}`));
      resolve();
    });
  });
}
