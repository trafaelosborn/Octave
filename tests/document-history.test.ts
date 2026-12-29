import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkpointDocument, documentContentHash as hash, DocumentConflictError, listDocumentVersions,
  readDocumentVersion, restoreDocumentVersion, saveVersionedDocument,
} from '../src/core/document-history.js';

describe('local manuscript version history', () => {
  let root: string;
  const file = 'paper.tex';
  const original = 'Original α\r\n\\section{Proof}\r\n';
  const revised = 'Revised β\n\\section{Proof}\n';
  const save = (content: string, expectedHash: string | null = hash(original)) =>
    saveVersionedDocument(root, { path: file, content, expectedHash });
  const history = () => listDocumentVersions(root, file);
  const directory = () => path.join(root, '.octave', 'versions', hash(file));

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'octave-history-'));
    await fs.writeFile(path.join(root, file), original, 'utf8');
  });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('records the original bytes and each changed save in order, with pagination', async () => {
    expect((await history()).versions).toEqual([]);
    const result = await save(revised);
    expect(result.contentHash).toBe(hash(revised));
    const list = await history();
    expect(list.versions.map((item) => item.kind)).toEqual(['save', 'baseline']);
    expect(list.versions[0]!.parentId).toBe(list.versions[1]!.id);
    expect((await readDocumentVersion(root, file, list.versions[1]!.id)).content).toBe(original);
    expect(await fs.readFile(path.join(root, file), 'utf8')).toBe(revised);
    expect((await listDocumentVersions(root, file, 0, 1)).nextOffset).toBe(1);
    expect((await listDocumentVersions(root, file, 1, 1)).versions[0]!.kind).toBe('baseline');
  });

  it('creates named checkpoints without duplicating stored source, and records explicit restore', async () => {
    const checkpoint = await checkpointDocument(root, file, hash(original), 'Before referees');
    await checkpointDocument(root, file, hash(original), 'Same text');
    expect(await fs.readdir(path.join(directory(), 'objects'))).toHaveLength(1);
    await save(revised);
    const result = await restoreDocumentVersion(root, { path: file, versionId: checkpoint.id, expectedHash: hash(revised) });
    expect(result.version).toMatchObject({ kind: 'restore', restoredFromId: checkpoint.id, baseHash: hash(revised) });
    expect(result.content).toBe(original);
    expect(await fs.readFile(path.join(root, file), 'utf8')).toBe(original);
    expect((await history()).versions.map((v) => v.kind)).toEqual(['restore', 'save', 'checkpoint', 'checkpoint']);
    expect(await fs.readdir(path.join(directory(), 'objects'))).toHaveLength(2);
  });

  it('rejects stale or missing expectations and exclusive creation over an existing file', async () => {
    await save(revised);
    await expect(save('stale', hash(original))).rejects.toBeInstanceOf(DocumentConflictError);
    await expect(save('overwrite', null)).rejects.toBeInstanceOf(DocumentConflictError);
    await expect(saveVersionedDocument(root, { path: file, content: 'invalid', expectedHash: undefined as never })).rejects.toThrow('hash');
    expect((await history()).versions).toHaveLength(2);
    expect(await fs.readFile(path.join(root, file), 'utf8')).toBe(revised);
  });

  it('creates a new document exactly once', async () => {
    const created = await saveVersionedDocument(root, { path: 'new.md', content: '', expectedHash: null });
    expect(created.version?.kind).toBe('create');
    await expect(saveVersionedDocument(root, { path: 'new.md', content: 'oops', expectedHash: null })).rejects.toBeInstanceOf(DocumentConflictError);
    expect(await fs.readFile(path.join(root, 'new.md'), 'utf8')).toBe('');
  });

  it('detects external edits and retains the external source on a subsequent accepted save', async () => {
    await save(revised);
    await fs.writeFile(path.join(root, file), 'outside');
    await expect(save('stale', hash(revised))).rejects.toBeInstanceOf(DocumentConflictError);
    await expect(checkpointDocument(root, file, hash(revised), 'stale')).rejects.toBeInstanceOf(DocumentConflictError);
    await save('accepted', hash('outside'));
    const list = await history();
    expect(list.versions.map((v) => v.kind)).toEqual(['save', 'external', 'save', 'baseline']);
    expect((await readDocumentVersion(root, file, list.versions[1]!.id)).content).toBe('outside');
  });

  it('rejects a stale restore and AI apply, and persists provenance on an accepted revision', async () => {
    const checkpoint = await checkpointDocument(root, file, hash(original), 'First');
    await save(revised);
    await expect(restoreDocumentVersion(root, { path: file, versionId: checkpoint.id, expectedHash: hash(original) })).rejects.toBeInstanceOf(DocumentConflictError);
    const revision = { providerId: 'ollama', modelId: 'test', instruction: 'Clarify theorem', selectedHunks: ['hunk-1-5-5'], totalHunks: 2 };
    const change = { kind: 'revision' as const, revision };
    await expect(saveVersionedDocument(root, { path: file, content: 'AI', expectedHash: hash(original), change })).rejects.toBeInstanceOf(DocumentConflictError);
    const result = await saveVersionedDocument(root, { path: file, content: 'AI', expectedHash: hash(revised), change });
    expect(result.version).toMatchObject({ revision, kind: 'revision', baseHash: hash(revised) });
  });

  it('allows only one of two competing saves based on the same version', async () => {
    const outcomes = await Promise.allSettled([save('one'), save('two')]);
    expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(['one', 'two']).toContain(await fs.readFile(path.join(root, file), 'utf8'));
    expect((await history()).versions).toHaveLength(2);
  });

  it('exposes an interrupted write as a recovery candidate and never assumes it was applied', async () => {
    const saved = await save(revised);
    const id = saved.version!.id;
    await fs.rename(path.join(directory(), 'entries', id + '.json'), path.join(directory(), 'entries', id + '.pending.json'));
    await fs.writeFile(path.join(root, file), original);
    const list = await history();
    expect(list.versions[0]).toMatchObject({ id, state: 'pending' });
    expect(list.currentHash).toBe(hash(original));
    expect((await readDocumentVersion(root, file, id)).content).toBe(revised);
    const restored = await restoreDocumentVersion(root, { path: file, versionId: id, expectedHash: hash(original) });
    expect(restored.version?.kind).toBe('restore');
    expect(restored.content).toBe(revised);
  });

  it('rejects cross-file version IDs, unsafe paths and corrupted content', async () => {
    const version = await checkpointDocument(root, file, hash(original), 'First');
    await fs.writeFile(path.join(root, 'other.md'), 'other');
    await expect(readDocumentVersion(root, 'other.md', version.id)).rejects.toThrow();
    await expect(readDocumentVersion(root, file, '../outside')).rejects.toThrow();
    await expect(saveVersionedDocument(root, { path: '../outside.md', content: 'bad', expectedHash: null })).rejects.toThrow();
    await expect(saveVersionedDocument(root, { path: '.octave/versions/x.md', content: 'bad', expectedHash: null })).rejects.toThrow('immutable');
    await fs.writeFile(path.join(directory(), 'objects', hash(original) + '.txt'), 'corrupt');
    await expect(readDocumentVersion(root, file, version.id)).rejects.toThrow('checksum');
  });

  it('does not modify invalid UTF-8 files', async () => {
    await fs.writeFile(path.join(root, file), Buffer.from([0xff, 0xfe]));
    await expect(save('foo', hash(Buffer.from([0xff, 0xfe]).toString('utf8')))).rejects.toThrow('UTF-8');
    expect(await fs.readFile(path.join(root, file))).toEqual(Buffer.from([0xff, 0xfe]));
  });

  it.skipIf(process.platform === 'win32')('rejects linked history directories and document paths outside the workspace', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'octave-outside-'));
    try {
      await fs.symlink(outside, path.join(root, '.octave'), 'dir');
      await expect(save(revised)).rejects.toThrow('link');
      await fs.writeFile(path.join(outside, 'outside.tex'), original);
      await fs.symlink(path.join(outside, 'outside.tex'), path.join(root, 'linked.tex'));
      await expect(saveVersionedDocument(root, {path:'linked.tex', content: revised, expectedHash: hash(original)})).rejects.toThrow('escapes');
      expect(await fs.readdir(outside)).toEqual(['outside.tex']);
    } finally { await fs.rm(outside, { recursive: true, force: true }); }
  });
});
