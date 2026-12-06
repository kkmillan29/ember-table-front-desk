import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../../../src/errors.js';

test('HttpError carries status, code and message', () => {
  const err = new HttpError(404, 'not_found', 'request not found');
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'HttpError');
  assert.equal(err.status, 404);
  assert.equal(err.code, 'not_found');
  assert.equal(err.message, 'request not found');
});

test('HttpError message defaults to code', () => {
  assert.equal(new HttpError(409, 'conflict').message, 'conflict');
});
