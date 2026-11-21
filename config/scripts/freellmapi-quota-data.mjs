// Reads FreeLLMAPI quota from its local database (read-only). Shared by the terminal
// view (freellmapi-quota.mjs) and the web server (freellmapi-quota-web.mjs).
//
// Free tiers cap TOTAL tokens (in + out). In/out are what was used over a sliding
// 24 hours, the way FreeLLMAPI's router counts.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export const FREELLMAPI_HOME = process.env.FREELLMAPI_HOME?.trim() || '__FREELLMAPI_HOME__';
const DB_PATH = path.join(FREELLMAPI_HOME, 'server', 'data', 'freeapi.db');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let Database;
function openDb() {
  if (!fs.existsSync(DB_PATH)) throw new Error(`No database at ${DB_PATH} (set FREELLMAPI_HOME).`);
  if (!Database) {
    try {
      Database = createRequire(path.join(FREELLMAPI_HOME, 'server', 'package.json'))('better-sqlite3');
    } catch {
      throw new Error(`Cannot load better-sqlite3 from ${FREELLMAPI_HOME} (did npm install run?).`);
    }
  }
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 3000');
  return db;
}

// Model names as /v1/models lists them (the server's stripProviderSuffix + slugifyGroupLabel).
function stripSuffix(name) {
  let s = (name ?? '').trim(), prev;
  do { prev = s; s = s.replace(/\s*\([^()]*\)\s*$/, '').trim().replace(/\s+free$/i, '').trim(); } while (s !== prev && s);
  return s || (name ?? '').trim();
}
const slug = l => (l ?? '').toLowerCase().replace(/[^a-z0-9.\s-]/g, '').trim()
  .replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'model';

/**
 * @returns {{ generatedAt: number, totals: {tokensIn:number, tokensOut:number, requests:number, ok:number},
 *   providers: Array<{ platform: string, models: Array<Model> }> }}
 * Model = { name, platform, modelId, tokensIn, tokensOut, requests, ok, monthTokens,
 *   state: 'ok'|'cooldown'|'out', cooldownUntil: number|null,
 *   quotas: Array<{ metric, window, limit: number|null, remaining: number, source: 'catalog'|'provider' }> }
 */
