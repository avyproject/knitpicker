const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const A = require('./agent');
const PORT = process.env.PORT || 8080, DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const MODEL = process.env.MODEL || 'openrouter/free', DAILY = +(process.env.DAILY_CALLS || 45), PER = +(process.env.VISITOR_CALLS || 12);
fs.mkdirSync(DATA, { recursive: true });

// Brain: a Sprites connector. The gateway adds the credential, so no key ever exists here.
let base = process.env.GATEWAY_BASE || '', looked = 0;
const LIST = process.env.GATEWAY_LIST || 'http://sprite.internal/v1/gateway/list';
async function connector() {
  if (base || Date.now() - looked < 6e4) return base;
  looked = Date.now();
  try {
    const r = await fetch(LIST, { signal: AbortSignal.timeout(4000) });
    if (r.ok) (function dig(o) {
      if (base || !o || typeof o !== 'object') return;
      if (typeof o.gateway_base_url === 'string' && /^(http:\/\/sprite\.internal|https:\/\/api\.sprites\.dev)\/v1\/gateway\/openrouter\//.test(o.gateway_base_url)) base = o.gateway_base_url;
      else Object.values(o).forEach(dig);
    })(await r.json());
  } catch {}
  return base;
}
const used = { day: '', all: 0, by: new Map() };
const left = sid => { const d = new Date().toISOString().slice(0, 10); if (used.day !== d) Object.assign(used, { day: d, all: 0, by: new Map() }); return Math.max(0, Math.min(DAILY - used.all, PER - (used.by.get(sid) || 0))); };
// Free models sometimes think out loud or answer with nothing. Ask for JSON, and ask twice at most.
const pick = t => { try { const o = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); return o && typeof o === 'object' ? o : null; } catch { return null; } };
const brain = sid => async (system, user) => {
  const b = await connector();
  for (let i = 0; b && i < 2 && left(sid); i++) {
    used.all++; used.by.set(sid, (used.by.get(sid) || 0) + 1);
    try {
      const r = await fetch(b.replace(/\/$/, '').replace(/\/(api\/)?v1$/, '') + (process.env.CHAT_PATH || '/v1/chat/completions'), {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ model: MODEL, max_tokens: 3000, temperature: 0.2, reasoning: { effort: 'low', exclude: true }, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      });
      if (!r.ok) { console.error('connector', r.status); if (r.status === 429 || r.status < 500) return null; continue; }
      const d = await r.json(), m = d.choices?.[0], o = pick(m?.message?.content || '');
      if (o) return o;
      console.error('connector unreadable', d.model, m?.finish_reason, (m?.message?.content || '').length); // never the text itself
    } catch (e) { console.error('connector', e.name); if (e.name === 'TimeoutError') return null; }
  }
  return null;
};

const file = sid => path.join(DATA, sid + '.json');
const load = sid => { try { return JSON.parse(fs.readFileSync(file(sid), 'utf8')); } catch { return { cases: [] }; } };
const save = (sid, s) => { fs.writeFileSync(file(sid) + '.tmp', JSON.stringify(s)); fs.renameSync(file(sid) + '.tmp', file(sid)); };
function sweep() { for (const f of fs.readdirSync(DATA)) { const p = path.join(DATA, f); try { if (Date.now() - fs.statSync(p).mtimeMs > 30 * 864e5) fs.unlinkSync(p); } catch {} } }
sweep(); setInterval(sweep, 36e5).unref();

const lock = new Map(); // one change at a time per visitor
const serial = (sid, fn) => { const p = (lock.get(sid) || Promise.resolve()).then(fn, fn); lock.set(sid, p); p.finally(() => lock.get(sid) === p && lock.delete(sid)).catch(() => {}); return p; };
const bad = (m, code = 400) => Object.assign(new Error(m), { code });
const text = (v, n) => { if (typeof v !== 'string' || !v.trim()) throw bad('Write something first.'); if (v.length > n) throw bad(`Keep it under ${n} characters.`); return v.trim(); };

