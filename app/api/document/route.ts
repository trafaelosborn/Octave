import fs from 'node:fs/promises';
import { readDocument, resolveExistingResearchPath, resolvePdfArtifactPath, documentContentHash, saveVersionedDocument, DocumentConflictError, type RevisionAttribution } from '@trafaelosborn/octave/core';
import { getWorkspace, updateLastDocument } from '../../lib/workspaces';
import { jsonError, readJsonBody } from '../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_DOCUMENT_CHARS = 2_000_000;

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const workspace = await getWorkspace(url.searchParams.get('workspaceId'));
    const document = await readDocument(url.searchParams.get('path') ?? '', workspace.rootPath, MAX_DOCUMENT_CHARS);
    const resolved = await resolveExistingResearchPath(document.path, workspace.rootPath);
    const stat = await fs.stat(resolved.absolute);
    const pdfAvailable = resolved.extension === '.tex'
      ? await safePdfAvailable(document.path, workspace.rootPath)
      : false;

    let editable = document.editable && !document.truncated && !document.path.toLowerCase().startsWith('.octave/versions/');
    const extractionWarnings = [...document.warnings];
    if (editable && stat.size <= 8_000_000) {
      const bytes = await fs.readFile(resolved.absolute);
      if (!Buffer.from(document.content, 'utf8').equals(bytes)) {
        editable = false;
        extractionWarnings.push('The file is not valid UTF-8 or changed while loading; reload before editing.');
      }
    } else if (editable) editable = false;
    await updateLastDocument(workspace.id, document.path);
    return Response.json({
      path: document.path,
      extension: resolved.extension,
      content: document.content,
      readOnly: !editable,
      contentHash: editable ? documentContentHash(document.content) : null,
      extractionWarnings,
      truncated: document.truncated,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      pdfAvailable,
    });
  } catch (error) {
    return jsonError(error, error instanceof DocumentConflictError ? 409 : 400);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{ workspaceId?: string; path?: string; content: string; expectedHash: string | null; change?: {kind: 'save'} | {kind: 'revision'; revision: RevisionAttribution} }>(request);
    const workspace = await getWorkspace(body.workspaceId);
    const result = await saveVersionedDocument(workspace.rootPath, {
      path: body.path ?? '', content: body.content, expectedHash: body.expectedHash,
      ...(body.change ? { change: body.change } : {}),
    });
    try {
      await updateLastDocument(workspace.id, result.path);
    } catch {
      result.historyWarning = [result.historyWarning, 'Saved locally, but the workspace could not remember the last opened document.'].filter(Boolean).join(' ');
    }
    return Response.json(result);
  } catch (error) {
    return jsonError(error, error instanceof DocumentConflictError ? 409 : 400);
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function safePdfAvailable(documentPath: string, workspaceRoot: string): Promise<boolean> {
  try {
    const pdf = await resolvePdfArtifactPath(documentPath, workspaceRoot);
    return await fileExists(pdf.absolute);
  } catch {
    return false;
  }
}
