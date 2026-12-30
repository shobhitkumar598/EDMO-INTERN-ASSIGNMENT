const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { recommend, check, template, llm } = require('./lib');

const makeStore = require('./store');

const DEMO_USERS = {
  'marketing@example.edu': { name: 'Marketing Lead', role: 'marketing' },
  'advisor@example.edu': { name: 'Academic Advisor', role: 'advisor' }
};

const hashPassword = pw => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
};

const verifyPassword = (pw, stored) => {
  if (!stored || !stored.includes(':')) return false;
  const [salt, key] = stored.split(':');
  const derived = crypto.scryptSync(pw, salt, 64);
  const expected = Buffer.from(key, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
};

function createApi(file, generator = template) {
  const store = makeStore(file);
  let db;
  const ready = store.load().then(d => {
    db = d || { plan: null, audit: [], history: [], users: [] };
    if (!Array.isArray(db.users)) db.users = [];
    if (!Array.isArray(db.audit)) db.audit = [];
    if (!Array.isArray(db.history)) db.history = [];
  });
  const sessions = new Map();
  const save = () => store.save(db);
  const log = (user, action) => db.audit.push({ user, time: new Date().toISOString(), action });
  const fail = (status, error) => { throw { status, error }; };
  const view = session => ({
    user: session,
    plan: db.plan,
    audit: db.audit,
    history: db.history,
    meta: { totalUsers: db.users.length + Object.keys(DEMO_USERS).length, registeredUsers: db.users.length }
  });

  async function route(method, url, body, token) {
    if (method === 'POST' && url === '/api/signup') {
      const name = String(body.name || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const role = body.role === 'advisor' ? 'advisor' : 'marketing';
      if (!name) fail(400, 'Please enter your full name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Please enter a valid email address.');
      if (password.length < 6) fail(400, 'Password must be at least 6 characters.');
      if (password.length > 128) fail(400, 'Password is too long.');
      if (DEMO_USERS[email] || db.users.some(u => u.email === email)) fail(409, 'An account with this email already exists.');
      db.users.push({ name, email, role, passwordHash: hashPassword(password), createdAt: new Date().toISOString() });
      log(email, `Registered new account: ${name} (${role})`);
      await save();
      return { ok: true, user: { name, email, role } };
    }
    if (method === 'POST' && url === '/api/login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const registered = db.users.find(u => u.email === email);
      let userObj = null;
      if (registered) {
        if (!verifyPassword(password, registered.passwordHash)) fail(401, 'Wrong email or password.');
        userObj = { email: registered.email, name: registered.name, role: registered.role };
      } else if (DEMO_USERS[email]) {
        if (password !== (process.env.DEMO_PASSWORD || 'demo')) fail(401, 'Wrong email or password.');
        userObj = { email, ...DEMO_USERS[email] };
      } else {
        fail(401, 'Wrong email or password.');
      }
      const t = crypto.randomUUID();
      sessions.set(t, userObj);
      return { token: t, user: userObj };
    }
    if (method === 'POST' && url === '/api/logout') {
      if (token) sessions.delete(token);
      return { ok: true };
    }
    if (url === '/api/public' || url === '/api/register') {
      const p = db.plan?.launched ? db.plan : fail(404, 'No event is open for registration yet.');
      const content = id => p.assets.find(a => a.id === id).content;
      if (url === '/api/public') return { date: p.brief.date, ...content('landing'), consentLabel: content('form').consentLabel };
      const name = String(body.name || '').trim().slice(0, 100), email = String(body.email || '').trim().toLowerCase();
      if (method !== 'POST' || !name || !/^[^\s@]+@example\.edu$/.test(email)) fail(400, 'Enter a name and an @example.edu email (demo data only).');
      if (body.consent !== true) fail(400, 'Email consent is required.');
      if (p.registrations.some(r => r.email === email)) fail(409, 'That email is already registered.');
      p.registrations.push({ name, email, consent: true, time: new Date().toISOString() });
      await save();
      return { ok: true };
    }
    const session = sessions.get(token) || fail(401, 'Sign in first.');
    if (method === 'GET' && url === '/api/me') return { user: session };
    if (session.role !== 'marketing') fail(403, 'Your role cannot use the planner.');
    const user = session.email;
    if (method === 'GET' && url === '/api/state') return view(session);
    if (method !== 'POST') fail(404, 'Not found.');

    if (url === '/api/brief') {
      const keys = ['eventType', 'program', 'title', 'date', 'audience', 'goal', 'budget'];
      if (keys.some(k => !String(body[k] ?? '').trim()) || !(+body.goal > 0) || !(+body.budget >= 0)) fail(400, 'Fill in every field with valid values.');
      const brief = Object.fromEntries(keys.map(k => [k, String(body[k])]));
      if (db.plan?.launched) db.history.push(db.plan);
      db.plan = { registrations: [], brief, options: recommend(brief), assets: [], launched: null };
      log(user, 'Created brief: ' + brief.title);
    } else if (url === '/api/reset') {
      if (db.plan?.launched) db.history.push(db.plan);
      if (db.plan) log(user, 'Cleared active campaign: ' + db.plan.brief.title);
      db.plan = null;
    } else {
      const p = db.plan || fail(409, 'Create a brief first.');
      if (p.launched) fail(409, 'Already launched. Start a new brief.');
      if (url === '/api/plan') {
        const picks = Array.isArray(body.selected) ? body.selected : [];
        const chosen = p.options.filter(o => picks.some(s => s.id === o.id));
        if (!chosen.length) fail(400, 'Pick at least one option.');
        for (const o of chosen) {
          const budget = Number(picks.find(s => s.id === o.id).budget);
          if (!(budget >= 0)) fail(400, 'Budgets must be zero or more.');
          o.budget = budget;
        }
        if (chosen.reduce((n, o) => n + o.budget, 0) > +p.brief.budget) fail(400, 'Selected budgets exceed the paid budget.');
        const wanted = [...chosen.map(o => o.id), 'landing', 'form'];
        p.assets = await Promise.all(wanted.map(async id => ({ id, content: await generator.generate(id, p.brief, 0), approved: false, version: 0 })));
        log(user, 'Approved plan: ' + chosen.map(o => `${o.name} $${o.budget}`).join(', '));
      } else if (url === '/api/asset') {
        const a = p.assets.find(x => x.id === body.id) || fail(404, 'No such asset.');
        if (body.action === 'approve') {
          const errors = check(a.id, a.content);
          if (errors.length) fail(422, errors.join(' '));
          a.approved = true;
        } else if (body.action === 'edit') {
          a.content = Object.fromEntries(Object.keys(a.content).map(k => [k, String(body.content?.[k] ?? '')]));
          a.approved = false;
        } else if (body.action === 'regenerate') {
          a.content = await generator.generate(a.id, p.brief, ++a.version);
          a.approved = false;
        } else fail(400, 'Unknown action.');
        log(user, `${body.action}: ${a.id}`);
      } else if (url === '/api/launch') {
        if (!p.assets.length || p.assets.some(a => !a.approved || check(a.id, a.content).length)) fail(409, 'Every asset must be approved first.');
        if (body.confirm !== true) fail(400, 'Confirm the launch.');
        p.launched = { time: new Date().toISOString(), live: p.assets.map(a => a.id) };
        log(user, 'Launched: ' + p.launched.live.join(', '));
      } else fail(404, 'Not found.');
    }
    await save();
    return view(session);
  }

  return async (method, url, body = {}, token) => {
    try { await ready; return { status: 200, data: await route(method, url, body || {}, token) }; }
    catch (e) { return { status: e.status || 500, data: { error: e.error || 'Something went wrong.' } }; }
  };
}

if (require.main === module) {
  const key = process.env.ANTHROPIC_API_KEY;
  const api = createApi(process.env.DATA_FILE || 'data.json', key ? llm(key) : template);
  http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (!urlPath.startsWith('/api/')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public/index.html')));
    }
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) return req.destroy(); }
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { }
    const out = await api(req.method, urlPath, body, req.headers.authorization);
    res.writeHead(out.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.data));
  }).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
}
module.exports = { createApi };
