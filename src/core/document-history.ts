import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { resolveSafePath } from './path.js';

export const DOCUMENT_HISTORY_DIRECTORY = '.octave/versions';
export const MAX_VERSIONED_DOCUMENT_CHARS = 2_000_000;
const MAX_CONTENT_BYTES = 8_000_000;
const MAX_METADATA_BYTES = 65_536;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^\d{10}-[a-f0-9-]{36}$/;

export type DocumentVersionKind = 'baseline' | 'external' | 'create' | 'save' | 'revision' | 'checkpoint' | 'restore';
export interface RevisionAttribution {
  providerId: string;
  modelId?: string;
  instruction: string;
  selectedHunks: string[];
  totalHunks: number;
  /** Optional for legacy hunk-only revision records. Coordinates are 1-based. */
  lineSelection?: { ranges: Array<{ kind: 'add' | 'remove'; start: number; end: number }>; accepted: number; total: number };
}
export interface DocumentVersionMeta {
  schema: 1;
  id: string;
  path: string;
  createdAt: string;
  kind: DocumentVersionKind;
  hash: string;
  bytes: number;
  parentId?: string;
  label?: string;
  baseHash?: string;
  restoredFromId?: string;
  revision?: RevisionAttribution;
  state: 'recorded' | 'pending';
}
export interface DocumentVersion extends DocumentVersionMeta { content: string }
export interface DocumentHistoryPage {
  path: string;
  currentHash: string;
  versions: DocumentVersionMeta[];
  nextOffset: number | null;
}
export interface VersionedDocumentResult {
  path: string;
  extension: string;
  content: string;
  contentHash: string;
  version: DocumentVersionMeta | null;
  historyWarning?: string;
}
export class DocumentConflictError extends Error {
  constructor(message = 'The document has changed on disk. Reload it and review your changes before saving again.') {
    super(message);
    this.name = 'DocumentConflictError';
  }
}

interface Target {
  root: string;
  absolute: string;
  relative: string;
  canonicalPath: string;
  extension: string;
  exists: boolean;
}
interface State { content: string; hash: string; bytes: number; mode: number }
interface HistoryDirs { directory: string; entries: string; objects: string; lock: string }
interface RecordInput {
  kind: DocumentVersionKind;
  label?: string;
  baseHash?: string;
  restoredFromId?: string;
  revision?: RevisionAttribution;
}
type SaveChange = { kind: 'save' } | { kind: 'revision'; revision: RevisionAttribution };

export function documentContentHash(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export async function listDocumentVersions(root: string, input: string, offset = 0, limit = 50): Promise<DocumentHistoryPage> {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Invalid history page.');
  }
  const target = await resolveTarget(root, input);
  const current = await requireCurrent(target);
  const dirs = await historyDirs(target, false);
  if (!dirs) return { path: target.relative, currentHash: current.hash, versions: [], nextOffset: null };
  const names = await entryNames(dirs);
  const versions = await Promise.all(names.slice(offset, offset + limit).map((name) => readMeta(dirs, target, name)));
  return { path: target.relative, currentHash: current.hash, versions, nextOffset: offset + limit < names.length ? offset + limit : null };
}

export async function readDocumentVersion(root: string, input: string, id: string): Promise<DocumentVersion> {
  assertVersionId(id);
  const target = await resolveTarget(root, input);
  const dirs = await historyDirs(target, false);
  if (!dirs) throw new Error('Version not found for this document.');
  return readVersion(dirs, target, id);
}

/** Create a named snapshot of the exact saved file, without changing it. */
export async function checkpointDocument(root: string, input: string, expectedHash: string, label: string): Promise<DocumentVersionMeta> {
  assertExpectedHash(expectedHash, false);
  const title = boundedText(label, 'Checkpoint name', 160);
  return withDocumentLock(root, input, async (target, dirs) => {
    const current = await requireCurrent(target);
    assertMatches(current, expectedHash);
    return appendRecord(dirs, target, current, { kind: 'checkpoint', label: title }, false);
  });
}

