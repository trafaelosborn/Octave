import { describe, expect, it } from 'vitest';
import { allDecisionIds, buildDiffHunks, hunkDecisionIds, materializeLineRevision, selectedLineRanges } from '../app/lib/diff.js';

describe('individual line revision decisions', () => {
  it('accepts just one of several adjacent replacements, preserving relative ordering', () => {
    const before = 'start\nold A\nold B\nend\n';
    const after = 'start\nnew A\nnew B\nend\n';
    const hunks = buildDiffHunks(before, after);
    expect(hunks).toHaveLength(1);
    expect(hunkDecisionIds(hunks[0]!)).toEqual(['remove-2','add-2','remove-3','add-3']);
    expect(materializeLineRevision(before, after, hunks, new Set(['remove-2','add-2']))).toBe('start\nnew A\nold B\nend\n');
    expect(materializeLineRevision(before, after, hunks, new Set(['remove-3','add-3']))).toBe('start\nold A\nnew B\nend\n');
  });

  it('accepts removals and insertions independently, retaining rejected old lines', () => {
    const before = 'old\nkeep\n';
    const after = 'new\nkeep\n';
    const hunks = buildDiffHunks(before, after);
    expect(materializeLineRevision(before, after, hunks, new Set(['add-1']))).toBe('old\nnew\nkeep\n');
    expect(materializeLineRevision(before, after, hunks, new Set(['remove-1']))).toBe('keep\n');
  });

  it('retains mixed line endings, blank lines, Unicode and EOF for selected changes', () => {
    const before = 'α\r\nold\n\r\nlast';
    const after = 'α\r\nnew\r\n\r\nlast\n';
    const hunks = buildDiffHunks(before, after);
    expect(materializeLineRevision(before, after, hunks, new Set(['remove-2','add-2']))).toBe('α\r\nnew\r\n\r\nlast');
    expect(materializeLineRevision(before, after, hunks, new Set(allDecisionIds(hunks)))).toBe(after);
    expect(materializeLineRevision(before, after, hunks, new Set())).toBe(before);
  });

  it('handles empty documents, pure insertions, deletions, and line-ending-only changes', () => {
    for (const [before, after] of [['','x\n'],['x\n',''],['x','x\n'],['x\r\n','x\n'],['\n','\n\n'],['a\nb','a\n\nb']]) {
      const hunks = buildDiffHunks(before!, after!);
      expect(allDecisionIds(hunks).length).toBeGreaterThan(0);
      expect(materializeLineRevision(before!, after!, hunks, new Set(allDecisionIds(hunks)))).toBe(after);
      expect(materializeLineRevision(before!, after!, hunks, new Set())).toBe(before);
    }
  });

  it('inserts a boundary when keeping an unterminated line and adding another line', () => {
    const before = 'old', after = 'new\nnext';
    const hunks = buildDiffHunks(before, after);
    expect(materializeLineRevision(before, after, hunks, new Set(['add-2']))).toBe('old\nnext');
  });

  it('retains distant unchanged lines in large manuscripts instead of replacing whole files', () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `line ${i}\n`);
    const before = lines.join('');
    lines[100] = 'first changed\n'; lines[3800] = 'second changed\n';
    const after = lines.join('');
    const hunks = buildDiffHunks(before, after);
    expect(hunks).toHaveLength(2);
    expect(allDecisionIds(hunks)).toHaveLength(4);
    const first = materializeLineRevision(before, after, hunks, new Set(hunkDecisionIds(hunks[0]!)));
    expect(first).toBe(before.replace('line 100\n','first changed\n'));
    expect(buildDiffHunks(before, before)).toEqual([]);
  });

  it('compacts exact accepted old/new line coordinates into ranges', () => {
    const hunks = buildDiffHunks('a\nb\nc\nd\n', 'A\nB\nC\nD\n');
    expect(selectedLineRanges(hunks, new Set(['remove-1','remove-2','remove-4','add-2','add-3']))).toEqual([
      {kind:'remove',start:1,end:2}, {kind:'remove',start:4,end:4}, {kind:'add',start:2,end:3},
    ]);
  });

  it('all/reject invariants hold over many repeat-heavy input combinations', () => {
    let seed = 31;
    function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; }
    for (let i = 0; i < 150; i++) {
      const make = () => Array.from({length: random()%20}, () => ['a\n','b\r\n','\n','β\n','c'][random()%5]).join('');
      const before = make(), after = make(), hunks = buildDiffHunks(before, after);
      expect(materializeLineRevision(before, after, hunks, new Set(allDecisionIds(hunks)))).toBe(after);
      expect(materializeLineRevision(before, after, hunks, new Set())).toBe(before);
      const ids = allDecisionIds(hunks);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
