import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { TM8_UPLOAD_TOKEN_HEADER } from '@tm8/contract';
import { Tm8ToolRouter } from '../src/tools.js';
import { HttpCatalogClient } from '../src/catalog-client.js';
import { generateDocument, inferMediaType } from '../src/generated-documents.js';

const content = '# Review\n- Revenue grew by 24%\n# Next quarter\n- Expand partnerships';

it.each(['pptx', 'docx', 'pdf', 'xlsx', 'html'])('creates %s bytes and uploads through the session and slot grants', async ext => {
  const uploadId = '019f0000-0000-7000-8000-000000000101';
  const fileId = '019f0000-0000-7000-8000-000000000102';
  const name = 'review.' + ext;
  const mime = inferMediaType(name);
  const requests: { method: string; path: string; auth?: string; slot?: string | string[]; data: Buffer }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ method: req.method!, path: req.url!, auth: req.headers.authorization,
      slot: req.headers[TM8_UPLOAD_TOKEN_HEADER], data: Buffer.concat(chunks) });
    const data = req.url!.endsWith('complete') ? { entity: { id: fileId } } :
      { uploadId, token: 'test-slot', uploadUrl: '/v2/files/uploads/' + uploadId + '/content' };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    const client = new HttpCatalogClient({ baseUrl: 'http://127.0.0.1:' + address.port, token: 'test-session' });
    const router = new Tm8ToolRouter(client, { mode: 'ask', spaceId: 'space-a' });
    const source = ext === 'xlsx' ? '# Report\nMonth\tSales\nMay\t1250\n# Pipeline\nCompany\tId\nStudio\t0012'
      : ext === 'html' ? '<!doctype html><h1>Dashboard</h1>' : content;
    const result = await router.call('file_create', { name, content: source });
    expect(result.structuredContent).toMatchObject({ tool: 'file_create', fileEntityId: fileId, name, mimeType: mime });
    expect(requests.map(r => r.method)).toEqual(['POST', 'PUT', 'POST']);
    expect(requests.every(r => r.auth === 'Bearer test-session')).toBe(true);
    expect(requests[1]!.slot).toBe('test-slot');
    const data = requests[1]!.data;
    expect(JSON.parse(requests[0]!.data.toString())).toMatchObject({
      spaceId: 'space-a', name, mime, sizeBytes: data.length, checksumSha256: createHash('sha256').update(data).digest('hex'),
    });
    expect(JSON.stringify(result)).not.toMatch(/test-session|test-slot/);
    if (ext === 'html') expect(data.toString()).toBe(source);
    else if (ext === 'pdf') expect(data.subarray(0, 5).toString()).toBe('%PDF-');
    else {
      expect(data.subarray(0, 2).toString()).toBe('PK');
      expect(data.includes(ext === 'docx' ? 'word/document.xml' : ext === 'pptx' ? 'ppt/slides/slide2.xml' : 'xl/workbook.xml')).toBe(true);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

it('preserves numeric values, leading zeros and literal user strings in different worksheets', async () => {
  const { default: Excel } = await import('exceljs');
  const book = new Excel.Workbook();
  const bytes = await generateDocument('data.xlsx', inferMediaType('data.xlsx')!,
    '# Sales\nMonth\tTotal\nMay\t1250.50\n# Leads\nID\tNote\n0012\t=1+1');
  await book.xlsx.load(bytes);
  expect(book.getWorksheet('Sales')?.getCell('B2').value).toBe(1250.5);
  expect(book.getWorksheet('Leads')?.getCell('A2').value).toBe('0012');
  expect(book.getWorksheet('Leads')?.getCell('B2').value).toBe('=1+1');
});

it('refuses to send session or slot credentials to an unrelated upload URL', async () => {
  const client = new HttpCatalogClient({
    baseUrl: 'http://127.0.0.1:4610', token: 'session',
    fetchImpl: async () => { throw new Error('Unexpected transfer'); },
  });
  async function* bytes() { yield Buffer.from('a'); }
  await expect(client.transferFile({ uploadId: 'test', uploadUrl: 'https://example.org/v2/files/uploads/test/content',
    expiresAt: '2027-01-01T00:00:00Z', token: 'slot', maxSizeBytes: 12 }, bytes(), 1))
    .rejects.toMatchObject({ code: 'protocol_error' });
});
