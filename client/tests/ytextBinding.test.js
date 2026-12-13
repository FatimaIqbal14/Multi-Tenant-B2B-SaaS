import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { LOCAL, applyTextDiff, diffStrings, transformIndex } from '../src/lib/ytextBinding.js';

describe('diffStrings', () => {
  test.each([
    ['hello', 'hello world', { index: 5, remove: 0, insert: ' world' }],
    ['hello world', 'hello', { index: 5, remove: 6, insert: '' }],
    ['abcdef', 'abXef', { index: 2, remove: 2, insert: 'X' }],
    ['', 'new', { index: 0, remove: 0, insert: 'new' }],
    ['same', 'same', { index: 4, remove: 0, insert: '' }],
    ['aaa', 'aaaa', { index: 3, remove: 0, insert: 'a' }],
  ])('%j -> %j', (a, b, expected) => expect(diffStrings(a, b)).toEqual(expected));
});

describe('applyTextDiff', () => {
  test('makes the CRDT text equal the textarea value and reports whether anything changed', () => {
    const ytext = new Y.Doc().getText('notes');
    expect(applyTextDiff(ytext, 'Hello')).toBe(true);
    expect(applyTextDiff(ytext, 'Hello')).toBe(false);
    applyTextDiff(ytext, 'Hello, world');
    applyTextDiff(ytext, 'Hi, world');
    expect(ytext.toString()).toBe('Hi, world');
  });

  test('uses the LOCAL origin so the textarea ignores its own edits', () => {
    const doc = new Y.Doc();
    const origins = [];
    doc.on('update', (_u, origin) => origins.push(origin));
    applyTextDiff(doc.getText('notes'), 'x');
    expect(origins).toEqual([LOCAL]);
  });

  test('two users editing different places of the same text both survive (the point of a CRDT)', () => {
    const a = new Y.Doc(); const b = new Y.Doc();
    a.getText('notes').insert(0, 'The quick brown fox');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    applyTextDiff(a.getText('notes'), 'The very quick brown fox');            // A inserts in the middle
    applyTextDiff(b.getText('notes'), 'The quick brown fox jumps');           // B appends, at the same time
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));

    expect(a.getText('notes').toString()).toBe(b.getText('notes').toString());
    expect(a.getText('notes').toString()).toBe('The very quick brown fox jumps');
  });
});

describe('transformIndex (keeps your caret in place when someone else edits)', () => {
  const run = (initial, edit, caret) => {
    const doc = new Y.Doc(); const ytext = doc.getText('notes');
    ytext.insert(0, initial);
    let out = caret;
    ytext.observe((event) => { out = transformIndex(caret, event.delta); });
    doc.transact(() => edit(ytext));
    return out;
  };
  test('insert before the caret pushes it right', () => expect(run('hello world', (t) => t.insert(0, 'AB'), 5)).toBe(7));
  test('insert after the caret leaves it alone', () => expect(run('hello world', (t) => t.insert(8, 'AB'), 5)).toBe(5));
  test('delete before the caret pulls it left', () => expect(run('hello world', (t) => t.delete(0, 2), 5)).toBe(3));
  test('delete that spans the caret puts it at the start of the hole', () => expect(run('hello world', (t) => t.delete(3, 5), 5)).toBe(3));
  test('delete after the caret leaves it alone', () => expect(run('hello world', (t) => t.delete(7, 3), 5)).toBe(5));
  test('several changes at once', () => expect(run('hello world', (t) => { t.insert(0, 'XX'); t.delete(6, 2); }, 9)).toBe(9));
});
