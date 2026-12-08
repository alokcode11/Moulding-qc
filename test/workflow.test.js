import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/database.js';
import { Batch, Member, Run } from '../src/models.js';
import { ApiError } from '../src/lib/http.js';
import { seedDemo } from '../src/scripts/demo-data.js';
import { loadAuthConfig } from '../src/config.js';
import { invitePrivileged } from '../src/services/accounts.js';
import { processNextBatch } from '../src/services/batches.js';
import { shiftWindow, makeSchedule } from '../src/lib/time.js';

const database = `pg_moulding_qc_test_${randomUUID().replaceAll('-', '')}`;
let server;
let base;

before(async () => {
  await connectDatabase(`mongodb://127.0.0.1:27017/${database}`);
  await seedDemo();
  await seedDemo();
  await Member.updateMany({ status: 'active' }, { $set: { verifiedAt: new Date() } });
  const identifyFixture = async (request, response, next) => {
    const id = request.get('X-Demo-User');
    const member = id ? await Member.findById(id).lean() : null;
    if (!member) throw new ApiError(401, 'Fixture account required.');
    request.member = member;
    request.identity = { id, email: member.email };
    next();
  };
  server = createApp({ identify: identifyFixture }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) await mongoose.connection.dropDatabase();
  } finally {
    await disconnectDatabase();
  }
});

async function request(path, { user, method = 'GET', body, status = 200 } = {}) {
  const headers = user ? { 'X-Demo-User': user } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
  const result = await response.json();
  assert.equal(response.status, status, `${method} ${path} returned ${JSON.stringify(result)}`);
  return result;
}

test('scoped access approval and revocation, SAP import, and published revisions', async () => {
  await request('/health');
  await request('/products', { status: 401 });
  await request('/products', { user: 'owner', status: 403 });
  const { products } = await request('/products', { user: 'qc' });
  assert.equal(products.length, 12);
  assert.equal(products[0]._id, '001');
  const organization = await request('/organization', { user: 'supa-operator' });
  assert.deepEqual(organization.plants.map(plant => plant._id), ['SUPA-01']);
  await request('/runs/RUN-1042', { user: 'supa-operator', status: 404 });
  const importBody = { products: [{ sapCode: '001', name: 'Different', customer: 'New' }, { sapCode: '013', name: 'Insert', customer: 'Demo' }, { sapCode: 14 }] };
  const imports = await request('/products/import', { method: 'POST', user: 'qc', body: importBody });
  assert.deepEqual(imports.results.map(row => row.status), ['conflict', 'created', 'error']);
  const retry = await request('/products/import', { method: 'POST', user: 'qc', body: importBody });
  assert.equal(retry.results[1].status, 'unchanged');
  const membership = await Member.create({ _id: 'trainee', email: 'trainee@pg.example', role: 'operator', plants: ['PGTL'], status: 'pending', verifiedAt: new Date() });
  await request('/products', { user: 'trainee', status: 403 });
  const approved = await request('/access/requests/trainee', { method: 'PATCH', user: 'admin', body: { decision: 'approve', version: membership.version } });
  assert.equal(approved.status, 'active');
  await request('/products', { user: 'trainee' });
  await request('/access/requests/trainee', { method: 'PATCH', user: 'admin', body: { decision: 'revoke', version: approved.version } });
  await request('/products', { user: 'trainee', status: 403 });

  const draft = await request('/revisions', { method: 'POST', user: 'qc', status: 201, body: {
    sapCode: '001', machineId: 'PGTL-M2', revision: '04', lowerLimit: 10, upperLimit: 20,
    sourceReference: 'SOURCE-04', standardReference: 'PQC-04', parameterReference: 'PPS-04',
    parameterSummary: 'Demo parameters', effectiveAt: '2026-12-07T00:00:00+05:30',
  } });
  await request(`/revisions/${draft._id}/publish`, { method: 'POST', user: 'qc', status: 403, body: { version: draft.version } });
  await request(`/revisions/${draft._id}/publish`, { method: 'POST', user: 'qa', body: { version: draft.version } });
  const seeded = await request('/runs/RUN-1042', { user: 'operator' });
  assert.equal(seeded.lowerLimit, 61.7, 'Previously selected revision stays pinned');
});