/** All workstation saves must supply the hash they originally read; null means create only. */
export async function saveVersionedDocument(root: string, input: {
  path: string;
  content: string;
  expectedHash: string | null;
  change?: SaveChange;
}): Promise<VersionedDocumentResult> {
  assertExpectedHash(input.expectedHash, true);
  const next = contentState(input.content);
  const change = input.change ?? { kind: 'save' };
  if (change.kind !== 'save' && change.kind !== 'revision') throw new Error('Invalid change kind.');
  const revision = change.kind === 'revision' ? validateRevision(change.revision) : undefined;
  if (revision && input.expectedHash === null) throw new Error('AI revisions require an existing document.');
  return withDocumentLock(root, input.path, async (target, dirs) => {
    const current = target.exists ? await requireCurrent(target) : null;
    assertMatches(current, input.expectedHash);
    const record: RecordInput = revision
      ? { kind: 'revision', revision, baseHash: current!.hash }
      : current ? { kind: 'save', baseHash: current.hash } : { kind: 'create' };
    return commitChange(target, dirs, current, next, record);
  });
}

/** Restore by version ID, never by accepting a client-supplied copy of the old content. */
export async function restoreDocumentVersion(root: string, input: {
  path: string;
  versionId: string;
  expectedHash: string;
}): Promise<VersionedDocumentResult> {
  assertExpectedHash(input.expectedHash, false);
  assertVersionId(input.versionId);
  return withDocumentLock(root, input.path, async (target, dirs) => {
    const current = await requireCurrent(target);
    assertMatches(current, input.expectedHash);
    const saved = await readVersion(dirs, target, input.versionId);
    return commitChange(target, dirs, current, contentState(saved.content), {
      kind: 'restore', restoredFromId: saved.id, baseHash: current.hash,
    });
  });
}

async function commitChange(target: Target, dirs: HistoryDirs, current: State | null, next: State, record: RecordInput): Promise<VersionedDocumentResult> {
  let latest = await latestRecord(dirs, target);
  // Preserve the on-disk original before the first overwrite and any intervening external changes.
  if (current && latest?.hash !== current.hash) {
    latest = await appendRecord(dirs, target, current, { kind: latest ? 'external' : 'baseline' }, false);
  }
  if (current?.hash === next.hash && record.kind !== 'restore') {
    return { path: target.relative, extension: target.extension, content: next.content, contentHash: next.hash, version: latest };
  }
  // Persist both the content and an explicitly pending event before touching the manuscript.
  // If interrupted, the old source and the recovery candidate remain independently retrievable.
  const pending = await appendRecord(dirs, target, next, record, true);
  // A failed write leaves its candidate visible and marked pending, never as an applied save.
  await replaceSource(target, next, current);
  let version = pending;
  let historyWarning: string | undefined;
  try {
    await fs.rename(path.join(dirs.entries, pending.id + '.pending.json'), path.join(dirs.entries, pending.id + '.json'));
    version = { ...pending, state: 'recorded' };
  } catch {
    historyWarning = 'The document was saved, but its history event is still marked as a recovery candidate. The original and new content have both been preserved.';
  }
  return { path: target.relative, extension: target.extension, content: next.content, contentHash: next.hash, version, ...(historyWarning ? { historyWarning } : {}) };
}

