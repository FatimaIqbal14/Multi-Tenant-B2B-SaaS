// Glue between a plain <textarea> and a Yjs Y.Text (the CRDT that makes concurrent typing conflict-free).

/** Transaction origin for edits typed in THIS browser; the observer ignores them (the textarea already shows them). */
export const LOCAL = Symbol('local-edit');

/** The smallest edit that turns `a` into `b`: keep the common prefix and suffix, replace the middle. */
export function diffStrings(a, b) {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  return { index: start, remove: endA - start, insert: b.slice(start, endB) };
}

/** Make `ytext` equal `next` using a minimal delete + insert (so other people's concurrent edits elsewhere are untouched). */
export function applyTextDiff(ytext, next, origin = LOCAL) {
  const prev = ytext.toString();
  if (prev === next) return false;
  const { index, remove, insert } = diffStrings(prev, next);
  ytext.doc.transact(() => {
    if (remove) ytext.delete(index, remove);
    if (insert) ytext.insert(index, insert);
  }, origin);
  return true;
}

/**
 * Where does a caret that was at `index` end up after a REMOTE change (a Yjs delta)?
 * Text inserted before (or at) the caret pushes it right; text deleted before it pulls it left.
 */
export function transformIndex(index, delta) {
  let oldPos = 0;                                  // position in the text BEFORE the change
  let result = index;
  for (const op of delta) {
    if (op.retain != null) {
      oldPos += op.retain;
    } else if (op.insert != null) {
      if (oldPos <= index) result += typeof op.insert === 'string' ? op.insert.length : 1;
    } else if (op.delete != null) {
      if (index > oldPos) result -= Math.min(op.delete, index - oldPos);
      oldPos += op.delete;
    }
  }
  return result;
}
