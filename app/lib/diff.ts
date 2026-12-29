export interface DiffRow {
  kind: 'same' | 'add' | 'remove' | 'omit';
  beforeLine?: number;
  afterLine?: number;
  text: string;
  ending?: 'LF' | 'CRLF' | 'EOF';
  decisionId?: string;
}
export interface DiffHunk {
  id: string;
  beforeChangeStart: number;
  beforeChangeEnd: number;
  afterChangeStart: number;
  afterChangeEnd: number;
  rows: DiffRow[];
  added: number;
  removed: number;
}
interface DiffOperation {
  kind: 'same' | 'add' | 'remove';
  beforeLine?: number;
  afterLine?: number;
  raw: string;
}
export interface SelectedLineRange {
  kind: 'add' | 'remove';
  start: number;
  end: number;
}

const MAX_LCS_CELLS = 500_000;

/** Retain line terminators, including the distinction between EOF and a trailing newline. */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function toRow(operation: DiffOperation): DiffRow {
  const { kind, beforeLine, afterLine, raw } = operation;
  const row: DiffRow = {
    kind, text: raw.replace(/\r?\n$/, ''),
    ending: raw.endsWith('\r\n') ? 'CRLF' : raw.endsWith('\n') ? 'LF' : 'EOF',
  };
  if (beforeLine !== undefined) row.beforeLine = beforeLine + 1;
  if (afterLine !== undefined) row.afterLine = afterLine + 1;
  if (kind !== 'same') row.decisionId = kind + '-' + (kind === 'add' ? row.afterLine : row.beforeLine);
  return row;
}

export function buildDiffHunks(before: string, after: string): DiffHunk[] {
  const operations = buildDiffOperations(splitLines(before), splitLines(after));
  const groups: Array<{ displayStart: number; displayEnd: number; changeStart: number; changeEnd: number }> = [];
  const beforePositions = new Uint32Array(operations.length + 1);
  const afterPositions = new Uint32Array(operations.length + 1);
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i]!;
    beforePositions[i + 1] = beforePositions[i]! + (op.kind === 'add' ? 0 : 1);
    afterPositions[i + 1] = afterPositions[i]! + (op.kind === 'remove' ? 0 : 1);
    if (op.kind === 'same') continue;
    const displayStart = Math.max(0, i - 4);
    const displayEnd = Math.min(operations.length, i + 5);
    const previous = groups.at(-1);
    if (previous && displayStart <= previous.displayEnd) {
      previous.displayEnd = displayEnd;
      previous.changeEnd = i + 1;
    } else groups.push({ displayStart, displayEnd, changeStart: i, changeEnd: i + 1 });
  }
  return groups.map((group, index) => {
    const changed = operations.slice(group.changeStart, group.changeEnd);
    const rows = operations.slice(group.displayStart, group.displayEnd).map(toRow);
    if (group.displayStart > 0) rows.unshift({ kind: 'omit', text: `${group.displayStart} earlier rows hidden` });
    if (group.displayEnd < operations.length) rows.push({ kind: 'omit', text: `${operations.length - group.displayEnd} later rows hidden` });
    const beforeChangeStart = beforePositions[group.changeStart]!;
    const afterChangeStart = afterPositions[group.changeStart]!;
    return {
      id: `hunk-${index}-${beforeChangeStart}-${afterChangeStart}`,
      beforeChangeStart, beforeChangeEnd: beforePositions[group.changeEnd]!,
      afterChangeStart, afterChangeEnd: afterPositions[group.changeEnd]!,
      rows,
      added: changed.filter((op) => op.kind === 'add').length,
      removed: changed.filter((op) => op.kind === 'remove').length,
    };
  });
}

export function hunkDecisionIds(hunk: DiffHunk): string[] {
  return hunk.rows.flatMap((row) => row.decisionId ? [row.decisionId] : []);
}

export function allDecisionIds(hunks: DiffHunk[]): string[] {
  return hunks.flatMap(hunkDecisionIds);
}

/** Compact exact selected line coordinates for immutable revision attribution. */
export function selectedLineRanges(hunks: DiffHunk[], included: ReadonlySet<string>): SelectedLineRange[] {
  const ranges: SelectedLineRange[] = [];
  for (const kind of ['remove', 'add'] as const) {
    const numbers = hunks.flatMap((hunk) => hunk.rows
      .filter((row) => row.kind === kind && row.decisionId && included.has(row.decisionId))
      .map((row) => kind === 'add' ? row.afterLine! : row.beforeLine!));
    for (const n of numbers) {
      const prev = ranges.at(-1);
      if (prev?.kind === kind && n === prev.end + 1) prev.end = n;
      else ranges.push({ kind, start: n, end: n });
    }
  }
  return ranges;
}

