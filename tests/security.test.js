import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, verifySession, verifyMetaSignature } from '../src/security.ts';
import { createHmac, webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

test('session cookie signature validates and rejects tampering', async () => {
  const token = await createSession('admin@example.com', 'a-long-test-secret');
  assert.equal(await verifySession(token, 'a-long-test-secret'), true);
  assert.equal(await verifySession(token, 'wrong-secret'), false);
  assert.equal(await verifySession(token + 'x', 'a-long-test-secret'), false);
});

test('Meta webhook signature validates exact raw body', async () => {
  const body = '{"object":"page"}';
  const secret = 'test-app-secret';
  const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(await verifyMetaSignature(body, sig, secret), true);
  assert.equal(await verifyMetaSignature(body + ' ', sig, secret), false);
  assert.equal(await verifyMetaSignature(body, null, secret), false);
});
