import { checkpointDocument, listDocumentVersions, readDocumentVersion, restoreDocumentVersion, DocumentConflictError } from '@trafaelosborn/octave/core';
import { getWorkspace } from '../../lib/workspaces';
import { jsonError, readJsonBody } from '../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const workspace = await getWorkspace(params.get('workspaceId'));
    const documentPath = params.get('path') ?? '';
    const id = params.get('versionId');
    return Response.json(id
      ? await readDocumentVersion(workspace.rootPath, documentPath, id)
      : await listDocumentVersions(workspace.rootPath, documentPath, Number(params.get('offset') ?? 0), Number(params.get('limit') ?? 50)));
  } catch (error) {
    return jsonError(error, error instanceof DocumentConflictError ? 409 : 400);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{ workspaceId?: string; path?: string; action?: string; expectedHash: string; label?: string; versionId?: string }>(request);
    const workspace = await getWorkspace(body.workspaceId);
    const documentPath = body.path ?? '';
    if (body.action === 'checkpoint') {
      return Response.json({ version: await checkpointDocument(workspace.rootPath, documentPath, body.expectedHash, body.label ?? '') });
    }
    if (body.action === 'restore') {
      return Response.json(await restoreDocumentVersion(workspace.rootPath, { path: documentPath, expectedHash: body.expectedHash, versionId: body.versionId ?? '' }));
    }
    throw new Error('Unknown history action.');
  } catch (error) {
    return jsonError(error, error instanceof DocumentConflictError ? 409 : 400);
  }
}