async function replaceSource(target: Target, next: State, previous: State | null): Promise<void> {
  const temp = path.join(path.dirname(target.absolute), '.octave-write-' + randomUUID() + '.tmp');
  try {
    if (previous) await fs.access(target.absolute, constants.W_OK);
    await writeDurable(temp, Buffer.from(next.content, 'utf8'), previous?.mode ?? 0o666);
    if (previous) {
      if (process.platform !== 'win32') await fs.chmod(temp, previous.mode);
      // Re-resolve and recheck immediately before the atomic replacement, even if another
      // program edited the source while we were writing history.
      const checked = await resolveTarget(target.root, target.relative);
      if (!checked.exists || checked.absolute !== target.absolute) throw new DocumentConflictError();
      assertMatches(await requireCurrent(checked), previous.hash);
      await fs.rename(temp, target.absolute);
    } else {
      const checked = await resolveTarget(target.root, target.relative);
      if (checked.exists || checked.absolute !== target.absolute) throw new DocumentConflictError('A document already exists at this path. Open it instead of replacing it.');
      // Linking the completed staging file is an exclusive, atomic creation.
      try { await fs.link(temp, target.absolute); }
      catch (error) {
        if (isCode(error, 'EEXIST')) throw new DocumentConflictError('A document already exists at this path.');
        throw error;
      }
    }
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

export interface CompilationReceipt {
  schema: 1;
  sourceHash: string;
  state: 'building' | 'failed' | 'success';
  artifact?: { size: number; mtimeMs: number; ctimeMs: number };
}

/** Compilation participates in the same per-manuscript lock as saves and restores.
 * The receipt survives reloads but is not itself an immutable manuscript version. */
export async function withDocumentCompilation<T>(root: string, input: string, expectedHash: string | undefined,
  action: (context: {
    absolute: string; relative: string; sourceHash: string;
    assertUnchanged: () => Promise<void>;
    receipt: (state: CompilationReceipt['state'], artifact?: CompilationReceipt['artifact']) => Promise<void>;
  }) => Promise<T>): Promise<T> {
  if (expectedHash !== undefined) assertExpectedHash(expectedHash, false);
  return withDocumentLock(root, input, async (target, dirs) => {
    const current = await requireCurrent(target);
    if (expectedHash !== undefined) assertMatches(current, expectedHash);
    const assertUnchanged = async () => {
      const fresh = await resolveTarget(root, input);
      if (fresh.absolute !== target.absolute || fresh.canonicalPath !== target.canonicalPath) throw new DocumentConflictError();
      assertMatches(await requireCurrent(fresh), current.hash);
    };
    const receipt = async (state: CompilationReceipt['state'], artifact?: CompilationReceipt['artifact']) => {
      const file = path.join(dirs.directory, 'compile-receipt.json');
      const temp = path.join(dirs.directory, '.' + randomUUID() + '.tmp');
      try {
        await writeDurable(temp, Buffer.from(JSON.stringify({ schema: 1, sourceHash: current.hash, state, ...(artifact ? { artifact } : {}) })), 0o600);
        await fs.rename(temp, file);
      } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
    };
    return action({ absolute: target.absolute, relative: target.relative, sourceHash: current.hash, assertUnchanged, receipt });
  });
}

export async function readCompilationReceipt(root: string, input: string): Promise<CompilationReceipt | null> {
  const target = await resolveTarget(root, input);
  const dirs = await historyDirs(target, false);
  if (!dirs) return null;
  let raw: Buffer;
  try { raw = await readBoundedFile(path.join(dirs.directory, 'compile-receipt.json'), 4096); }
  catch (error) { if (isCode(error, 'ENOENT')) return null; throw error; }
  const value = JSON.parse(raw.toString('utf8')) as CompilationReceipt;
  if (!value || value.schema !== 1 || typeof value.sourceHash !== 'string' || !HASH.test(value.sourceHash) ||
      !['building', 'failed', 'success'].includes(value.state) ||
      (value.state === 'success' && (!value.artifact || !Number.isSafeInteger(value.artifact.size) || value.artifact.size < 5 ||
        !Number.isFinite(value.artifact.mtimeMs) || !Number.isFinite(value.artifact.ctimeMs)))) throw new Error('Invalid compilation receipt.');
  return value;
}

/** Recover the rollback target after reopening a failed revised manuscript. */
export async function failedRevisionParent(root: string, input: string, sourceHash: string): Promise<string | null> {
  try {
    const receipt = await readCompilationReceipt(root, input);
    if (receipt?.state !== 'failed' || receipt.sourceHash !== sourceHash) return null;
    const target = await resolveTarget(root, input);
    const dirs = await historyDirs(target, false);
    if (!dirs || (await requireCurrent(target)).hash !== sourceHash) return null;
    for (const name of await entryNames(dirs)) {
      const version = await readMeta(dirs, target, name);
      if (version.hash !== sourceHash) return null;
      if (version.kind === 'checkpoint') continue;
      if (version.kind !== 'revision' || !version.parentId || !version.baseHash) return null;
      const parent = await readVersion(dirs, target, version.parentId);
      return parent.hash === version.baseHash ? parent.id : null;
    }
  } catch { /* malformed or unavailable history must not guess a rollback target. */ }
  return null;
}

async function withDocumentLock<T>(root: string, input: string, action: (target: Target, dirs: HistoryDirs) => Promise<T>): Promise<T> {
  const initial = await resolveTarget(root, input);
  const dirs = (await historyDirs(initial, true))!;
  let lock: Awaited<ReturnType<typeof fs.open>>;
  try { lock = await fs.open(dirs.lock, 'wx', 0o600); }
  catch (error) {
    if (isCode(error, 'EEXIST')) throw new DocumentConflictError('This document has another save, compile, or recovery operation in progress. Retry after it finishes; see the history guide if a lock persists.');
    throw error;
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    await lock.sync();
    const target = await resolveTarget(root, input);
    if (target.canonicalPath !== initial.canonicalPath || target.root !== initial.root) throw new DocumentConflictError();
    return await action(target, dirs);
  } finally {
    await lock.close().catch(() => {});
    await fs.unlink(dirs.lock).catch(() => {});
  }
}

async function resolveTarget(workspaceRoot: string, input: string): Promise<Target> {
  if (typeof input !== 'string' || /^(?:[\\/]|[a-z]:)/i.test(input.trim()) || input.split(/[\\/]/).includes('..')) {
    throw new Error('Use a document path relative to the workspace root.');
  }
  const root = await fs.realpath(workspaceRoot);
  const safe = resolveSafePath(input, root);
  rejectHistoryPath(safe.relative);
  let absolute: string;
  let exists = true;
  try { absolute = await fs.realpath(safe.absolute); }
  catch (error) {
    if (!isCode(error, 'ENOENT')) throw error;
    // A dangling symlink is not an empty path available for creation.
    try {
      await fs.lstat(safe.absolute);
      throw new Error('Cannot write through a dangling document link.');
    } catch (missingError) { if (!isCode(missingError, 'ENOENT')) throw missingError; }
    exists = false;
    absolute = path.join(await fs.realpath(path.dirname(safe.absolute)), path.basename(safe.absolute));
  }
  const relative = path.relative(root, absolute).replace(/\\/g, '/');
  if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('Path escapes the workspace directory.');
  rejectHistoryPath(relative);
  const canonicalPath = process.platform === 'win32' ? relative.toLowerCase() : relative;
  // An alias must not change the type of the actual file we are versioning.
  if (resolveSafePath(relative, root).extension !== safe.extension) throw new Error('Document link changes its file type.');
  return { root, absolute, relative: safe.relative, canonicalPath, extension: safe.extension, exists };
}
function rejectHistoryPath(relative: string): void {
  const normalized = relative.toLowerCase();
  if (normalized === DOCUMENT_HISTORY_DIRECTORY || normalized.startsWith(DOCUMENT_HISTORY_DIRECTORY + '/')) {
    throw new Error('Version history records are immutable through document editing.');
  }
}

async function requireCurrent(target: Target): Promise<State> {
  if (!target.exists) throw new DocumentConflictError('The document no longer exists. Reload the workspace.');
  const stat = await fs.stat(target.absolute);
  if (!stat.isFile() || stat.size > MAX_CONTENT_BYTES) throw new Error('Document exceeds the versioning limit or is not a regular text file.');
  const bytes = await fs.readFile(target.absolute);
  if (bytes.length > MAX_CONTENT_BYTES) throw new Error('Document exceeds the versioning limit.');
  const content = bytes.toString('utf8');
  if (!Buffer.from(content, 'utf8').equals(bytes)) throw new Error('Only valid UTF-8 text documents can be versioned; this file was not changed.');
  return { ...contentState(content), mode: stat.mode & 0o777 };
}
function contentState(content: string): State {
  if (typeof content !== 'string' || content.length > MAX_VERSIONED_DOCUMENT_CHARS) throw new Error('Document exceeds the 2,000,000 character editor limit or is not text.');
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_CONTENT_BYTES || bytes.toString('utf8') !== content) throw new Error('Document is not valid bounded UTF-8 text.');
  return { content, hash: documentContentHash(bytes), bytes: bytes.length, mode: 0o666 };
}
function assertExpectedHash(hash: unknown, allowNew: boolean): asserts hash is string | null {
  if ((allowNew && hash === null) || (typeof hash === 'string' && HASH.test(hash))) return;
  throw new Error('A current document content hash is required; reload the document.');
}
function assertMatches(current: State | null, expectedHash: string | null): void {
  if ((current?.hash ?? null) !== expectedHash) throw new DocumentConflictError(expectedHash === null ? 'A document already exists at this path. Open it instead of replacing it.' : undefined);
}
function assertVersionId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid version ID.');
}
function boundedText(input: unknown, name: string, max: number): string {
  if (typeof input !== 'string' || !input.trim() || input.length > max) throw new Error(name + ' is required and must not exceed ' + max + ' characters.');
  return input.trim();
}
function validateRevision(value: RevisionAttribution): RevisionAttribution {
  if (!value || !Array.isArray(value.selectedHunks) || value.selectedHunks.length < 1 || value.selectedHunks.length > 20_000 ||
      !Number.isSafeInteger(value.totalHunks) || value.totalHunks < value.selectedHunks.length ||
      value.selectedHunks.some((id) => typeof id !== 'string' || !/^hunk-\d+-\d+-\d+$/.test(id)) ||
      new Set(value.selectedHunks).size !== value.selectedHunks.length) throw new Error('Revision selection metadata is invalid.');
  const result: RevisionAttribution = {
    providerId: boundedText(value.providerId, 'Provider', 100),
    instruction: boundedText(value.instruction, 'Revision instruction', 8_000),
    selectedHunks: [...value.selectedHunks], totalHunks: value.totalHunks,
  };
  if (value.lineSelection !== undefined) {
    const selection = value.lineSelection;
    if (!selection || !Array.isArray(selection.ranges) || selection.ranges.length < 1 || selection.ranges.length > 4_000 ||
        !Number.isSafeInteger(selection.total) || selection.total < 1 || selection.total > 4_000_000 ||
        !Number.isSafeInteger(selection.accepted) || selection.accepted < 1 || selection.accepted > selection.total) throw new Error('Revision line selection metadata is invalid.');
    const last = { add: 0, remove: 0 };
    let count = 0;
    const ranges = selection.ranges.map((range) => {
      if (!range || (range.kind !== 'add' && range.kind !== 'remove') ||
          !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
          range.start <= last[range.kind] || range.end < range.start || range.end > MAX_VERSIONED_DOCUMENT_CHARS) throw new Error('Revision line ranges are invalid.');
      last[range.kind] = range.end;
      count += range.end - range.start + 1;
      return { kind: range.kind, start: range.start, end: range.end };
    });
    if (count !== selection.accepted) throw new Error('Revision accepted line count does not match its ranges.');
    result.lineSelection = { ranges, accepted: count, total: selection.total };
  }
  if (value.modelId) result.modelId = boundedText(value.modelId, 'Model', 200);
  return result;
}

