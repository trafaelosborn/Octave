import { useEffect, useMemo, useRef, useState } from 'react';
import { allDecisionIds, hunkDecisionIds, materializeLineRevision, type DiffHunk, type DiffRow } from '../lib/diff';
import type { RevisionPreview } from '../lib/client-types';

export function RevisionPanel({
  revision, hunks, includedLines, busy, applyBlocked = false,
  onToggleLine, onToggleHunk, onIncludeAll, onExcludeAll, onApply, onDiscard,
}: {
  revision: RevisionPreview | null;
  hunks: DiffHunk[];
  includedLines: ReadonlySet<string>;
  busy: boolean;
  applyBlocked?: boolean;
  onToggleLine: (id: string) => void;
  onToggleHunk: (id: string) => void;
  onIncludeAll: () => void;
  onExcludeAll: () => void;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const [page, setPage] = useState(0);
  const [showSource, setShowSource] = useState(false);
  useEffect(() => { setPage(0); setShowSource(false); }, [revision]);
  const ids = useMemo(() => allDecisionIds(hunks), [hunks]);
  const preview = useMemo(() => revision && showSource
    ? materializeLineRevision(revision.before, revision.after, hunks, includedLines)
    : '', [revision, showSource, hunks, includedLines]);
  if (!revision) return (
    <div className="empty-pane review-empty">
      <div className="review-mark" aria-hidden="true">✓</div>
      <h3>No proposed changes</h3>
      <p>Ask Octave to propose an edit from the Chat view. Nothing is written until you review and apply it.</p>
    </div>
  );
  const acceptedAdds = ids.filter((id) => id.startsWith('add-') && includedLines.has(id)).length;
  const acceptedRemoves = ids.filter((id) => id.startsWith('remove-') && includedLines.has(id)).length;
  const total = acceptedAdds + acceptedRemoves;
  const pageSize = 15;
  const position = Math.min(page, Math.max(0, Math.ceil(hunks.length / pageSize) - 1));
  return (
    <div className="revision-panel">
      <header className="revision-header">
        <div>
          <p className="eyebrow">Review before writing</p>
          <h2>{revision.path}</h2>
          <p className="revision-instruction">“{revision.instruction}”</p>
        </div>
        <div className="revision-summary">
          <span className="diff-added">+{acceptedAdds}</span>
          <span className="diff-removed">−{acceptedRemoves}</span>
          <span>{total}/{ids.length} lines accepted</span>
        </div>
      </header>
      <div className="revision-toolbar line-revision-toolbar">
        <button className="text-button" disabled={busy} onClick={onIncludeAll}>Accept all</button>
        <button className="text-button" disabled={busy} onClick={onExcludeAll}>Reject all</button>
        <button className="text-button" onClick={() => setShowSource(!showSource)}>{showSource ? 'Hide result' : 'Preview result'}</button>
        <span className="toolbar-spacer" />
        <button className="button button-quiet" onClick={onDiscard} disabled={busy}>Discard proposal</button>
        <button className="button button-primary" onClick={onApply} disabled={busy || applyBlocked || !total}>
          {busy ? 'Applying…' : 'Apply selected changes'}
        </button>
      </div>
      <p className="history-notice">Checked + lines are inserted; checked − lines are removed. Uncheck either to reject just that change. TeX manuscripts compile automatically after applying.</p>
      {applyBlocked && <p className="history-notice">The manuscript has unsaved edits or a different saved version. Save or reload, then request a fresh proposal.</p>}
      {!ids.length && <p className="history-notice">The proposal contains no source changes.</p>}
      {showSource && <section className="revision-source-preview"><strong>Resulting source{preview.length > 60_000 ? ' (first 60,000 characters)' : ''}</strong><pre>{preview.slice(0, 60_000)}</pre></section>}
      <div className="hunk-list">
        {hunks.slice(position * pageSize, (position + 1) * pageSize).map((hunk, index) => (
          <DiffHunkCard key={hunk.id} hunk={hunk} index={position * pageSize + index}
            includedLines={includedLines} busy={busy}
            onToggle={() => onToggleHunk(hunk.id)} onToggleLine={onToggleLine} />
        ))}
      </div>
      {hunks.length > pageSize && <div className="history-pagination">
        <button className="text-button" disabled={position === 0} onClick={() => setPage(position - 1)}>Previous hunks</button>
        <span>{position + 1} / {Math.ceil(hunks.length / pageSize)}</span>
        <button className="text-button" disabled={(position + 1) * pageSize >= hunks.length} onClick={() => setPage(position + 1)}>Next hunks</button>
      </div>}
    </div>
  );
}

function DiffHunkCard({ hunk, index, includedLines, busy, onToggle, onToggleLine }: {
  hunk: DiffHunk; index: number; includedLines: ReadonlySet<string>; busy: boolean; onToggle: () => void; onToggleLine: (id: string) => void;
}) {
  const checkbox = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(0);
  const ids = useMemo(() => hunkDecisionIds(hunk), [hunk]);
  const selected = ids.filter((id) => includedLines.has(id)).length;
  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = selected > 0 && selected < ids.length; }, [selected, ids.length]);
  const pageSize = 200;
  return (
    <section className={`diff-card ${selected === 0 ? 'excluded' : 'included'}`}>
      <header>
        <label>
          <input ref={checkbox} type="checkbox" checked={selected === ids.length} disabled={busy} onChange={onToggle} />
          <span>Hunk {index + 1} · {selected}/{ids.length} accepted</span>
        </label>
        <span><b className="diff-added">+{hunk.added}</b> <b className="diff-removed">−{hunk.removed}</b></span>
      </header>
      <div className="diff-scroll">
        <table className="diff-table line-review-table">
          <thead><tr><th>Accept</th><th>Old</th><th>New</th><th/><th>Source</th><th>End</th></tr></thead>
          <tbody>{hunk.rows.slice(page * pageSize, (page + 1) * pageSize).map((row, rowIndex) => (
            <DiffRowView key={page * pageSize + rowIndex} row={row} accepted={!!row.decisionId && includedLines.has(row.decisionId)} busy={busy} onToggle={() => row.decisionId && onToggleLine(row.decisionId)} />
          ))}</tbody>
        </table>
      </div>
      {hunk.rows.length > pageSize && <div className="history-pagination">
        <button className="text-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous lines</button>
        <span>{page + 1} / {Math.ceil(hunk.rows.length / pageSize)}</span>
        <button className="text-button" disabled={(page + 1) * pageSize >= hunk.rows.length} onClick={() => setPage(page + 1)}>Next lines</button>
      </div>}
    </section>
  );
}

function DiffRowView({ row, accepted, busy, onToggle }: { row: DiffRow; accepted: boolean; busy: boolean; onToggle: () => void }) {
  if (row.kind === 'omit') return <tr className="diff-omit"><td colSpan={6}>{row.text}</td></tr>;
  return (
    <tr className={`diff-row diff-${row.kind}${row.decisionId && !accepted ? ' line-rejected' : ''}`}>
      <td className="decision-cell">{row.decisionId && <input type="checkbox" aria-label={row.kind === 'add' ? `Accept insertion at new line ${row.afterLine}` : `Accept removal of old line ${row.beforeLine}`} checked={accepted} onChange={onToggle} disabled={busy} />}</td>
      <td className="line-cell">{row.beforeLine ?? ''}</td>
      <td className="line-cell">{row.afterLine ?? ''}</td>
      <td className="marker-cell">{row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ' '}</td>
      <td className="source-cell">{row.text || ' '}</td>
      <td className="line-ending-cell">{row.ending}</td>
    </tr>
  );
}
