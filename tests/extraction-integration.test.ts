import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractDocument } from '../src/core/extract.js';

describe('real research document extraction', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'octave-real-extract-'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('extracts actual RTF content without a mocked parser', async () => {
    const file = path.join(root, 'notes.rtf');
    await fs.writeFile(file, String.raw`{\rtf1\ansi A reproducible research finding.}`);
    const result = await extractDocument(file);
    expect(result).toMatchObject({ kind: 'office', truncated: false });
    expect(result.content).toContain('A reproducible research finding.');
  }, 30_000);

  it('extracts selectable text from an actual PDF without a mocked parser', async () => {
    const file = path.join(root, 'paper.pdf');
    await fs.writeFile(file, textPdf());
    const result = await extractDocument(file);
    expect(result).toMatchObject({ kind: 'pdf', truncated: false });
    expect(result.content).toContain('Reproducible research');
  }, 30_000);
});

function textPdf(): Buffer {
  const stream = 'BT /F1 12 Tf 72 720 Td (Reproducible research) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(body);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}
