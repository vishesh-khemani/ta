import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_LOG = path.join(os.homedir(), 'Documents/poll-data/engagement.ndjson');

function expandHome(p) {
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

export function makeEngagementStore(filePath = expandHome(process.env.ENGAGEMENT_LOG ?? DEFAULT_LOG)) {
  let dirReady = false;

  async function logEvent(event) {
    if (!dirReady) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      dirReady = true;
    }
    await fs.appendFile(filePath, JSON.stringify(event) + '\n', 'utf8');
  }

  async function queryEvents({ from_date, to_date, from_time, to_time } = {}) {
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    return raw.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(event => {
      const d = new Date(event.submitted_at);
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
      const dateStr = local.toISOString().slice(0, 10);
      const timeStr = local.toISOString().slice(11, 16);
      if (from_date && dateStr < from_date) return false;
      if (to_date   && dateStr > to_date)   return false;
      if (from_time && timeStr < from_time) return false;
      if (to_time   && timeStr > to_time)   return false;
      return true;
    });
  }

  async function pruneOlderThan(cutoffISO) {
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    const kept = raw.trim().split('\n').filter(Boolean).filter(line => {
      try { return JSON.parse(line).submitted_at >= cutoffISO; }
      catch { return true; }
    });
    await fs.writeFile(filePath, kept.length ? kept.join('\n') + '\n' : '', 'utf8');
  }

  return { logEvent, queryEvents, pruneOlderThan };
}
