import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leftoverRuntimeGroups, recordRuntimeGroups, stopRuntimeGroups } from '../lib/local-runtime.mjs';

const root = '/work/sp-dash';
const file = () => join(mkdtempSync(join(tmpdir(), 'sp-dash-runtime-')), 'runtime.json');
const table = [
  { pid: 500, pgid: 500, command: `node ${root}/node_modules/wrangler/bin/wrangler.js dev` },
  { pid: 501, pgid: 500, command: `${root}/node_modules/@cloudflare/workerd-linux-64/bin/workerd serve` },
  { pid: 700, pgid: 700, command: '/usr/bin/some-other-program' },
  { pid: 800, pgid: 800, command: 'node /work/other-project/node_modules/next/dist/bin/next dev' },
];

test('finds only recorded groups that still run this checkout', () => {
  const path = file();
  recordRuntimeGroups(path, 400, [500, 700, 800, 900]);
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => table), [500]);
});

test('finds an orphaned workerd whose wrangler leader already exited', () => {
  const path = file();
  recordRuntimeGroups(path, 400, [500]);
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => table.filter(row => row.pid !== 500)), [500]);
});

test('never touches a session whose npm run dev is still running', () => {
  const path = file();
  recordRuntimeGroups(path, 400, [500]);
  const live = [...table, { pid: 400, pgid: 390, command: 'node scripts/dev.mjs' }];
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => live), []);
  // A reused supervisor PID running something else does not protect real leftovers.
  const reused = [...table, { pid: 400, pgid: 400, command: '/usr/bin/vim' }];
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => reused), [500]);
});

test('returns nothing without a usable record', () => {
  assert.deepEqual(leftoverRuntimeGroups(join(tmpdir(), 'missing-runtime.json'), root, () => table), []);
  const path = file();
  writeFileSync(path, 'not json');
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => table), []);
  writeFileSync(path, JSON.stringify({ groups: [0, 1, -500, '500'] }));
  assert.deepEqual(leftoverRuntimeGroups(path, root, () => table), []);
});

test('stops groups with SIGTERM and escalates to SIGKILL only for survivors', async () => {
  const alive = new Set([500, 600]), signals = [];
  const kill = (target, signal) => {
    const group = -target;
    if (signal === 0) { if (!alive.has(group)) throw new Error('ESRCH'); return; }
    signals.push([group, signal]);
    if (signal === 'SIGTERM' && group === 500) alive.delete(500);
    if (signal === 'SIGKILL') alive.delete(group);
  };
  await stopRuntimeGroups([500, 600], { graceMs: 300, kill, sleep: async () => {} });
  assert.deepEqual(signals, [[500, 'SIGTERM'], [600, 'SIGTERM'], [600, 'SIGKILL']]);
  assert.equal(alive.size, 0);
});
