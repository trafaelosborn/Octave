import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveExistingDocumentPath, resolvePdfArtifactPath } from './path.js';
import { documentContentHash, readCompilationReceipt, withDocumentCompilation, DocumentConflictError, type CompilationReceipt } from './document-history.js';
import { parseCompileDiagnostics, type CompileDiagnostic } from './compile-diagnostics.js';

export type CompileEngine = 'pdflatex' | 'lualatex' | 'tectonic';

export interface CompilePass {
  pass: number;
  ok: boolean;
  code: number | null;
  durationMs: number;
  rerunRequested: boolean;
}

export interface CompileResult {
  ok: boolean;
  code: number | null;
  log: string;
  passes: CompilePass[];
  rerunRequested: boolean;
  pdfAvailable: boolean;
  pdfPath: string;
  sourceHash: string;
  diagnostics: CompileDiagnostic[];
}

export interface CompileOptions {
  engine?: CompileEngine;
  maxPasses?: number;
  timeoutMs?: number;
  texPath?: string;
  expectedHash?: string;
}

const ENGINES = new Set<CompileEngine>(['pdflatex', 'lualatex', 'tectonic']);
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_PASSES = 3;
const MAX_COMPILER_OUTPUT_CHARS = 1_000_000;

export async function compileDocument(
  documentPath: string,
  workspaceRoot: string,
  options: CompileOptions = {},
): Promise<CompileResult> {
  const engine = options.engine ?? 'pdflatex';
  if (!ENGINES.has(engine)) {
    throw new Error('Engine must be pdflatex, lualatex, or tectonic.');
  }

  const maxPasses = options.maxPasses ?? DEFAULT_MAX_PASSES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(maxPasses) || maxPasses < 1 || maxPasses > 10) {
    throw new Error('maxPasses must be an integer between 1 and 10.');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new Error('timeoutMs must be positive.');
  }

  const source = await resolveExistingDocumentPath(documentPath, workspaceRoot);
  if (source.extension !== '.tex') {
    throw new Error('Only .tex documents can be compiled.');
  }
  return withDocumentCompilation(workspaceRoot, source.relative, options.expectedHash, async (context) => {
    const pdf = await resolvePdfArtifactPath(context.relative, workspaceRoot);
    const prior = await pdfFingerprint(pdf.absolute);
    await context.receipt('building');
    try {
      const result = await runCompilation(engine, context.absolute, { ...options, maxPasses, timeoutMs });
      const diagnostics = await parseCompileDiagnostics(result.log, context.absolute, workspaceRoot);
      let unchanged = true;
      try { await context.assertUnchanged(); } catch (error) {
        if (!(error instanceof DocumentConflictError)) throw error;
        unchanged = false;
      }
      const artifact = await pdfFingerprint(pdf.absolute);
      const generated = artifact && (!prior || !sameFingerprint(prior, artifact));
      const ok = result.ok && unchanged && !!generated;
      let log = result.log;
      if (!unchanged) log += '\n\nThe source changed during compilation. Reload and compile again.';
      else if (result.ok && !generated) log += '\n\nThe compiler exited successfully but did not produce a fresh PDF.';
      if (!ok && !diagnostics.some((item) => item.severity === 'error')) {
        diagnostics.push({ severity: 'error', message: !unchanged ? 'Manuscript changed during compilation.' :
          result.ok ? 'No fresh PDF was produced.' : 'Compilation failed. See the raw log for details.' });
      }
      await context.receipt(ok ? 'success' : 'failed', ok ? artifact! : undefined);
      return { ...result, ok, log, diagnostics, sourceHash: context.sourceHash, pdfAvailable: ok, pdfPath: pdf.relative };
    } catch (error) {
      await context.receipt('failed').catch(() => {});
      throw error;
    }
  });
}

/** Imported PDFs without a receipt may be newer than the source; an Octave-produced
 * artifact must match a successful receipt for the exact current source and PDF. */
export async function hasCurrentCompiledPdf(documentPath: string, workspaceRoot: string, expectedHash?: string): Promise<boolean> {
  try {
    const source = await resolveExistingDocumentPath(documentPath, workspaceRoot);
    const pdf = await resolvePdfArtifactPath(documentPath, workspaceRoot);
    const artifact = await pdfFingerprint(pdf.absolute);
    if (!artifact) return false;
    const receipt = await readCompilationReceipt(workspaceRoot, documentPath);
    const stat = await fs.stat(source.absolute);
    if (stat.size > 8_000_000) return false;
    const sourceHash = documentContentHash(await fs.readFile(source.absolute));
    if (expectedHash !== undefined && sourceHash !== expectedHash) return false;
    return receipt ? receipt.state === 'success' && receipt.sourceHash === sourceHash && !!receipt.artifact && sameFingerprint(receipt.artifact, artifact)
      : artifact.mtimeMs >= stat.mtimeMs;
  } catch { return false; }
}