test('overnight slots, duplicate run requests, QA holds, and four approval stages', async () => {
  const window = shiftWindow({ shifts: [{ code: 'C', start: '22:00', durationMinutes: 480 }] }, 'C', '2026-12-07');
  assert.deepEqual(makeSchedule(window.start, window.end).map(task => task.dueAt.toISOString()), [
    '2026-12-07T16:30:00.000Z', '2026-12-07T18:30:00.000Z', '2026-12-07T20:30:00.000Z',
    '2026-12-07T22:30:00.000Z', '2026-12-08T00:30:00.000Z',
  ]);
  const input = { runCode: 'RUN-RETRY', sapCode: '001', machineId: 'PGTL-M2', lot: 'LOT-RETRY', shift: 'C',
    productionDate: '2026-12-06', startsAt: '2026-12-06T22:00:00+05:30', endsAt: '2026-12-07T06:00:00+05:30' };
  await request('/runs', { method: 'POST', user: 'supervisor', body: input, status: 201 });
  await request('/runs', { method: 'POST', user: 'supervisor', body: input });
  await request('/runs', { method: 'POST', user: 'supervisor', body: { ...input, lot: 'OTHER' }, status: 409 });

  let run = await request('/runs/RUN-1042', { user: 'operator' });
  const path = '/runs/RUN-1042';
  const read = (index, dimension = 61.95, status = 200) => request(`${path}/tasks/${index}/readings`, {
    method: 'POST', user: 'operator', status, body: { dimension, appearance: 'pass', version: run.version },
  });
  const qa = index => request(`${path}/tasks/${index}/qa-decision`, { method: 'POST', user: 'qa', body: { decision: 'approve', version: run.version } });
  await read(1, 61.95, 409);
  run = await read(0);
  run = await qa(0);
  run = await read(1, 62.5);
  assert.equal(run.tasks[1].status, 'hold');
  run = await read(1);
  assert.equal(run.tasks[1].status, 'awaiting-qa');
  run = await qa(1);
  for (const index of [2, 3, 4]) run = await read(index);

  const batch = await request('/batches', { method: 'POST', user: 'supervisor', status: 202,
    body: { plantId: 'PGTL', shift: 'A', productionDate: '2026-12-07' } });
  assert.equal(await processNextBatch(), true);
  assert.equal((await Batch.findById(batch._id)).status, 'routed');
  run = await request(path, { user: 'qa' });
  const decisions = (user, decision = 'approve', status = 200) => request(`${path}/decision`, { method: 'POST', user, status,
    body: { packetNumber: run.packets.at(-1).number, version: run.version, decision, reason: 'Correct the inspection remarks.' } });
  assert.equal((await request('/approvals/mine', { user: 'qa' })).runs.length, 1);
  await decisions('process', 'approve', 403);
  run = await decisions('qa', 'return');
  assert.equal(run.packets[0].status, 'returned');
  run = await read(4);
  run = await request(`${path}/submit`, { method: 'POST', user: 'supervisor', body: { version: run.version } });
  for (const reviewer of ['qa', 'process', 'production', 'tooling']) run = await decisions(reviewer);
  assert.equal(run.status, 'approved');
  assert.equal(run.packets[1].decisions.length, 4);
  assert.equal(run.tasks[1].readings.length, 2);
});

test('150-run shift reconciles routing, holds incomplete evidence, and retries without duplicate packets', async () => {
  const sample = await Run.findById('RUN-1042').lean();
  const day = '2026-12-05';
  const { start, end } = shiftWindow({ shifts: [{ code: 'A', start: '06:00', durationMinutes: 480 }] }, 'A', day);
  const tasks = makeSchedule(start, end).map((task, index) => ({ ...task, status: 'complete', readings: sample.tasks[index].readings }));
  await Run.insertMany(Array.from({ length: 150 }, (_, index) => ({
    _id: `VOLUME-${String(index).padStart(3, '0')}`, sapCode: sample.sapCode, machineId: sample.machineId,
    plantId: 'PGTL', shift: 'A', productionDate: day, lot: `L-${index}`, startsAt: start, endsAt: end,
    revisionId: sample.revisionId, lowerLimit: sample.lowerLimit, upperLimit: sample.upperLimit,
    tasks: index === 149 ? makeSchedule(start, end) : tasks,
  })));
  const batch = await request('/batches', { method: 'POST', user: 'supervisor', status: 202,
    body: { plantId: 'PGTL', shift: 'A', productionDate: day } });
  await Batch.updateOne({ _id: batch._id }, { $set: { status: 'processing', leaseId: 'expired-worker', leaseUntil: new Date(0) } });
  assert.equal(await processNextBatch(), true);
  let result = await Batch.findById(batch._id).lean();
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.runs.filter(row => row.status === 'routed').length, 149);
  assert.equal(result.runs.filter(row => row.status === 'held').length, 1);
  await Run.updateOne({ _id: 'VOLUME-149' }, { $set: { tasks } });
  await request(`/batches/${batch._id}/retry`, { method: 'POST', user: 'supervisor', status: 202 });
  assert.equal(await processNextBatch(), true);
  result = await Batch.findById(batch._id).lean();
  assert.equal(result.status, 'routed');
  assert.equal(result.runs.filter(row => row.status === 'routed').length, 150);
  assert.equal(await Run.countDocuments({ productionDate: day, 'packets.0': { $exists: true }, 'packets.1': { $exists: false } }), 150);
});