async function redraft(c, today, llm) { c.ready = ''; c.draft = await A.polish(A.letter(c, today), c, today, llm); }
async function act(sid, method, parts, b, today) {
  const s = load(sid), llm = brain(sid);
  if (method === 'POST' && !parts.length) {
    if (s.cases.length >= 12) throw bad('Twelve cases is all my sleeves can hold. Remove one first.');
    const note = text(b.text, 2000), c = await A.readCase(note, today, llm);
    Object.assign(c, { id: crypto.randomBytes(5).toString('hex'), stage: 0, status: 'open', sent: '', log: [{ who: 'you', on: today, text: note }] });
    await redraft(c, today, llm); s.cases.unshift(c);
  } else {
    const c = s.cases.find(x => x.id === parts[0]); if (!c) throw bad('That case is gone.', 404);
    if (method === 'DELETE') s.cases = s.cases.filter(x => x !== c);
    else if (parts[1] === 'fact') {
      const f = A.clean({ [b.key]: b.key === 'window' ? +b.value : b.value });
      if (!A.FIELDS.includes(b.key) || !(b.key in f)) throw bad('I could not read that. Try again.');
      if (['bought', 'arrived'].includes(b.key) && f[b.key] > today) throw bad('That date is in the future.');
      Object.assign(c, f); if (!c.sent) await redraft(c, today, llm);
    } else if (parts[1] === 'sent') {
      c.log.push({ who: 'letter', on: today, text: `${c.draft.subject}\n\n${c.draft.body}` });
      c.first ||= today; c.sent = today; c.ready = ''; c.next = A.add(today, A.LADDER[Math.min(c.stage, 2)]); c.stage = Math.min(c.stage + 1, 2);
      c.draft = null;
    } else if (parts[1] === 'nudge') {
      if (!c.sent || today < c.next) throw bad('Too soon. Even I have patience.');
      await redraft(c, today, llm); c.ready = 'nudge';
    } else if (parts[1] === 'reply') {
      const t = text(b.text, 4000), r = await A.readReply(c, t, today, llm);
      c.log.push({ who: 'store', on: today, text: t }); c.draft = r.draft; c.verdict = r.verdict; c.ready = 'reply';
    } else if (parts[1] === 'close') { c.status = b.won ? 'won' : 'dropped'; c.draft = null; c.ready = ''; }
    else throw bad('Unknown action.', 404);
  }
  save(sid, s); return s;
}
const view = (s, today) => s.cases.map(c => ({ ...c, missing: A.missing(c), plan: A.plan(c, today) }));

const PAGE = fs.readFileSync(path.join(__dirname, 'public/index.html'));
const server = http.createServer(async (q, r) => {
  const url = new URL(q.url, 'http://x');
  const head = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" };
  const json = (code, o, h = {}) => { r.writeHead(code, { ...head, 'content-type': 'application/json', 'cache-control': 'no-store', ...h }); r.end(JSON.stringify(o)); };
  try {
    if (url.pathname === '/' && q.method === 'GET') { r.writeHead(200, { ...head, 'content-type': 'text/html; charset=utf-8' }); return r.end(PAGE); }
    if (url.pathname === '/healthz') return json(200, { ok: true, connector: !!await connector() });
    if (!url.pathname.startsWith('/api/cases')) return json(404, { error: 'Not found.' });
    let sid = (q.headers.cookie || '').match(/(?:^|; )sid=([a-f0-9]{32})(?:;|$)/)?.[1], h = {};
    if (!sid) { sid = crypto.randomBytes(16).toString('hex'); h['set-cookie'] = `sid=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${q.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`; }
    const utc = new Date().toISOString().slice(0, 10), t = q.headers['x-today'], today = A.isDate(t) && Math.abs(A.gap(utc, t)) <= 1 ? t : utc;
    let s;
    if (q.method === 'GET') s = load(sid);
    else {
      if (!/^application\/json/.test(q.headers['content-type'] || '')) throw bad('Send JSON.', 415);
      let body = ''; for await (const x of q) { body += x; if (body.length > 20000) throw bad('Too long.', 413); }
      let b; try { b = JSON.parse(body || '{}'); } catch { throw bad('Send JSON.'); }
      s = await serial(sid, () => act(sid, q.method, url.pathname.split('/').slice(3).filter(Boolean), b || {}, today));
    }
    json(200, { today, cases: view(s, today), brain: { connector: !!await connector(), left: left(sid) } }, h);
  } catch (e) { if (!e.code || typeof e.code !== 'number') console.error(e); json(typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'I dropped a stitch. Try again.' }); }
});
if (require.main === module) server.listen(PORT, () => console.log('Knitpicker on', PORT));
module.exports = server;