export function collectQuota() {
  const db = openDb();
  try {
    const now = Date.now();
    const sinceSql = new Date(now - DAY).toISOString().replace('T', ' ').slice(0, 19);
    const month = new Date(now).toISOString().slice(0, 7);
    const K = (p, m) => `${p}\u0000${m}`;
    const mapBy = rows => new Map(rows.map(r => [K(r.platform, r.model_id), r]));

    // The server's rule: a model is usable when it is enabled and its provider has an enabled key.
    const models = db.prepare(`
      SELECT m.platform, m.model_id, m.display_name, m.rpm_limit, m.rpd_limit, m.tpm_limit, m.tpd_limit
      FROM models m
      WHERE m.enabled = 1 AND EXISTS (
        SELECT 1 FROM api_keys k WHERE k.platform = m.platform AND k.enabled = 1
          AND (m.key_id IS NULL OR k.id = m.key_id))`).all();

    const io = mapBy(db.prepare(`
      SELECT platform, model_id, SUM(input_tokens) AS tin, SUM(output_tokens) AS tout,
             SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS ok, COUNT(*) AS n
      FROM requests WHERE created_at >= ? GROUP BY platform, model_id`).all(sinceSql));

    const rl = mapBy(db.prepare(`
      SELECT platform, model_id,
             SUM(CASE WHEN kind = 'tokens' THEN tokens ELSE 0 END) AS tok_day,
             SUM(CASE WHEN kind = 'tokens' AND created_at_ms > ? THEN tokens ELSE 0 END) AS tok_min,
             SUM(CASE WHEN kind = 'request' THEN 1 ELSE 0 END) AS req_day,
             SUM(CASE WHEN kind = 'request' AND created_at_ms > ? THEN 1 ELSE 0 END) AS req_min
      FROM rate_limit_usage WHERE created_at_ms > ? GROUP BY platform, model_id`).all(now - MINUTE, now - MINUTE, now - DAY));

    const monthly = mapBy(db.prepare(`SELECT platform, model_id, tokens FROM model_monthly_usage WHERE month = ?`).all(month));

    const cooldown = mapBy(db.prepare(`
      SELECT platform, model_id, MAX(expires_at_ms) AS until FROM rate_limit_cooldowns
      WHERE expires_at_ms > ? GROUP BY platform, model_id`).all(now));

    // What providers reported themselves (headers, error bodies), per "platform::model" pool.
    const reported = new Map();
    for (const r of db.prepare(`SELECT quota_pool_key, metric, limit_value, remaining_value FROM provider_quota_state`).all()) {
      if (r.remaining_value !== null) reported.set(`${r.quota_pool_key}\u0000${r.metric}`, r);
    }

    const seen = new Set();
    const byProvider = new Map();
    for (const m of models) {
      const key = K(m.platform, m.model_id);
      const name = slug(stripSuffix(m.display_name));
      if (seen.has(`${m.platform}/${name}`)) continue; // fold same-named rows within a provider
      seen.add(`${m.platform}/${name}`);

      const u = io.get(key) ?? {};
      const r = rl.get(key) ?? {};
      const pool = `${m.platform}::${m.model_id}`;
      const repTok = reported.get(`${pool}\u0000tokens`);
      const repReq = reported.get(`${pool}\u0000requests`);

      const quotas = [];
      const add = (metric, window, limit, used, rep) => {
        if (rep) quotas.push({ metric, window, limit: rep.limit_value, remaining: rep.remaining_value, source: 'provider' });
        else if (limit !== null && limit !== undefined) quotas.push({ metric, window, limit, remaining: Math.max(0, limit - (used ?? 0)), source: 'catalog' });
      };
      add('tokens', 'day', m.tpd_limit, r.tok_day, repTok);
      add('tokens', 'minute', m.tpm_limit, r.tok_min);
      add('requests', 'day', m.rpd_limit, r.req_day, repReq);
      add('requests', 'minute', m.rpm_limit, r.req_min);

      // Out of quota when a DAILY limit reaches 0 (per-minute limits refill within 60s).
      const out = quotas.some(q => q.window === 'day' && q.remaining === 0);
      const cd = cooldown.get(key)?.until ?? null;

      const entry = {
        name, platform: m.platform, modelId: m.model_id,
        tokensIn: u.tin ?? 0, tokensOut: u.tout ?? 0, requests: u.n ?? 0, ok: u.ok ?? 0,
        monthTokens: monthly.get(key)?.tokens ?? 0,
        state: cd ? 'cooldown' : out ? 'out' : 'ok', cooldownUntil: cd,
        // Once a daily limit is exhausted, per-minute limits say nothing useful: drop them.
        quotas: out || cd ? quotas.filter(q => q.window === 'day') : quotas,
      };
      if (!byProvider.has(m.platform)) byProvider.set(m.platform, []);
      byProvider.get(m.platform).push(entry);
    }

    const used = e => e.tokensIn + e.tokensOut;
    const providers = [...byProvider.entries()]
      .map(([platform, list]) => ({ platform, models: list.sort((a, b) => used(b) - used(a) || a.name.localeCompare(b.name)) }))
      .sort((a, b) => b.models.reduce((s, e) => s + used(e), 0) - a.models.reduce((s, e) => s + used(e), 0) || a.platform.localeCompare(b.platform));

    const all = providers.flatMap(p => p.models);
    return {
      generatedAt: now,
      totals: {
        tokensIn: all.reduce((s, e) => s + e.tokensIn, 0),
        tokensOut: all.reduce((s, e) => s + e.tokensOut, 0),
        requests: all.reduce((s, e) => s + e.requests, 0),
        ok: all.reduce((s, e) => s + e.ok, 0),
      },
      providers,
    };
  } finally {
    db.close();
  }
}
