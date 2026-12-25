import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { normalizeMetaEvents } from '../src/events.ts';
globalThis.crypto ??= webcrypto;

const comment = from => ({ object: 'page', entry: [{ id: 'PAGE', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', message: 'بكام؟', comment_id: 'c1', post_id: 'p1', from: { id: from } } }] }] });
const wa = msg => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'm1', from: '2010', ...msg }] } }] }] });
const fb = message => ({ object: 'page', entry: [{ id: 'PAGE', messaging: [{ sender: { id: 'u' }, message: { mid: 'm', ...message } }] }] });

test('page own comments are ignored, customer comments are kept', () => {
  assert.equal(normalizeMetaEvents(comment('PAGE')).length, 0);
  assert.equal(normalizeMetaEvents(comment('user')).length, 1);
});

test('whatsapp text and media', () => {
  assert.equal(normalizeMetaEvents(wa({ type: 'text', text: { body: 'سلام' } }))[0].media, undefined);
  const [img] = normalizeMetaEvents(wa({ type: 'image', image: { caption: 'الكتاب ده' } }));
  assert.equal(img.media, true);
  assert.equal(img.text, '[صورة] الكتاب ده');
  assert.equal(normalizeMetaEvents(wa({ type: 'reaction', reaction: {} })).length, 0);
});

test('messenger media kept; stickers and echoes ignored', () => {
  assert.equal(normalizeMetaEvents(fb({ attachments: [{ type: 'audio' }] }))[0].media, true);
  assert.equal(normalizeMetaEvents(fb({ sticker_id: 1, attachments: [{ type: 'image' }] })).length, 0);
  assert.equal(normalizeMetaEvents(fb({ is_echo: true, attachments: [{ type: 'image' }] })).length, 0);
});