/** Materialize only explicitly selected insertion/deletion operations. */
export function materializeLineRevision(before: string, after: string, hunks: DiffHunk[], included: ReadonlySet<string>): string {
  const ids = allDecisionIds(hunks);
  if (!ids.some((id) => included.has(id))) return before;
  if (ids.every((id) => included.has(id))) return after;
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  const result: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    for (let i = cursor; i < hunk.beforeChangeStart; i++) result.push(beforeLines[i]!);
    for (const row of hunk.rows) {
      if (row.kind === 'remove' && row.beforeLine !== undefined && !included.has(row.decisionId!)) {
        result.push(beforeLines[row.beforeLine - 1]!);
      } else if (row.kind === 'add' && row.afterLine !== undefined && included.has(row.decisionId!)) {
        result.push(afterLines[row.afterLine - 1]!);
      } else if (row.kind === 'same' && row.beforeLine !== undefined &&
        row.beforeLine > hunk.beforeChangeStart && row.beforeLine <= hunk.beforeChangeEnd) {
        result.push(beforeLines[row.beforeLine - 1]!);
      }
    }
    cursor = hunk.beforeChangeEnd;
  }
  for (let i = cursor; i < beforeLines.length; i++) result.push(beforeLines[i]!);
  // If a retained EOF line now precedes an accepted insertion, it needs a separator.
  // Otherwise preserve every retained/inserted line's actual terminator.
  const separator = before.includes('\r\n') && !before.replace(/\r\n/g, '').includes('\n') ? '\r\n' : '\n';
  return result.map((line, index) => index < result.length - 1 && !line.endsWith('\n') ? line + separator : line).join('');
}

/** Backward-compatible hunk selection API. */
export function materializeRevision(before: string, after: string, hunks: DiffHunk[], includedHunks: ReadonlySet<string>): string {
  return materializeLineRevision(before, after, hunks, new Set(hunks.filter((hunk) => includedHunks.has(hunk.id)).flatMap(hunkDecisionIds)));
}

function buildDiffOperations(before: string[], after: string[]): DiffOperation[] {
  const result: DiffOperation[] = [];
  const same = (i: number, j: number) => result.push({ kind: 'same', beforeLine: i, afterLine: j, raw: before[i]! });
  const remove = (i: number) => result.push({ kind: 'remove', beforeLine: i, raw: before[i]! });
  const add = (j: number) => result.push({ kind: 'add', afterLine: j, raw: after[j]! });
  // Bound the total LCS work; retain matching prefix, suffix and unique anchors even
  // on documents thousands of lines long. Unanchored large regions are explicit replacements.
  let budget = 4_000_000;
  function range(a: number, ae: number, b: number, be: number, allowAnchors: boolean): void {
    while (a < ae && b < be && before[a] === after[b]) same(a++, b++);
    let tail = 0;
    while (a < ae - tail && b < be - tail && before[ae - tail - 1] === after[be - tail - 1]) tail++;
    const x = ae - tail, y = be - tail;
    const n = x - a, m = y - b;
    if (!n) { for (let j = b; j < y; j++) add(j); }
    else if (!m) { for (let i = a; i < x; i++) remove(i); }
    else if (n * m <= MAX_LCS_CELLS && n * m <= budget) {
      budget -= n * m;
      const width = m + 1;
      const table = new Uint32Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = before[a + i] === after[b + j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (before[a + i] === after[b + j]) same(a + i++, b + j++);
        else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) remove(a + i++);
        else add(b + j++);
      }
      while (i < n) remove(a + i++);
      while (j < m) add(b + j++);
    } else {
      const anchors = allowAnchors ? uniqueAnchors(before, after, a, x, b, y) : [];
      if (anchors.length) {
        let i = a, j = b;
        for (const [u, v] of anchors) {
          range(i, u, j, v, false);
          same(u, v);
          i = u + 1; j = v + 1;
        }
        range(i, x, j, y, false);
      } else {
        for (let i = a; i < x; i++) remove(i);
        for (let j = b; j < y; j++) add(j);
      }
    }
    for (let i = 0; i < tail; i++) same(x + i, y + i);
  }
  range(0, before.length, 0, after.length, true);
  // Pair contiguous old/new lines by position. This preserves the intuitive
  // order when accepting only the first of several adjacent replacements.
  const paired: DiffOperation[] = [];
  for (let i = 0; i < result.length;) {
    if (result[i]!.kind === 'same') { paired.push(result[i++]!); continue; }
    const old: DiffOperation[] = [], next: DiffOperation[] = [];
    while (i < result.length && result[i]!.kind !== 'same') {
      const op = result[i++]!;
      (op.kind === 'remove' ? old : next).push(op);
    }
    for (let j = 0; j < Math.max(old.length, next.length); j++) {
      if (old[j]) paired.push(old[j]!);
      if (next[j]) paired.push(next[j]!);
    }
  }
  return paired;
}

/** Patience-diff anchors: unique matching lines in a longest increasing sequence. */
function uniqueAnchors(a: string[], b: string[], start: number, end: number, otherStart: number, otherEnd: number): Array<[number, number]> {
  const unique = (lines: string[], lo: number, hi: number) => {
    const map = new Map<string, number>();
    for (let i = lo; i < hi; i++) map.set(lines[i]!, map.has(lines[i]!) ? -1 : i);
    return map;
  };
  const left = unique(a, start, end), right = unique(b, otherStart, otherEnd);
  const pairs: Array<[number, number]> = [];
  for (let i = start; i < end; i++) {
    const value = a[i]!, j = right.get(value);
    if (left.get(value) === i && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  const tails: number[] = [], prev = new Int32Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    let low = 0, high = tails.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (pairs[tails[mid]!]![1] < pairs[i]![1]) low = mid + 1;
      else high = mid;
    }
    if (low > 0) prev[i] = tails[low - 1]!;
    tails[low] = i;
  }
  const anchors: Array<[number, number]> = [];
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]!) anchors.push(pairs[i]!);
  return anchors.reverse();
}
