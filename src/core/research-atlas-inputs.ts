import fs from 'node:fs/promises';
import path from 'node:path';
import { documentContentHash } from './document-history.js';
import { listProjectFiles } from './path.js';
import type { AtlasInput, AtlasSpan } from './research-atlas-types.js';

export const ATLAS_LIMITS = {
  manuscripts: 24, manuscriptBytes: 1_500_000, fileBytes: 500_000,
  bibliographies: 40, bibliographyBytes: 2_000_000, citations: 160,
  evidenceSources: 24, originalBytes: 25_000_000, evidenceBytes: 8_000_000,
  totalEvidenceBytes: 100_000_000, nodes: 320, edges: 900, quoteChars: 5000,
  snapshotBytes: 14_000_000,
} as const;
export function atlasRelative(input: string): string {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0') || /^(?:[\\/]|[a-z]:)/i.test(input.trim())) throw new Error('Use a workspace-relative Atlas path.');
  const normalized = path.posix.normalize(input.replace(/\\/g, '/').trim());
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.split('/').some((part) => part.startsWith('.'))) throw new Error('Atlas path must stay within visible workspace files.');
  return normalized;
}
export function atlasManuscriptPath(input: string): string {
  const relative = atlasRelative(input);
  if (!/\.(tex|md)$/i.test(relative) || relative.toLowerCase().startsWith('citations/')) throw new Error('Choose a .tex or .md manuscript, not citation artifacts.');
  return relative;
}
export function atlasIncludedPath(from: string, literal: string): string {
  if (/[\\{}#$%]/.test(literal) || /^(?:[\\/]|[a-z]:)/i.test(literal.trim())) throw new Error('Only literal relative include paths are mapped.');
  const name = literal.trim();
  if (!name) throw new Error('Empty include path.');
  return atlasManuscriptPath(path.posix.join(path.posix.dirname(from), path.posix.extname(name) ? name : name + '.tex'));
}
export async function atlasFile(root: string, relative: string, maxBytes: number): Promise<{ relative: string; bytes: Buffer; hash: string }> {
  relative = atlasRelative(relative);
  const canonicalRoot = await fs.realpath(root);
  const absolute = await fs.realpath(path.resolve(canonicalRoot, relative));
  const canonical = path.relative(canonicalRoot, absolute).replace(/\\/g, '/');
  atlasRelative(canonical); // reject escape/hidden files even through an alias
  // Citation artifacts must not resolve into unrelated workspace files.
  if (relative.startsWith('citations/') !== canonical.startsWith('citations/')) throw new Error('Atlas path crosses the citation boundary.');
  const before=await fs.stat(absolute);
  if(!before.isFile()||before.size>maxBytes)throw new Error('Atlas file exceeds the bounded input limit or is not a regular file.');
  const handle = await fs.open(absolute, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Atlas file exceeds the bounded input limit or is not a regular file.');
    // Read no more than the observed size plus one byte, even if another
    // process appends to the file while we inspect it.
    const buffer=Buffer.alloc(stat.size+1);
    let count=0;
    while(count<buffer.length){
      const read=await handle.read(buffer,count,buffer.length-count,count);
      if(!read.bytesRead)break;
      count+=read.bytesRead;
    }
    const after=await handle.stat();
    if(count!==stat.size||after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)throw new Error('Atlas file changed while reading.');
    const bytes=buffer.subarray(0,count);
    return { relative: canonical, bytes, hash: documentContentHash(bytes) };
  } finally { await handle.close(); }
}
export interface AtlasText {
  path: string;
  text: string;
  hash: string;
  starts: number[];
}
export function atlasText(file: {relative: string; bytes: Buffer; hash: string}): AtlasText {
  const text = file.bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(file.bytes)) throw new Error('Atlas requires valid UTF-8 source.');
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return { path: file.relative, text, hash: file.hash, starts };
}
export function atlasSpan(file: AtlasText, start: number, end: number, limit = ATLAS_LIMITS.quoteChars): AtlasSpan {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > file.text.length) throw new Error('Invalid Atlas source range.');
  const raw = file.text.slice(start, end);
  const lineAt = (offset: number) => {
    let lo = 0, hi = file.starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (file.starts[mid]! <= offset) lo = mid; else hi = mid;
    }
    return lo + 1;
  };
  // Avoid leading half of a surrogate pair in a bounded excerpt.
  let length = Math.min(raw.length, limit);
  if (length < raw.length && /[\uD800-\uDBFF]/.test(raw[length - 1] ?? '')) length--;
  return { path: file.path, fileHash: file.hash, start, end, lineStart: lineAt(start), lineEnd: lineAt(Math.max(start, end - 1)),
    text: raw.slice(0, length), truncated: raw.length > length, contentHash: documentContentHash(raw) };
}
export function atlasId(...parts: string[]): string { return documentContentHash(JSON.stringify(parts)).slice(0, 32); }
export async function atlasBibliographies(root: string): Promise<string[]> {
  return (await listProjectFiles(root)).filter((file) => file.extension === '.bib' && !file.path.startsWith('citations/')).map((file) => file.path).sort();
}
export async function atlasChangedPaths(root: string, inputs: AtlasInput[], bibliographyPaths: string[]): Promise<string[]> {
  const changes = new Set<string>();
  for (const input of inputs) {
    try {
      const limit = input.kind === 'original' ? ATLAS_LIMITS.originalBytes : input.kind === 'extraction' || input.kind === 'chunks' || input.kind === 'citation-index' ? ATLAS_LIMITS.evidenceBytes : input.kind === 'bibliography' ? ATLAS_LIMITS.bibliographyBytes : ATLAS_LIMITS.fileBytes;
      const file = await atlasFile(root, input.path, input.maxBytes ?? limit);
      if (input.hash !== file.hash || (input.canonicalPath ?? input.path) !== file.relative) changes.add(input.path);
    } catch { if (input.hash !== null) changes.add(input.path); }
  }
  const now = await atlasBibliographies(root);
  const a = new Set(bibliographyPaths), b = new Set(now);
  for (const item of [...a, ...b]) if (!a.has(item) || !b.has(item)) changes.add(item);
  return [...changes].sort();
}
