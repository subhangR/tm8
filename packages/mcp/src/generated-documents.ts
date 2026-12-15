import { existsSync } from 'node:fs';
import { basename, extname } from 'node:path';

const OFFICE = 'application/vnd.openxmlformats-officedocument.';
const types: Readonly<Record<string, string>> = {
  '.pptx': OFFICE + 'presentationml.presentation',
  '.docx': OFFICE + 'wordprocessingml.document',
  '.xlsx': OFFICE + 'spreadsheetml.sheet',
  '.pdf': 'application/pdf', '.html': 'text/html', '.htm': 'text/html', '.csv': 'text/csv',
  '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json',
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.zip': 'application/zip',
};

export function inferMediaType(name: string) {
  return types[extname(name).toLowerCase()];
}

export class DocumentInputError extends Error {}

/** Only load document writers for a request that needs one. Pre-rendered
 * files always take the separate streaming upload path. */
export async function generateDocument(name: string, mime: string, source: string): Promise<Buffer> {
  const title = basename(name, extname(name));
  if (!source.trim()) throw new DocumentInputError('Supply the file content.');
  if (mime === types['.html'] || mime.startsWith('text/') || mime === 'application/json') return Buffer.from(source);
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 5000) throw new DocumentInputError('Use a workspace path for documents over 5,000 lines.');
  if (mime === types['.xlsx']) return workbook(lines);
  const blocks = lines.filter(line => line.trim()).map(line => ({
    heading: /^#{1,3}\s/.test(line), bullet: /^[-*]\s/.test(line),
    text: line.replace(/^(?:#{1,3}|[-*])\s+/, '').trim(),
  }));
  if (mime === types['.docx']) {
    const { Document, Paragraph, HeadingLevel, Packer } = await import('docx');
    const children = blocks.map(block => new Paragraph({
      text: block.text, spacing: { after: 160 },
      ...(block.heading ? { heading: HeadingLevel.HEADING_1 } : {}),
      ...(block.bullet ? { bullet: { level: 0 } } : {}),
    }));
    return Packer.toBuffer(new Document({ title, sections: [{ children }] }));
  }
  if (mime === types['.pdf']) return pdf(title, blocks);
  if (mime === types['.pptx']) return presentation(title, blocks);
  if (/^(?:audio|image|video)\//.test(mime) || mime === 'application/zip' || mime.startsWith(OFFICE)) {
    throw new DocumentInputError('Generate this binary file in the workspace and pass its relative path.');
  }
  return Buffer.from(source);
}

type Block = { heading: boolean; bullet: boolean; text: string };

async function pdf(title: string, blocks: Block[]) {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: title } });
  const output = new Promise<Buffer>((resolve, reject) => {
    const data: Buffer[] = [];
    doc.on('data', chunk => data.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(data)));
  });
  const font = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf',
    'C:/Windows/Fonts/arial.ttf'].find(path => existsSync(path));
  for (const block of blocks) {
    if (block.heading && doc.y > doc.page.height - 140) doc.addPage();
    doc.font(font ?? (block.heading ? 'Helvetica-Bold' : 'Helvetica'))
      .fillColor(block.heading ? '#125C61' : '#182939')
      .fontSize(block.heading ? 22 : 11)
      .text((block.bullet ? '•  ' : '') + block.text, { lineGap: 4, paragraphGap: 10 });
  }
  doc.end();
  return output;
}

async function presentation(title: string, blocks: Block[]) {
  // Node loads the ESM constructor directly. The package also declares a
  // nested CommonJS default for consumers that wrap the namespace.
  const module = await import('pptxgenjs');
  const Presentation = (typeof module.default === 'function' ? module.default : module.default.default) as typeof module.default.default;
  const deck = new Presentation();
  deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  const slides: { heading: string; lines: string[] }[] = [];
  for (const block of blocks) {
    let current = slides.at(-1);
    if (block.heading || !current || current.lines.length >= 6) {
      current = { heading: block.heading ? block.text : current?.heading ?? title, lines: [] };
      slides.push(current);
    }
    if (!block.heading) current.lines.push(block.text);
    if (slides.length > 80 || block.text.length > (block.heading ? 140 : 300)) {
      throw new DocumentInputError('Use up to 80 slides with short titles and points, or pass a prepared .pptx path.');
    }
  }
  slides.forEach(({ heading, lines }, index) => {
    const slide = deck.addSlide();
    slide.background = { color: 'F6F8F7' };
    slide.addText(heading, { x: 0.8, y: lines.length ? 0.6 : 2.4, w: 11.7, h: lines.length ? 1.1 : 2.6,
      color: '134E52', fontSize: lines.length ? 32 : 44, bold: true, margin: 0, fit: 'shrink' });
    lines.forEach((text, i) => slide.addText(text, {
      x: 0.82, y: 1.98 + i * 0.82, w: 11.6, h: 0.76, margin: 0, color: '203848', fontSize: 19,
      bullet: { indent: 24 }, paraSpaceAfter: 4, fit: 'shrink',
    }));
    slide.addText(String(index + 1).padStart(2, '0'), { x: 11.9, y: 6.95, w: 0.6, h: 0.24,
      objectName: 'Slide number', color: '567174', fontSize: 11, align: 'right', margin: 0 });
  });
  return Buffer.from(await deck.write({ outputType: 'nodebuffer', compression: true }) as Uint8Array);
}

async function workbook(lines: string[]) {
  const { default: Excel } = await import('exceljs');
  const book = new Excel.Workbook();
  let sheet: import('exceljs').Worksheet | undefined;
  let name = 'Sheet 1';
  let cells = 0;
  for (const line of lines) {
    if (/^#\s/.test(line) && !line.includes('\t')) {
      name = line.slice(2).trim();
      sheet = undefined;
      continue;
    }
    if (!line.trim()) continue;
    if (!sheet) {
      if (book.worksheets.length >= 24 || !name || name.length > 31 || /[\\/?*:[\]]/.test(name)
        || book.worksheets.some(s => s.name.toLowerCase() === name.toLowerCase())) {
        throw new DocumentInputError('Use up to 24 worksheets with distinct, valid Excel names of 1–31 characters.');
      }
      sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    }
    const fields = line.split('\t');
    cells += fields.length;
    if (fields.length > 128 || cells > 25_000 || fields.some(field => field.length > 32_767)) {
      throw new DocumentInputError('Use a prepared .xlsx path for larger datasets.');
    }
    const row = sheet.addRow(fields.map(value =>
      sheet!.rowCount && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.length <= 15 ? Number(value) : value));
    fields.forEach((field, i) => {
      const column = sheet!.getColumn(i + 1);
      column.width = Math.max(column.width || 12, Math.min(50, field.length + 4));
    });
    if (row.number === 1) {
      row.height = 24;
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF125C61' } };
      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };
    }
  }
  if (!book.worksheets.length) throw new DocumentInputError('Include tab-separated data after the worksheet name.');
  return Buffer.from(await book.xlsx.writeBuffer());
}
