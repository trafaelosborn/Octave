import fs from 'node:fs/promises';
import path from 'node:path';
import { resolvePdfArtifactPath, hasCurrentCompiledPdf } from '@trafaelosborn/octave/core';
import { getWorkspace } from '../../lib/workspaces';
import { jsonError } from '../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const workspace = await getWorkspace(url.searchParams.get('workspaceId'));
    const documentPath = url.searchParams.get('path') ?? '';
    if (!await hasCurrentCompiledPdf(documentPath, workspace.rootPath, url.searchParams.get('sourceHash') ?? undefined)) throw new Error('No current compiled PDF. Compile the saved manuscript first.');
    const pdf = await resolvePdfArtifactPath(documentPath, workspace.rootPath);
    const data = await fs.readFile(pdf.absolute);
    const filename = `${path.basename(pdf.source.relative, pdf.source.extension)}.pdf`;
    return new Response(data, {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Disposition': `inline; filename="${filename.replace(/"/g, '')}"`,
        'Content-Type': 'application/pdf',
      },
    });
  } catch (error) {
    return jsonError(error, 404);
  }
}
