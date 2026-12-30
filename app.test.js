const test = require('node:test'), assert = require('node:assert'), os = require('os'), path = require('path');
const { createApi } = require('./server');
const { check } = require('./lib');
const brief = { eventType: 'Webinar', program: 'Online MBA', title: 'MBA webinar', date: '2027-01-14T18:00', audience: 'Professionals', goal: 80, budget: 4000 };

async function setup(email = 'marketing@example.edu') {
  const api = createApi(path.join(os.tmpdir(), `t-${Math.random()}.json`));
  const { data } = await api('POST', '/api/login', { email, password: process.env.DEMO_PASSWORD || 'demo' });
  return (url, body, method = 'POST') => api(method, url, body, data.token);
}
async function drafted() {
  const call = await setup();
  await call('/api/brief', brief);
  const { data } = await call('/api/plan', { selected: [{ id: 'google', budget: 1000 }] });
  return { call, assets: data.plan.assets };
}

test('Google limits', () => assert.equal(check('google', { headline: 'x'.repeat(31), description: 'y'.repeat(91) }).length, 2));
test('outcome promises', () => assert.ok(check('landing', { headline: 'Guaranteed admission', description: 'x' }).length));
test('consent field required', () => assert.ok(check('form', { fields: 'name, email', consentLabel: 'ok' }).length));
test('advisor blocked by API', async () => {
  const call = await setup('advisor@example.edu');
  assert.equal((await call('/api/state', null, 'GET')).status, 403);
  assert.equal((await call('/api/brief', brief)).status, 403);
});
test('anonymous blocked', async () => assert.equal((await createApi('none.json')('GET', '/api/state')).status, 401));
test('launch needs all approvals', async () => {
  const { call } = await drafted();
  assert.equal((await call('/api/launch', { confirm: true })).status, 409);
});
test('bad copy cannot be approved', async () => {
  const { call } = await drafted();
  await call('/api/asset', { id: 'google', action: 'edit', content: { headline: 'x'.repeat(31), description: 'ok' } });
  assert.equal((await call('/api/asset', { id: 'google', action: 'approve' })).status, 422);
});
test('budget cap', async () => {
  const call = await setup();
  await call('/api/brief', brief);
  assert.equal((await call('/api/plan', { selected: [{ id: 'meta', budget: 5000 }] })).status, 400);
});
test('launch needs confirmation, then is logged', async () => {
  const { call, assets } = await drafted();
  for (const a of assets) await call('/api/asset', { id: a.id, action: 'approve' });
  assert.equal((await call('/api/launch', {})).status, 400);
  const { data } = await call('/api/launch', { confirm: true });
  assert.match(data.audit.at(-1).action, /^Launched/);
});
test('registration is closed before launch', async () => {
  const { call } = await drafted();
  assert.equal((await call('/api/register', { name: 'A', email: 'a@example.edu', consent: true })).status, 404);
});
test('registration needs consent, then is stored', async () => {
  const { call, assets } = await drafted();
  for (const a of assets) await call('/api/asset', { id: a.id, action: 'approve' });
  await call('/api/launch', { confirm: true });
  const person = { name: 'A', email: 'a@example.edu' };
  assert.equal((await call('/api/register', person)).status, 400);
  assert.equal((await call('/api/register', { ...person, consent: true })).status, 200);
  assert.equal((await call('/api/state', null, 'GET')).data.plan.registrations.length, 1);
});

test('new user signup, hashed persistence, login, and planner access', async () => {
  const fs = require('fs');
  const file = path.join(os.tmpdir(), `t-auth-${Math.random()}.json`);
  const api1 = createApi(file);

  const reg = await api1('POST', '/api/signup', { name: 'Riya Verma', email: 'Riya@Example.edu', password: 'secretPassword1', role: 'marketing' });
  assert.equal(reg.status, 200);
  assert.equal(reg.data.user.email, 'riya@example.edu');

  // Password must be hashed, never stored in plaintext
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(saved.users[0].passwordHash.includes(':'));
  assert.ok(!saved.users[0].passwordHash.includes('secretPassword1'));

  // Simulate server restart with a new createApi instance reading the same file
  const api2 = createApi(file);
  const badLogin = await api2('POST', '/api/login', { email: 'riya@example.edu', password: 'wrongpassword' });
  assert.equal(badLogin.status, 401);

  const login = await api2('POST', '/api/login', { email: 'RIYA@example.edu', password: 'secretPassword1' });
  assert.equal(login.status, 200);
  assert.ok(login.data.token);
  assert.equal(login.data.user.name, 'Riya Verma');

  const st = await api2('GET', '/api/state', null, login.data.token);
  assert.equal(st.status, 200);
  assert.equal(st.data.users, undefined); // password hashes must never leak

  const b = await api2('POST', '/api/brief', brief, login.data.token);
  assert.equal(b.status, 200);
  assert.equal(b.data.plan.brief.title, brief.title);

  // Logout invalidates token
  assert.equal((await api2('POST', '/api/logout', {}, login.data.token)).status, 200);
  assert.equal((await api2('GET', '/api/state', null, login.data.token)).status, 401);
});

test('signup validation and duplicate / demo email protection', async () => {
  const api = createApi(path.join(os.tmpdir(), `t-val-${Math.random()}.json`));
  assert.equal((await api('POST', '/api/signup', { name: '', email: 'a@b.com', password: 'password123' })).status, 400);
  assert.equal((await api('POST', '/api/signup', { name: 'A', email: 'not-an-email', password: 'password123' })).status, 400);
  assert.equal((await api('POST', '/api/signup', { name: 'A', email: 'a@b.com', password: '123' })).status, 400);
  assert.equal((await api('POST', '/api/signup', { name: 'Demo', email: 'marketing@example.edu', password: 'password123' })).status, 409);
  assert.equal((await api('POST', '/api/signup', { name: 'A', email: 'new@test.edu', password: 'password123' })).status, 200);
  assert.equal((await api('POST', '/api/signup', { name: 'B', email: 'NEW@test.edu', password: 'password456' })).status, 409);
});

test('registered advisor can sign in to /api/me but is blocked from planner', async () => {
  const api = createApi(path.join(os.tmpdir(), `t-adv-${Math.random()}.json`));
  await api('POST', '/api/signup', { name: 'Adv User', email: 'adv2@test.edu', password: 'password123', role: 'advisor' });
  const login = await api('POST', '/api/login', { email: 'adv2@test.edu', password: 'password123' });
  assert.equal(login.status, 200);
  const me = await api('GET', '/api/me', null, login.data.token);
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'advisor');
  assert.equal((await api('GET', '/api/state', null, login.data.token)).status, 403);
});

test('reset archives launched campaign into history', async () => {
  const { call, assets } = await drafted();
  for (const a of assets) await call('/api/asset', { id: a.id, action: 'approve' });
  await call('/api/launch', { confirm: true });
  const res = await call('/api/reset', {});
  assert.equal(res.status, 200);
  assert.equal(res.data.plan, null);
  assert.equal(res.data.history.length, 1);
  assert.equal(res.data.history[0].brief.title, brief.title);
});
