// A file written by another (often newer) version: what this version cannot read, or reads only in part, goes back unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AltitudeStore } from './helpers.mjs';

const { parseRemote, serialize } = AltitudeStore._internals;
const s19 = 'x'.repeat(19000), huge = { a: s19, b: s19, c: s19, e: s19 };   // about 76 KB: over the 64 KB a document may hold here
const ev = (over = {}) => ({ track: 'career', date: '2019-03', type: 'promotion', title: 'Promoted', score: 3, story: '', reflection: '', lesson: '', people: '', createdAt: 1, ...over });
const file = docs => JSON.stringify({ format: 'altitude-data', version: 1, updatedAt: '2026-01-01T00:00:00.000Z', docs, deleted: { 'events/gone': 7, 'newkind/gone': 8 } });

test('entries this version cannot read are written back exactly as they came', () => {
  const big = { u: 5, d: huge };
  const longer = { u: 6, d: ev({ extra: 'y'.repeat(25000) }) };              // read, but a field would be cut short
  const odd = { u: 9, d: { a: 1 }, z: 'kept' };
  const remote = parseRemote(file({ 'events/ok': { u: 3, d: ev() }, 'notes/big': big, 'events/longer': longer, 'Strange/x': odd, '../bad': { u: 1, d: {} } }));
  assert.ok(remote.entries['events/ok'] && remote.entries['events/longer'] && !remote.entries['notes/big']);
  const out = JSON.parse(serialize(remote.entries, remote.extra, 1e12, remote));
  assert.deepEqual(out.docs['notes/big'], big);
  assert.deepEqual(out.docs['events/longer'], longer);
  assert.equal(out.docs['../bad'], undefined);                              // not a key that is safe to write back
  assert.equal(out.deleted['events/gone'], 7);
  assert.equal(out.deleted['newkind/gone'], 8);
});

test('an entry edited here is written as this version has it, and a newer unread write is never replaced', () => {
  const remote = parseRemote(file({ 'events/longer': { u: 6, d: ev({ extra: 'y'.repeat(25000) }) }, 'notes/big': { u: 50, d: huge } }));
  const mine = Object.assign({}, remote.entries, { 'events/longer': { u: 10, d: ev({ title: 'Edited here' }) }, 'notes/big': { u: 20, d: ev({ title: 'Older edit here' }) } });
  const out = JSON.parse(serialize(mine, {}, 1e12, remote));
  assert.equal(out.docs['events/longer'].d.title, 'Edited here');
  assert.equal(out.docs['notes/big'].u, 50);
  assert.equal(out.docs['notes/big'].d.c.length, 19000);
});

test('with no file read (a first push), serialize works as before', () => {
  const out = JSON.parse(serialize({ 'events/a': { u: 2, d: ev() }, 'events/b': { u: 3, x: 1 } }, {}, 1e12));
  assert.deepEqual(Object.keys(out.docs), ['events/a']);
  assert.equal(out.deleted['events/b'], 3);
});