test('company email, private invitations, approval, sessions, and password recovery', async () => {
  const auth = loadAuthConfig({});
  const mailbox = new Map();
  const deliver = async ({ email, code }) => mailbox.set(email, code);
  const secured = createApp({ auth, deliver }).listen(0, '127.0.0.1');
  await once(secured, 'listening');
  const url = `http://127.0.0.1:${secured.address().port}/api/v1`;
  const password = 'Integration only test passphrase';
  const changedPassword = 'Password reset only test passphrase';
  const employee = 'new-operator@pg.example';

  async function send(path, { body, status = 200, cookie, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(url + path, {
      method,
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...headers },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${path} returned ${JSON.stringify(data)}`);
    return { ...data, cookie: response.headers.get('set-cookie') };
  }

  const account = async email => send('/auth/activate', { body: { code: mailbox.get(email), password } });
  const login = async (email, pass = password) => {
    const result = await send('/auth/login', { body: { email, password: pass } });
    assert.match(result.cookie, /HttpOnly/);
    assert.match(result.cookie, /SameSite=Strict/);
    return result.cookie.split(';')[0];
  };

  try {
    await send('/runs', { headers: { 'X-Demo-User': 'operator' }, status: 401 });
    const signup = { email: employee, name: 'New operator', role: 'operator', plantId: 'PGTL' };
    await send('/auth/signup', { body: { ...signup, email: 'operator@pg.example.invalid' }, status: 400 });
    await send('/auth/signup', { body: { ...signup, role: 'superadmin' }, status: 400 });
    await send('/auth/signup', { body: signup, headers: { Origin: 'http://localhost:9001' }, status: 403 });
    await send('/auth/signup', { body: signup, status: 202 });
    await send('/auth/login', { body: { email: employee, password }, status: 401 });
    const activated = await account(employee);
    assert.equal(activated.member.status, 'pending');
    await send('/auth/activate', { body: { code: mailbox.get(employee), password }, status: 400 });
    const operator = await login(employee);
    await send('/runs', { cookie: operator, status: 403 });

    const ownerEmail = 'provisioned-owner@pg.example';
    const adminEmail = 'invited-admin@pg.example';
    await invitePrivileged({ email: ownerEmail, name: 'Owner' }, 'technical-owner', 'local-provisioning', auth, deliver);
    assert.equal((await account(ownerEmail)).member.status, 'active');
    const owner = await login(ownerEmail);
    await send('/runs', { cookie: owner, status: 403 });
    await send('/access/requests', { cookie: owner, status: 403 });
    await send('/access/invitations', { cookie: operator, body: { email: adminEmail, name: 'Admin' }, status: 403 });
    await send('/access/invitations', { cookie: owner, body: { email: adminEmail, name: 'Admin' }, status: 202 });
    assert.equal((await account(adminEmail)).member.role, 'superadmin');
    const admin = await login(adminEmail);
    const pending = await Member.findOne({ email: employee }).lean();
    const approved = await send(`/access/requests/${pending._id}`, { method: 'PATCH', cookie: admin, body: { decision: 'approve', version: pending.version } });
    assert.equal(approved.status, 'active');
    await send('/runs/RUN-1042', { cookie: operator });
    const list = await send('/access/members', { cookie: admin });
    assert.ok(list.members.every(member => !Object.hasOwn(member, 'credentials')));

    await send('/auth/forgot-password', { body: { email: employee }, status: 202 });
    const reset = { code: mailbox.get(employee), password: changedPassword };
    await send('/auth/reset-password', { body: reset });
    await send('/auth/reset-password', { body: reset, status: 400 });
    await send('/runs', { cookie: operator, status: 401 });
    await send('/auth/login', { body: { email: employee, password }, status: 401 });
    const renewed = await login(employee, changedPassword);
    await send('/runs', { cookie: renewed });
    const current = await Member.findOne({ email: employee }).lean();
    await send(`/access/requests/${pending._id}`, { method: 'PATCH', cookie: admin, body: { decision: 'revoke', version: current.version } });
    await send('/runs', { cookie: renewed, status: 403 });
    await send('/auth/logout', { cookie: renewed, body: {} });
    await send('/runs', { cookie: renewed, status: 401 });
  } finally {
    await new Promise(resolve => secured.close(resolve));
  }
});
