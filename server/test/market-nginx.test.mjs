/** Behind Cloudflare the per-address limits only work if nginx restores the reader's address. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// https://www.cloudflare.com/ips-v4 and /ips-v6, read 2026-11-29.
const CLOUDFLARE = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32'
];
const conf = readFileSync(new URL('../deploy/blogspro-api-proxy.conf', import.meta.url), 'utf8');
const values = name => [...conf.matchAll(new RegExp(`^${name}\\s+([^;]+);`, 'gm'))].map(match => match[1]);

test('the reader address is taken from CF-Connecting-IP, and only from Cloudflare', () => {
  assert.deepEqual(values('real_ip_header'), ['CF-Connecting-IP']);
  assert.deepEqual(values('set_real_ip_from').sort(), [...CLOUDFLARE].sort());
});

test('the service is told that restored address', () => {
  assert.ok(values('proxy_set_header').includes('X-Real-IP $remote_addr'));
});