async function historyDirs(target: Target, create: boolean): Promise<HistoryDirs | null> {
  let directory = target.root;
  const key = documentContentHash(target.canonicalPath);
  for (const part of ['.octave', 'versions', key]) {
    const next = await realDirectory(directory, part, create);
    if (!next) return null;
    directory = next;
  }
  const entries = await realDirectory(directory, 'entries', create);
  const objects = await realDirectory(directory, 'objects', create);
  if (!entries || !objects) return null;
  return { directory, entries, objects, lock: path.join(directory, 'write.lock') };
}
async function realDirectory(parent: string, name: string, create: boolean): Promise<string | null> {
  const candidate = path.join(parent, name);
  if (create) {
    try { await fs.mkdir(candidate, { mode: 0o700 }); }
    catch (error) { if (!isCode(error, 'EEXIST')) throw error; }
  }
  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try { stat = await fs.lstat(candidate); }
  catch (error) { if (isCode(error, 'ENOENT') && !create) return null; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Version history directory cannot be a link or non-directory.');
  const real = await fs.realpath(candidate);
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
  if (normalize(real) !== normalize(candidate)) throw new Error('Version history directory must stay inside the workspace.');
  return real;
}

async function entryNames(dirs: HistoryDirs): Promise<string[]> {
  return (await fs.readdir(dirs.entries))
    .filter((name) => ID.test(name.replace(/(?:\.pending)?\.json$/, '')) && name.endsWith('.json'))
    .sort((a, b) => b.localeCompare(a));
}
async function latestRecord(dirs: HistoryDirs, target: Target): Promise<DocumentVersionMeta | null> {
  const latest = (await entryNames(dirs)).find((name) => !name.endsWith('.pending.json'));
  return latest ? readMeta(dirs, target, latest) : null;
}
async function appendRecord(dirs: HistoryDirs, target: Target, state: State, record: RecordInput, pending: boolean): Promise<DocumentVersionMeta> {
  const names = await entryNames(dirs);
  const ordinal = names.length ? Number(names[0]!.slice(0, 10)) + 1 : 1;
  if (!Number.isSafeInteger(ordinal) || ordinal > 9_999_999_999) throw new Error('Version history sequence exhausted.');
  const id = String(ordinal).padStart(10, '0') + '-' + randomUUID();
  const parent = names.find((name) => !name.endsWith('.pending.json'));
  const metadata: Omit<DocumentVersionMeta, 'state'> = {
    schema: 1, id, path: target.canonicalPath, createdAt: new Date().toISOString(),
    kind: record.kind, hash: state.hash, bytes: state.bytes,
    ...(parent ? { parentId: parent.replace(/\.json$/, '') } : {}),
    ...(record.label ? { label: record.label } : {}),
    ...(record.baseHash ? { baseHash: record.baseHash } : {}),
    ...(record.restoredFromId ? { restoredFromId: record.restoredFromId } : {}),
    ...(record.revision ? { revision: record.revision } : {}),
  };
  const payload = Buffer.from(JSON.stringify(metadata) + '\n', 'utf8');
  if (payload.length > MAX_METADATA_BYTES) throw new Error('Version metadata is too large.');
  const blob = path.join(dirs.objects, state.hash + '.txt');
  try {
    const existing = await readBoundedFile(blob, MAX_CONTENT_BYTES);
    if (documentContentHash(existing) !== state.hash) throw new Error('Version content checksum mismatch.');
  } catch (error) {
    if (!isCode(error, 'ENOENT')) throw error;
    await atomicNewFile(blob, Buffer.from(state.content, 'utf8'));
  }
  await atomicNewFile(path.join(dirs.entries, id + (pending ? '.pending.json' : '.json')), payload);
  return { ...metadata, state: pending ? 'pending' : 'recorded' };
}
async function readMeta(dirs: HistoryDirs, target: Target, name: string): Promise<DocumentVersionMeta> {
  const id = name.replace(/(?:\.pending)?\.json$/, '');
  assertVersionId(id);
  const raw = await readBoundedFile(path.join(dirs.entries, name), MAX_METADATA_BYTES);
  const value = JSON.parse(raw.toString('utf8')) as DocumentVersionMeta;
  if (!value || value.schema !== 1 || value.id !== id || value.path !== target.canonicalPath || typeof value.hash !== 'string' || !HASH.test(value.hash) ||
      !Number.isSafeInteger(value.bytes) || value.bytes < 0 || value.bytes > MAX_CONTENT_BYTES ||
      !['baseline', 'external', 'create', 'save', 'revision', 'checkpoint', 'restore'].includes(value.kind) ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) {
    throw new Error('Version history metadata is invalid.');
  }
  if (value.revision) validateRevision(value.revision);
  if (value.kind === 'revision' && !value.revision) throw new Error('Stored revision attribution is missing.');
  if (value.label !== undefined) boundedText(value.label, 'Checkpoint name', 160);
  if (value.parentId !== undefined) assertVersionId(value.parentId);
  if (value.restoredFromId !== undefined) assertVersionId(value.restoredFromId);
  return { ...value, state: name.endsWith('.pending.json') ? 'pending' : 'recorded' };
}
async function readVersion(dirs: HistoryDirs, target: Target, id: string): Promise<DocumentVersion> {
  let meta: DocumentVersionMeta;
  try { meta = await readMeta(dirs, target, id + '.json'); }
  catch (error) {
    if (!isCode(error, 'ENOENT')) throw error;
    meta = await readMeta(dirs, target, id + '.pending.json');
  }
  const bytes = await readBoundedFile(path.join(dirs.objects, meta.hash + '.txt'), MAX_CONTENT_BYTES);
  if (bytes.length !== meta.bytes || documentContentHash(bytes) !== meta.hash) throw new Error('Version content checksum mismatch.');
  const content = bytes.toString('utf8');
  if (!Buffer.from(content, 'utf8').equals(bytes)) throw new Error('Version content is not UTF-8.');
  return { ...meta, content };
}
async function readBoundedFile(file: string, max: number): Promise<Buffer> {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > max) throw new Error('Invalid or oversized version history file.');
  const bytes = await fs.readFile(file);
  if (bytes.length > max) throw new Error('Version history file exceeds its size limit.');
  return bytes;
}
async function atomicNewFile(file: string, content: Buffer): Promise<void> {
  const temporary = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try {
    await writeDurable(temporary, content, 0o600);
    await fs.link(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}
async function writeDurable(file: string, data: Buffer, mode: number): Promise<void> {
  const handle = await fs.open(file, 'wx', mode);
  try { await handle.writeFile(data); await handle.sync(); }
  finally { await handle.close(); }
}
function isCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === code);
}
