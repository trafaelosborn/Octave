import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { GET as getDocument, PUT } from '../app/api/document/route.js';
import { GET as getHistory, POST as history } from '../app/api/history/route.js';
import { POST as revise } from '../app/api/revise/route.js';

const workspace = vi.hoisted(() => ({ id: 'test', rootPath: '' }));
vi.mock('../app/lib/workspaces', () => ({
  getWorkspace: async () => workspace,
  updateLastDocument: async () => {},
}));
const documentPath = 'paper.tex';
const query = '?workspaceId=test&path=paper.tex';
const request = (body: object, method = 'POST') => new Request('http://localhost/api', {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspaceId: 'test', path: documentPath, ...body }),
});
beforeEach(async () => {
  workspace.rootPath = await fs.mkdtemp(path.join(os.tmpdir(), 'octave-history-api-'));
  await fs.writeFile(path.join(workspace.rootPath, documentPath), 'Original α\r\n');
});
afterEach(async () => { await fs.rm(workspace.rootPath, { recursive: true, force: true }); });

it('uses exact hashes across load, named checkpoint, propose, apply, conflict, list and restore', async () => {
  const opened = await (await getDocument(new Request('http://localhost/api/document' + query))).json();
  expect(opened.content).toBe('Original α\r\n');
  expect(opened.contentHash).toMatch(/^[a-f0-9]{64}$/);
  const named = await history(request({ action: 'checkpoint', label:'First', expectedHash: opened.contentHash }));
  expect(named.status).toBe(200);
  const checkpoint = (await named.json()).version;
  const response = await revise(request({ instruction: 'clarify', provider: 'demo', expectedHash: opened.contentHash }));
  expect(response.status).toBe(200);
  const proposal = await response.json();
  expect(proposal).toMatchObject({ before: opened.content, baseHash: opened.contentHash, workspaceId: 'test', providerId:'demo' });
  const saved = await PUT(request({ expectedHash: proposal.baseHash, content: proposal.after, change: { kind:'revision', revision:{ providerId:'demo', modelId:'demo', instruction: 'clarify', totalHunks:1, selectedHunks:['hunk-0-1-1'] } } }, 'PUT'));
  expect(saved.status).toBe(200);
  const result = await saved.json();
  const stale = await PUT(request({ expectedHash: opened.contentHash, content: 'must not overwrite' }, 'PUT'));
  expect(stale.status).toBe(409);
  expect((await revise(request({ instruction: 'stale', provider:'demo', expectedHash: opened.contentHash }))).status).toBe(409);
  expect((await PUT(request({ content: 'missing hash' }, 'PUT'))).status).toBe(400);
  const list = await (await getHistory(new Request('http://localhost/api/history' + query))).json();
  expect(list.versions.map((item: {kind: string}) => item.kind)).toEqual(['revision','checkpoint']);
  const restored = await history(request({ action:'restore', versionId: checkpoint.id, expectedHash: result.contentHash }));
  expect(restored.status).toBe(200);
  expect((await restored.json()).content).toBe(opened.content);
  const detail = await (await getHistory(new Request('http://localhost/api/history' + query + '&versionId=' + checkpoint.id))).json();
  expect(detail.content).toBe(opened.content);
});
