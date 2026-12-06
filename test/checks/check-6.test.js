import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newApp, errCode, candidatesOf, requestBody, decisionOf, storeList } from './_app.js';

test('check 6: ambiguous local time refused until clarified', async () => {
  const { app, call } = newApp();
  const countA = () => storeList(app.store.requests.list('A', {})).length;
  const rowsBefore = countA();

  const create = await call('staff-a', 'POST', '/requests', { location: 'A2', local_time: '2026-11-01 01:30' });
  assert.equal(create.status, 422);
  assert.equal(errCode(create.body), 'ambiguous_local_time');
  const cands = candidatesOf(create.body).map(({ offset, utc }) => ({ offset, utc }));
  cands.sort((a, b) => a.utc.localeCompare(b.utc));
  assert.deepEqual(cands, [
    { offset: '-04:00', utc: '2026-11-01T05:30:00.000Z' },
    { offset: '-05:00', utc: '2026-11-01T06:30:00.000Z' },
  ]);
  assert.equal(countA(), rowsBefore, 'refused create stores nothing');

  const early = await call('manager-a2', 'POST', '/requests/A-101/approve');
  assert.equal(early.status, 409);
  assert.equal(errCode(early.body), 'time_unresolved');
  assert.equal(app.store.requests.get('A', 'A-101').status, 'pending');

  const clarify = await call('staff-a', 'POST', '/requests/A-101/clarify', { offset: '-05:00' });
  assert.equal(clarify.status, 200);
  const clarified = requestBody(clarify.body);
  assert.equal(clarified.utc, '2026-11-01T06:30:00.000Z');
  assert.equal(clarified.offset, '-05:00');
  assert.equal(clarified.zone, 'America/New_York');
  assert.equal(clarified.local_time, '2026-11-01 01:30');
  assert.equal(clarified.time_status, 'resolved');

  const approve = await call('manager-a2', 'POST', '/requests/A-101/approve');
  assert.equal(approve.status, 200);
  assert.equal(approve.body.repeated, false);
  assert.equal(decisionOf(approve.body).request.status, 'approved');
});
