import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

function processTable() {
  return execFileSync('ps', ['-eo', 'pid=,pgid=,command='], { encoding: 'utf8' }).split('\n')
    .map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, pgid, command]) => ({ pid: Number(pid), pgid: Number(pgid), command }));
}

/** Records this npm run dev and the process groups it started, so a later run can stop them if this one dies abruptly. */
export function recordRuntimeGroups(file, supervisor, groups) {
  writeFileSync(file, JSON.stringify({ supervisor, groups }), { mode: 0o600 });
}

/**
 * Groups left behind by an npm run dev that is no longer running: recorded groups that still run a command
 * from this checkout. A live session is never touched; its own port check reports the conflict instead.
 */
export function leftoverRuntimeGroups(file, root, listProcesses = processTable) {
  let record;
  try { record = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  const groups = record?.groups;
  if (!Array.isArray(groups)) return [];
  const rows = listProcesses();
  if (rows.some(row => row.pid === record.supervisor && row.command.includes('scripts/dev.mjs'))) return [];
  return groups.filter(group => Number.isInteger(group) && group > 1
    && rows.some(row => row.pgid === group && row.command.includes(root)));
}

/** SIGTERM the groups, then SIGKILL whatever is still alive after `graceMs`. */
export async function stopRuntimeGroups(groups, { graceMs = 5000, kill = process.kill.bind(process), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const alive = group => { try { kill(-group, 0); return true; } catch { return false; } };
  const signal = (list, name) => { for (const group of list) { try { kill(-group, name); } catch { /* already gone */ } } };
  signal(groups, 'SIGTERM');
  for (let waited = 0; waited < graceMs && groups.some(alive); waited += 100) await sleep(100);
  signal(groups.filter(alive), 'SIGKILL');
}
