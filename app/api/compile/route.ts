import { compileDocument, DocumentConflictError, type CompileEngine } from '@trafaelosborn/octave/core';
import { getWorkspace } from '../../lib/workspaces';
import { jsonError, readJsonBody } from '../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      workspaceId?: string;
      path?: string;
      engine?: CompileEngine;
      expectedHash?: string;
    }>(request);
    const workspace = await getWorkspace(body.workspaceId);
    const result = await compileDocument(body.path ?? '', workspace.rootPath, {
      engine: body.engine ?? 'pdflatex',
      ...(body.expectedHash !== undefined ? { expectedHash: body.expectedHash } : {}),
    });
    return Response.json(result, { status: result.ok ? 200 : 422 });
  } catch (error) {
    return jsonError(error, error instanceof DocumentConflictError ? 409 : 400);
  }
}
