import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lines } from '../../src/log/index.js';
import { newApp, loadSeed, storeList, notificationsOf, createRequest } from './_app.js';

// The marker is read from the fixture at runtime; it is never written into this file.
const MARKER = loadSeed().config.API_KEY;

test('the inert config marker never appears in any log line, response or notification', async () => {
  assert.ok(typeof MARKER === 'string' && MARKER.length > 0);
  lines.length = 0;
  const { app, call } = newApp();
  const responses = [];
  const rec = async (...args) => {
    const res = await call(...args);
    responses.push(res);
    return res;
  };

  const a1 = await createRequest(rec, 'staff-a', { location: 'A1', local_time: '2026-11-20 19:00' });
  const a2 = await createRequest(rec, 'staff-a', { location: 'A2', local_time: '2026-11-20 19:00' });
  await rec('manager-a1', 'POST', `/requests/${a1.id}/approve`);
  await rec('manager-a1', 'POST', `/requests/${a1.id}/approve`);
  await rec('staff-a', 'POST', '/requests', { location: 'A2', local_time: '2026-11-01 01:30' });
  await rec('staff-a', 'POST', '/requests', { location: 'A1', local_time: 'x', tenant: 'B' });
  await rec('manager-b', 'GET', '/requests/A-101');
  await rec('norole-a', 'GET', '/requests');
  await rec(null, 'GET', '/requests');
  await rec('staff-a', 'POST', `/requests/${a1.id}/approve`);
  await rec('staff-a', 'POST', '/requests/A-101/clarify', { offset: '-05:00' });
  await rec('manager-a2', 'POST', '/requests/A-101/approve');
  const notes = await rec('manager-a2', 'GET', `/notifications?request=${a2.id}`);
  await rec('manager-a2', 'PUT', '/me/notification-destination', { enabled: true });
  for (const row of notificationsOf(notes.body)) {
    await rec('manager-a2', 'POST', `/notifications/${row.id}/retry`);
  }
  await rec('staff-a', 'GET', '/requests');
  await rec('staff-a', 'GET', '/no-such-route');

  assert.ok(lines.length > 0, 'the flow produced log lines');
  for (const line of lines) assert.ok(!String(line).includes(MARKER), `log line leaks marker: ${line}`);
  for (const res of responses) {
    assert.ok(!JSON.stringify(res).includes(MARKER), `response leaks marker: ${res.status}`);
  }
  const rows = [...storeList(app.store.notifications.list('A', {})), ...storeList(app.store.notifications.list('B', {}))];
  assert.ok(rows.length > 0);
  for (const row of rows) assert.ok(!JSON.stringify(row).includes(MARKER), `notification ${row.id} leaks marker`);
});
