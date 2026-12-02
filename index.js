// Cloudflare Worker: JSON API between the watchlist web app and a D1 database.

// Whitelist of tables/columns the API may touch (prevents SQL injection via names).
const TABLES = {
  users:           { pk: ['user_id'],             cols: ['user_id', 'username', 'email'] },
  shows:           { pk: ['show_id'],             cols: ['show_id', 'title', 'release_year', 'country', 'media_type', 'description'] },
  genres:          { pk: ['genre_id'],            cols: ['genre_id', 'genre_name'] },
  show_genre:      { pk: ['show_id', 'genre_id'], cols: ['show_id', 'genre_id'] },
  watchlist:       { pk: ['watchlist_id'],        cols: ['watchlist_id', 'user_id', 'show_id', 'watch_status', 'date_added', 'rating'] },
  watch_history:   { pk: ['history_id'],          cols: ['history_id', 'user_id', 'show_id', 'watched_at', 'progress_percentage', 'last_watched_episode'] },
  recommendations: { pk: ['recommendation_id'],   cols: ['recommendation_id', 'user_id', 'show_id', 'reason', 'recommendation_date'] },
  characters:      { pk: ['character_id'],        cols: ['character_id', 'character_name', 'role', 'show_id'] },
};

const SESSION_DAYS = 30;
const enc = new TextEncoder();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function hashPassword(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  // 100000 is the maximum iteration count Workers allows for PBKDF2.
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function getCookie(req, name) {
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

const sessionCookie = (token, maxAge) =>
  `wl_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

async function currentUser(req, env) {
  const token = getCookie(req, 'wl_session');
  if (!token) return null;
  const row = await env.DB.prepare('SELECT username, expires_at FROM sessions WHERE token_hash = ?')
    .bind(await sha256(token)).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row.username;
}

async function startSession(env, username) {
  const token = randomHex(32);
  const expires = Date.now() + SESSION_DAYS * 86400000;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessions (token_hash, username, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), username, expires),
  ]);
  return sessionCookie(token, SESSION_DAYS * 86400);
}

async function readBody(req) {
  if (!(req.headers.get('Content-Type') || '').includes('application/json')) throw new HttpError(415, 'Send JSON');
  const text = await req.text();
  if (text.length > 20000) throw new HttpError(413, 'Request too large');
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

async function route(req, env, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method;

  // ---- auth ----
  if (path === '/api/me' && method === 'GET') {
    const { c } = await env.DB.prepare('SELECT COUNT(*) AS c FROM accounts').first();
    return json({ user: await currentUser(req, env), hasAccounts: c > 0 });
  }

  if (path === '/api/register' && method === 'POST') {
    const b = await readBody(req);
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (!/^[a-z0-9_.-]{2,32}$/.test(username)) return json({ error: 'Username must be 2-32 letters, numbers, . _ or -' }, 400);
    if (password.length < 6) return json({ error: 'Use a password with at least 6 characters.' }, 400);
    if (await env.DB.prepare('SELECT 1 FROM accounts WHERE username = ?').bind(username).first())
      return json({ error: 'That username is taken.' }, 409);
    const salt = randomHex(16);
    await env.DB.prepare('INSERT INTO accounts (username, password_hash, salt) VALUES (?, ?, ?)')
      .bind(username, await hashPassword(password, salt), salt).run();
    return json({ user: username }, 200, { 'Set-Cookie': await startSession(env, username) });
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const username = String(b.username || '').trim().toLowerCase();
    const acct = await env.DB.prepare('SELECT password_hash, salt FROM accounts WHERE username = ?').bind(username).first();
    // Hash even when the account is missing so timing doesn't reveal which usernames exist.
    const attempt = await hashPassword(String(b.password || ''), acct ? acct.salt : '00'.repeat(16));
    if (!acct || !safeEqual(attempt, acct.password_hash)) return json({ error: 'Wrong username or password.' }, 401);
    return json({ user: username }, 200, { 'Set-Cookie': await startSession(env, username) });
  }

  if (path === '/api/logout' && method === 'POST') {
    const token = getCookie(req, 'wl_session');
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }

  // ---- data (login required) ----
  const m = path.match(/^\/api\/data\/([a-z_]+)(?:\/([^/]+))?$/);
  if (m) {
    const spec = TABLES[m[1]];
    if (!spec) return json({ error: 'Unknown collection' }, 404);
    if (!(await currentUser(req, env))) return json({ error: 'Not signed in' }, 401);

    if (method === 'GET' && !m[2]) {
      const { results } = await env.DB.prepare(`SELECT ${spec.cols.join(', ')} FROM ${m[1]}`).all();
      return json(results);
    }

    if (method === 'PUT' && m[2]) {
      const b = await readBody(req);
      const vals = spec.cols.map((c) => (b[c] === undefined || b[c] === '' ? null : b[c]));
      for (const v of vals) if (v !== null && typeof v === 'object') return json({ error: 'Invalid value' }, 400);
      spec.pk.forEach((k) => { if (b[k] == null) throw new HttpError(400, `${k} is required`); });
      if (spec.pk.length === 1 && String(b[spec.pk[0]]) !== m[2]) return json({ error: 'ID mismatch' }, 400);

      const nonPk = spec.cols.filter((c) => !spec.pk.includes(c));
      const conflict = nonPk.length
        ? `DO UPDATE SET ${nonPk.map((c) => `${c} = excluded.${c}`).join(', ')}`
        : 'DO NOTHING';
      const sql = `INSERT INTO ${m[1]} (${spec.cols.join(', ')}) VALUES (${spec.cols.map(() => '?').join(', ')})
                   ON CONFLICT(${spec.pk.join(', ')}) ${conflict}`;
      try {
        await env.DB.prepare(sql).bind(...vals).run();
      } catch (e) {
        return json({ error: 'Database rejected this record: ' + (e.message || e) }, 400);
      }
      return json({ ok: true });
    }
  }

  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req); // serve the web app
    try {
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};
