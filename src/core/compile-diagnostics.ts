import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveExistingDocumentPath } from './path.js';

export interface CompileDiagnostic {
  severity: 'error' | 'warning';
  message: string;
  /** Workspace-relative, existing author source. Absent for system/unknown paths. */
  path?: string;
  line?: number;
  column?: number;
}
const MAX_DIAGNOSTICS = 200;

/** Parse file-line-error and Tectonic diagnostics; never make arbitrary log paths clickable. */
export async function parseCompileDiagnostics(log: string, sourceAbsolute: string, workspaceRoot: string): Promise<CompileDiagnostic[]> {
  const root = await fs.realpath(workspaceRoot);
  const canonicalSource = await fs.realpath(sourceAbsolute);
  const rows: CompileDiagnostic[] = [];
  const seen = new Set<string>();
  const candidates = new Map<string, string | null>();
  let lastGeneral: CompileDiagnostic | undefined;
  const add = (item: CompileDiagnostic) => {
    const key = JSON.stringify(item);
    if (!seen.has(key) && rows.length < MAX_DIAGNOSTICS) {
      seen.add(key);
      rows.push(item);
      return item;
    }
    return undefined;
  };
  for (const raw of log.split(/\r?\n/)) {
    if (rows.length >= MAX_DIAGNOSTICS) break;
    const line = raw.trim();
    // Windows drive colons, spaces, and optional column numbers.
    const located = line.match(/^(?:(error|warning):\s*)?(.+?\.(?:tex|sty|cls|bib)):(\d+)(?::(\d+))?:\s*(.+)$/i);
    if (located) {
      const [, prefix, name, number, col, text] = located;
      const severity = prefix?.toLowerCase() === 'warning' || /\bwarning\b/i.test(text!) ? 'warning' : 'error';
      const diagnostic: CompileDiagnostic = { severity, message: text!.slice(0, 2000) };
      const position = Number(number);
      if (Number.isSafeInteger(position) && position > 0 && position <= 2_000_000) {
        let resolved = candidates.get(name!);
        if (resolved === undefined) {
          resolved = await localSource(name!, canonicalSource, root);
          candidates.set(name!, resolved);
        }
        if (resolved) {
          diagnostic.path = resolved;
          diagnostic.line = position;
          const column = Number(col);
          if (Number.isSafeInteger(column) && column > 0) diagnostic.column = column;
        } else {
          diagnostic.message = `${name}:${number}: ${diagnostic.message}`;
        }
      }
      add(diagnostic);
      lastGeneral = undefined;
      continue;
    }
    if (/^!\s*|^error:\s*/i.test(line)) {
      lastGeneral = add({ severity: 'error', message: line.replace(/^!\s*|^error:\s*/i, '').slice(0, 2000) });
    } else if (/^(?:LaTeX|Package .*|Class .*|LaTeX Font) Warning:|^warning:\s*/i.test(line)) {
      add({ severity: 'warning', message: line.slice(0, 2000) });
      lastGeneral = undefined;
    } else if (lastGeneral && /^l\.\d+\b/.test(line)) {
      // TeX's unqualified l.N may refer to an included file. Show the reported
      // context without guessing a path or linking to the wrong author line.
      lastGeneral.message = `${lastGeneral.message} — ${line.slice(0, 300)}`;
      lastGeneral = undefined;
    }
  }
  return rows;
}

async function localSource(reported: string, sourceAbsolute: string, root: string): Promise<string | null> {
  try {
    const normalized = reported.replace(/\\/g, '/');
    if (/^[a-z]:/i.test(normalized) && process.platform !== 'win32') return null;
    // Canonicalize before checking the boundary (Windows short-path aliases,
    // junctions and symlinks can differ lexically from the actual workspace).
    const absolute = await fs.realpath(path.resolve(path.dirname(sourceAbsolute), normalized));
    const relative = path.relative(root, absolute).replace(/\\/g, '/');
    if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) || relative.toLowerCase().split('/').includes('.octave') || !/\.(tex|sty|cls|bib)$/i.test(relative)) return null;
    const source = await resolveExistingDocumentPath(relative, root);
    const canonical = path.relative(root, source.absolute).replace(/\\/g, '/');
    if (canonical.split('/').includes('.octave') || !(await fs.stat(source.absolute)).isFile()) return null;
    return source.relative;
  } catch { return null; }
}
