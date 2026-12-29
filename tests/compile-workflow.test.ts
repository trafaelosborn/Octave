import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileDocument, hasCurrentCompiledPdf } from '../src/core/compile.js';
import { documentContentHash, saveVersionedDocument, restoreDocumentVersion, readCompilationReceipt, failedRevisionParent, listDocumentVersions } from '../src/core/document-history.js';

const mock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mock.spawn }));
const original = '\\documentclass{article}\r\n\\begin{document}\r\nHello\r\n\\end{document}\r\n';
const broken = original.replace('Hello','\\undefinedOctaveCommand');
const hash = documentContentHash;

describe('version-aware compile workflow', () => {
  let root: string;
  let pdf: string;
  let source: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(),'octave-compile-flow-'));
    pdf = path.join(root,'paper.pdf'); source = path.join(root,'paper.tex');
    await fs.writeFile(source,original);
    mock.spawn.mockReset();
    mock.spawn.mockImplementation((_engine, _args, _options) => {
      const child = Object.assign(new EventEmitter(), {stdout:new EventEmitter(),stderr:new EventEmitter(),kill:vi.fn()});
      void (async () => {
        try {
          const content = await fs.readFile(source,'utf8');
          if (content.includes('undefinedOctaveCommand')) {
            // Simulate a failed compiler leaving the previous artifact in place.
            child.stdout.emit('data',Buffer.from('./paper.tex:3: Undefined control sequence.\nl.3 \\undefinedOctaveCommand'));
            child.emit('close',1);
          } else {
            await fs.writeFile(pdf,'%PDF-1.7\n' + Date.now() + '\n' + Math.random());
            child.stdout.emit('data',Buffer.from('Output written on paper.pdf'));
            child.emit('close',0);
          }
        } catch (error) { child.emit('error',error); }
      })();
      return child;
    });
  });
  afterEach(async () => { await fs.rm(root,{recursive:true,force:true}); });

  it('saves revision provenance, hides old PDFs on failure, restores the exact parent, recompiles and preserves history', async () => {
    const baselineBuild = await compileDocument('paper.tex',root,{expectedHash:hash(original)});
    expect(baselineBuild.ok).toBe(true);
    expect(await hasCurrentCompiledPdf('paper.tex',root,hash(original))).toBe(true);
    const revision = await saveVersionedDocument(root,{path:'paper.tex',content:broken,expectedHash:hash(original),change:{kind:'revision',revision:{
      providerId:'demo',instruction:'Test failure',selectedHunks:['hunk-0-2-2'],totalHunks:1,
      lineSelection:{ranges:[{kind:'remove',start:3,end:3},{kind:'add',start:3,end:3}],accepted:2,total:4},
    }}});
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(false);
    const failure = await compileDocument('paper.tex',root,{expectedHash:revision.contentHash});
    expect(failure.ok).toBe(false);
    expect(failure.pdfAvailable).toBe(false);
    expect(await fs.readFile(pdf,'utf8')).toMatch(/^%PDF-/);
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(false);
    expect(failure.diagnostics).toContainEqual({severity:'error',path:'paper.tex',line:3,message:'Undefined control sequence.'});
    expect((await readCompilationReceipt(root,'paper.tex'))?.state).toBe('failed');
    expect(await failedRevisionParent(root,'paper.tex',revision.contentHash)).toBe(revision.version!.parentId);
    const restored = await restoreDocumentVersion(root,{path:'paper.tex',versionId:revision.version!.parentId!,expectedHash:revision.contentHash});
    expect(restored.content).toBe(original);
    const rebuilt = await compileDocument('paper.tex',root,{expectedHash:restored.contentHash});
    expect(rebuilt.ok).toBe(true);
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(true);
    expect(await failedRevisionParent(root,'paper.tex',restored.contentHash)).toBeNull();
    const list = await listDocumentVersions(root,'paper.tex');
    expect(list.versions.map((item) => item.kind)).toEqual(['restore','revision','baseline']);
    expect(list.versions[1]?.revision?.lineSelection?.accepted).toBe(2);
  });

  it('rejects stale compile before spawning and never reports an old PDF as fresh after a no-output success', async () => {
    await expect(compileDocument('paper.tex',root,{expectedHash:hash('stale')})).rejects.toThrow('changed on disk');
    expect(mock.spawn).not.toHaveBeenCalled();
    expect((await compileDocument('paper.tex',root)).ok).toBe(true);
    mock.spawn.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {stdout:new EventEmitter(),stderr:new EventEmitter(),kill:vi.fn()});
      queueMicrotask(() => child.emit('close',0));
      return child;
    });
    const result = await compileDocument('paper.tex',root);
    expect(result.ok).toBe(false);
    expect(result.log).toContain('did not produce a fresh PDF');
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(false);
  });

  it('holds the save lock during compile and invalidates a build if an outside process changes the source', async () => {
    let child: EventEmitter;
    mock.spawn.mockImplementation(() => child = Object.assign(new EventEmitter(), {stdout:new EventEmitter(),stderr:new EventEmitter(),kill:vi.fn()}));
    const compiling = compileDocument('paper.tex',root,{expectedHash:hash(original)});
    await vi.waitFor(() => expect(mock.spawn).toHaveBeenCalled());
    await expect(saveVersionedDocument(root,{path:'paper.tex',content:broken,expectedHash:hash(original)})).rejects.toThrow('operation in progress');
    await fs.writeFile(source,broken);
    await fs.writeFile(pdf,'%PDF-1.7\nfake');
    child!.emit('close',0);
    const result = await compiling;
    expect(result.ok).toBe(false);
    expect(result.log).toContain('source changed during compilation');
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(false);
  });

  it('does not trust a successful receipt after the output PDF is replaced', async () => {
    expect((await compileDocument('paper.tex',root)).ok).toBe(true);
    await fs.writeFile(pdf,'%PDF-1.7\nother artifact');
    expect(await hasCurrentCompiledPdf('paper.tex',root)).toBe(false);
  });

  it('rejects inconsistent line attribution before writing the manuscript', async () => {
    await expect(saveVersionedDocument(root,{path:'paper.tex',content:broken,expectedHash:hash(original),change:{kind:'revision',revision:{
      providerId:'demo',instruction:'Test',selectedHunks:['hunk-0-2-2'],totalHunks:1,
      lineSelection:{ranges:[{kind:'remove',start:3,end:3}],accepted:2,total:2},
    }}})).rejects.toThrow('count does not match');
    expect(await fs.readFile(source,'utf8')).toBe(original);
  });
});