async function pdfFingerprint(file: string): Promise<NonNullable<CompilationReceipt['artifact']> | null> {
  try {
    const handle = await fs.open(file, 'r');
    try {
      const stat = await handle.stat();
      const header = Buffer.alloc(5);
      if (!stat.isFile() || stat.size < 5 || (await handle.read(header, 0, 5, 0)).bytesRead !== 5 || header.toString('ascii') !== '%PDF-') return null;
      return { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
    } finally { await handle.close(); }
  } catch { return null; }
}
function sameFingerprint(a: NonNullable<CompilationReceipt['artifact']>, b: NonNullable<CompilationReceipt['artifact']>): boolean {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function runCompilation(
  engine: CompileEngine,
  absolutePath: string,
  options: Required<Pick<CompileOptions, 'maxPasses' | 'timeoutMs'>> & CompileOptions,
): Promise<Omit<CompileResult, 'pdfAvailable' | 'pdfPath' | 'sourceHash' | 'diagnostics'>> {
  const maxPasses = engine === 'tectonic' ? 1 : options.maxPasses;
  const passes: CompilePass[] = [];
  const logs: string[] = [];
  let lastCode: number | null = null;
  let ok = false;

  for (let pass = 1; pass <= maxPasses; pass += 1) {
    const result = await runSinglePass(engine, absolutePath, options);
    const rerunRequested = engine !== 'tectonic' && shouldRerun(result.log);

    passes.push({
      pass,
      ok: result.ok,
      code: result.code,
      durationMs: result.durationMs,
      rerunRequested,
    });
    logs.push(formatPassLog(pass, result));
    lastCode = result.code;
    ok = result.ok;

    if (!result.ok || !rerunRequested) break;
  }

  const finalPass = passes.at(-1);
  const capped = Boolean(finalPass?.ok && finalPass.rerunRequested && passes.length >= maxPasses);
  const capMessage = capped
    ? `\n\nLaTeX still requested another rerun after ${maxPasses} passes.`
    : '';

  return {
    ok,
    code: lastCode,
    log: `${logs.join('\n\n')}${capMessage}`.trim(),
    passes,
    rerunRequested: capped,
  };
}

function runSinglePass(
  engine: CompileEngine,
  absolutePath: string,
  options: Required<Pick<CompileOptions, 'timeoutMs'>> & CompileOptions,
): Promise<{ ok: boolean; code: number | null; log: string; durationMs: number }> {
  return new Promise((resolve) => {
    const args = engine === 'tectonic'
      ? ['--keep-logs', '--keep-intermediates', path.basename(absolutePath)]
      : ['-interaction=nonstopmode', '-halt-on-error', '-file-line-error', path.basename(absolutePath)];

    const env = { ...process.env };
    if (options.texPath) {
      const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
      env[pathKey] = [options.texPath, env[pathKey] ?? ''].filter(Boolean).join(path.delimiter);
    }

    const startedAt = Date.now();
    const processHandle = spawn(engine, args, {
      cwd: path.dirname(absolutePath),
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let log = '';
    let settled = false;
    let interrupted = '';

    const finish = (passOk: boolean, code: number | null, extra = ''): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: passOk,
        code,
        log: `${log}${extra}`.trim(),
        durationMs: Date.now() - startedAt,
      });
    };

    const timer = setTimeout(() => {
      interrupted = `\nTimed out after ${Math.round(options.timeoutMs / 1000)} seconds.`;
      processHandle.kill('SIGKILL');
    }, options.timeoutMs);

    const appendOutput = (data: Buffer): void => {
      if (interrupted) return;
      log += data.toString();
      if (log.length <= MAX_COMPILER_OUTPUT_CHARS) return;
      log = `${log.slice(0, MAX_COMPILER_OUTPUT_CHARS)}\n[Compiler output truncated at ${MAX_COMPILER_OUTPUT_CHARS.toLocaleString()} characters.]`;
      interrupted = '\nCompiler output limit exceeded.';
      processHandle.kill('SIGKILL');
    };
    processHandle.stdout.on('data', appendOutput);
    processHandle.stderr.on('data', appendOutput);
    processHandle.on('error', (error) => finish(false, null, `\n${error.message}`));
    processHandle.on('close', (code) => finish(!interrupted && code === 0, code, interrupted));
  });
}

function shouldRerun(log: string): boolean {
  return [
    /Rerun to get (cross-references|outlines) right/i,
    /LaTeX Warning: Label\(s\) may have changed/i,
    /LaTeX Warning: Citation\(s\) may have changed/i,
    /Package rerunfilecheck Warning: File .* has changed/i,
    /Package biblatex Warning: Please \(re\)run/i,
    /There were undefined references/i,
  ].some((pattern) => pattern.test(log));
}

function formatPassLog(
  pass: number,
  result: { ok: boolean; code: number | null; log: string; durationMs: number },
): string {
  const seconds = (result.durationMs / 1000).toFixed(1);
  return [
    `===== LaTeX pass ${pass} (${result.ok ? 'ok' : `failed, code ${result.code ?? 'none'}`}, ${seconds}s) =====`,
    result.log || '(no compiler output)',
  ].join('\n');
}
