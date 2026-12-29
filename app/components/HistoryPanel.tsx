import { useEffect, useMemo, useState } from 'react';
import type { DocumentHistoryPage, DocumentVersion } from '@trafaelosborn/octave/core';
import { buildDiffHunks } from '../lib/diff';

const titles = {
  baseline: 'Original manuscript', external: 'External edit captured', create: 'Created document',
  save: 'Manual save', revision: 'AI revision applied', checkpoint: 'Named checkpoint', restore: 'Restored version',
} as const;

async function fetchHistory<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Could not read version history.');
  return data as T;
}

export function HistoryPanel({ workspaceId, path, currentHash, savedContent, dirty, busy, refresh, onCheckpoint, onRestore, onReload }: {
  workspaceId: string; path: string; currentHash: string | null; savedContent: string;
  dirty: boolean; busy: boolean; refresh: number;
  onCheckpoint: (label: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onReload: () => Promise<void>;
}) {
  const [page, setPage] = useState<DocumentHistoryPage | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [version, setVersion] = useState<DocumentVersion | null>(null);
  const [label, setLabel] = useState('');
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');
  const url = '/api/history?' + new URLSearchParams({ workspaceId, path });
  useEffect(() => {
    if (!path || !currentHash) return;
    const controller = new AbortController();
    setLoading(true);
    setProblem('');
    fetchHistory<DocumentHistoryPage>(url + '&offset=' + offset, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setPage(result); })
      .catch((error) => { if (!controller.signal.aborted) setProblem(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [url, path, currentHash, refresh, reload, offset]);
  useEffect(() => {
    setVersion(null);
    if (!selectedId || !currentHash) return;
    const controller = new AbortController();
    fetchHistory<DocumentVersion>(url + '&versionId=' + encodeURIComponent(selectedId), controller.signal)
      .then((result) => { if (!controller.signal.aborted) setVersion(result); })
      .catch((error) => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => controller.abort();
  }, [url, selectedId, currentHash, refresh, reload]);
  const stale = !!page && page.currentHash !== currentHash;
  const limited = !!version && (version.content.length > 100_000 || savedContent.length > 100_000 ||
    version.content.split('\n').length > 1000 || savedContent.split('\n').length > 1000);
  const hunks = useMemo(() => version && !limited ? buildDiffHunks(savedContent, version.content) : [], [version, savedContent, limited]);
  const enabled = !dirty && !busy && !stale && !loading && !!page;
  const error = (value: unknown) => setProblem(value instanceof Error ? value.message : String(value));

  if (!path || !currentHash) return (
    <div className="empty-pane"><h3>Manuscript history</h3><p>Open a complete, editable text document to view or create versions.</p></div>
  );
  return (
    <div className="revision-panel manuscript-history">
      <header className="revision-header">
        <div><h2>Manuscript history</h2><p className="revision-instruction">Saved source · {currentHash.slice(0, 12)}</p></div>
        <button className="button button-quiet" disabled={busy || loading} onClick={() => setReload((value) => value + 1)}>Refresh</button>
      </header>
      <form className="history-checkpoint" onSubmit={(event) => {
        event.preventDefault();
        if (!enabled || !label.trim()) return;
        setProblem('');
        onCheckpoint(label).then(() => { setLabel(''); setOffset(0); }).catch(error);
      }}>
        <input aria-label="Checkpoint name" placeholder="Name a checkpoint, e.g. Before referee revisions" maxLength={160} value={label} onChange={(event) => setLabel(event.target.value)}/>
        <button className="button button-primary" disabled={!enabled || !label.trim()}>Create checkpoint</button>
      </form>
      {dirty && <p className="history-notice">Save your unsaved edits before creating a checkpoint or restoring a version.</p>}
      {stale && <p className="history-notice" role="alert">The saved file changed on disk. <button className="text-button" disabled={busy} onClick={() => onReload().catch(error)}>Reload manuscript</button> before changing history.</p>}
      {problem && <p className="history-notice" role="alert">{problem} <button className="text-button" disabled={busy} onClick={() => onReload().catch(error)}>Reload manuscript</button></p>}
      <div className="history-body">
        <section className="history-versions" aria-label="Saved versions">
          {loading && <p className="history-notice">Loading history…</p>}
          {!loading && page?.versions.length === 0 && <p className="history-notice">No versions yet. Your first save will preserve the original source, or create a named checkpoint now.</p>}
          {page?.versions.map((item) => (
            <button type="button" className={'history-version' + (item.id === selectedId ? ' selected' : '')} key={item.id} onClick={() => setSelectedId(item.id)}>
              <strong>{item.label ?? titles[item.kind]}</strong>
              <span>{new Date(item.createdAt).toLocaleString()} · {item.hash.slice(0, 8)}</span>
              <small>{item.state === 'pending' ? 'Recovery candidate (not confirmed applied)' : item.hash === page.currentHash ? 'Matches saved source' : titles[item.kind]}</small>
            </button>
          ))}
          <div className="history-pagination">
            <button className="text-button" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Newer</button>
            <button className="text-button" disabled={loading || page?.nextOffset == null} onClick={() => setOffset(page?.nextOffset ?? 0)}>Older</button>
          </div>
        </section>
        <section className="history-detail" aria-label="Version comparison">
          {!selectedId ? <p className="history-notice">Select a version to compare it with the saved manuscript.</p> :
            !version || version.id !== selectedId ? <p className="history-notice">Loading version…</p> : <>
              <div className="history-detail-header">
                <div><h3>{version.label ?? titles[version.kind]}</h3><small>{version.id} · {version.bytes.toLocaleString()} bytes</small></div>
                <button className="button button-quiet" disabled={!enabled} onClick={() => { setProblem(''); onRestore(version.id).then(() => setOffset(0)).catch(error); }}>Restore version</button>
              </div>
              {version.state === 'pending' && <p className="history-notice">Recovery candidate. Its source was stored before a write, but that write was not confirmed.</p>}
              {version.revision && <div className="history-attribution">
                <strong>{version.revision.providerId}{version.revision.modelId ? ' / ' + version.revision.modelId : ''} · {version.revision.lineSelection ? `${version.revision.lineSelection.accepted}/${version.revision.lineSelection.total} changed lines` : `${version.revision.selectedHunks.length}/${version.revision.totalHunks} hunks`}</strong>
                <p>{version.revision.instruction}</p>
                <details><summary>Selected changes</summary><code>{version.revision.lineSelection ? version.revision.lineSelection.ranges.map((range) => `${range.kind} ${range.start}${range.end === range.start ? '' : '–' + range.end}`).join(', ') : version.revision.selectedHunks.join(', ')}</code></details>
              </div>}
              {version.restoredFromId && <p className="history-notice">Restored from {version.restoredFromId}</p>}
              {version.content === savedContent ? <p className="history-notice">This version exactly matches the saved manuscript.</p> : limited ? <p className="history-notice">Large document: comparison omitted for responsiveness. Preview below is bounded; restore uses the complete verified source.</p> : <>
                <p className="history-notice">Changes from saved manuscript to selected version</p>
                {!hunks.length && <p className="history-notice">Text is line-equivalent; exact source differs (e.g. line endings).</p>}
                {hunks.map((hunk) => <div className="diff-card" key={hunk.id}><div className="diff-scroll"><table className="diff-table"><tbody>{hunk.rows.map((row, index) => <tr key={index} className={'diff-row diff-' + row.kind}><td className="line-cell">{row.beforeLine ?? ''}</td><td className="line-cell">{row.afterLine ?? ''}</td><td className="marker-cell">{row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' '}</td><td className="source-cell">{row.text || ' '}</td></tr>)}</tbody></table></div></div>)}
              </>}
              <details className="history-source"><summary>View saved source{version.content.length > 100_000 ? ' (first 100,000 characters)' : ''}</summary><pre>{version.content.slice(0, 100_000)}</pre></details>
            </>}
        </section>
      </div>
    </div>
  );
}
