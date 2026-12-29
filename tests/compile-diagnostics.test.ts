import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { parseCompileDiagnostics } from '../src/core/compile-diagnostics.js';

let root: string;
let paper: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(),'octave-diagnostics-'));
  paper = path.join(root, 'paper.tex');
  await fs.writeFile(paper,'source');
  await fs.mkdir(path.join(root,'sections'));
  await fs.writeFile(path.join(root,'sections','proof detail.tex'), 'proof');
});
afterEach(async () => { await fs.rm(root,{recursive:true,force:true}); });
it('locates pdfLaTeX, LuaLaTeX, and Tectonic file-line diagnostics, including spaces and absolute paths', async () => {
  const log = [
    './paper.tex:12: Undefined control sequence.',
    'error: sections/proof detail.tex:9:3: Missing $ inserted',
    'warning: ' + paper + ':2: Underfull box',
    './paper.tex:12: Undefined control sequence.',
  ].join('\n');
  expect(await parseCompileDiagnostics(log,paper,root)).toEqual([
    {severity:'error',message:'Undefined control sequence.',path:'paper.tex',line:12},
    {severity:'error',message:'Missing $ inserted',path:'sections/proof detail.tex',line:9,column:3},
    {severity:'warning',message:'Underfull box',path:'paper.tex',line:2},
  ]);
});
it('never links external, missing, or unqualified log locations', async () => {
  const log = '../escape.tex:1: Error\n/firmware/private.tex:5: Error\n! Fatal error\nl.42 \\broken\nLaTeX Warning: something on input line 6.';
  const rows = await parseCompileDiagnostics(log,paper,root);
  expect(rows).toHaveLength(4);
  expect(rows.every((row) => row.path === undefined)).toBe(true);
  expect(rows[2]!.message).toContain('l.42');
});
it.skipIf(process.platform === 'win32')('never links a workspace symlink to an outside source', async () => {
  const external = await fs.mkdtemp(path.join(os.tmpdir(),'octave-external-'));
  try {
    await fs.writeFile(path.join(external, 'outside.tex'),'outside');
    await fs.symlink(path.join(external,'outside.tex'),path.join(root,'link.tex'));
    expect((await parseCompileDiagnostics('link.tex:7: Error',paper,root))[0]?.path).toBeUndefined();
  } finally { await fs.rm(external,{recursive:true,force:true}); }
});

it('resolves a workspace-directory alias before determining whether a diagnostic is local', async () => {
  const outer = await fs.mkdtemp(path.join(os.tmpdir(),'octave-diag-alias-'));
  const alias = path.join(outer,'alias');
  try {
    await fs.symlink(root,alias,process.platform === 'win32' ? 'junction' : 'dir');
    const throughAlias = path.join(alias,'paper.tex');
    expect(await parseCompileDiagnostics(`./paper.tex:7: Error\n${throughAlias}:8: Error`,throughAlias,alias)).toEqual([
      {severity:'error',message:'Error',path:'paper.tex',line:7},
      {severity:'error',message:'Error',path:'paper.tex',line:8},
    ]);
  } finally { await fs.rm(outer,{recursive:true,force:true}); }
});
