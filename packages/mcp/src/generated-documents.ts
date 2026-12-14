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
  // Balance a trailing continuation instead of leaving one point on its own.
  for (let i = 1; i < slides.length; i++) {
    const previous = slides[i - 1]!, current = slides[i]!;
    if (current.heading === previous.heading && previous.lines.length === 6 && current.lines.length <= 2 && current.lines.length) {
      current.lines.unshift(...previous.lines.splice(4));
    }
  }
  slides.forEach(({ heading, lines }, index) => {
    const slide = deck.addSlide();
    const ink = '172943', paper = 'FAF8F2', coral = 'FF916F', mint = '84DBC5';
    const cover = (!index || !lines.length) && heading.length <= 85 &&
      lines.length <= 2 && lines.join(' ').length < 180;
    const columns = !cover && [2, 3].includes(lines.length) && lines.every(line => line.length <= 155);
    slide.background = { color: cover ? ink : paper };
    const shape = (x: number, y: number, w: number, h: number, color: string, circle = false) =>
      slide.addShape(circle ? deck.ShapeType.ellipse : deck.ShapeType.rect, {
        x, y, w, h, fill: { color }, line: { transparency: 100 },
      });
    const number = (value: number) => String(value).padStart(2, '0');
    const base = { fontFace: 'Aptos', margin: 0, fit: 'shrink' as const, color: ink };
    if (cover) {
      // Editable horizon illustration, kept entirely clear of the title.
      shape(9.15, 1.18, 3.2, 3.2, coral, true);
      for (let row = 0; row < 7; row++) {
        shape(8.4 + row * .25, 3.28 + row * .39, 4.36 - row * .25, .4, ink);
        shape(8.4 + row * .25, 3.28 + row * .39, 4.36 - row * .25, .19 - row * .022, mint);
      }
      shape(.84, .78, .84, .08, mint);
      slide.addText(heading, { ...base, x: .84, y: 1.12, w: 7.25, h: lines.length ? 2.95 : 4.9,
        color: paper, fontSize: heading.length > 45 ? 35 : 46, bold: true, valign: 'bottom' });
      lines.forEach((line, i) => slide.addText(line, { ...base, x: .86, y: 4.32 + i * 1.1,
        w: 7.2, h: lines.length === 1 ? 2.12 : 1.06, valign: 'top', color: 'C9DBE7', fontSize: 18 }));
    } else {
      shape(.78, .56, .78, .07, 'E35D42');
      slide.addText(heading, { ...base, x: .78, y: .82, w: 11.75, h: 1.34,
        fontSize: heading.length > 80 ? 26 : 33, bold: true });
      lines.forEach((text, i) => {
        const width = 11.8 / lines.length;
        const height = 4.54 / lines.length;
        const x = columns ? .78 + i * width : .78;
        const y = columns ? 2.55 : 2.34 + i * height;
        shape(x, y, columns ? width - .32 : 11.76, columns ? .065 : .012,
          columns ? ['238370', 'E35D42', '587CB5'][i]! : 'C6D2D6');
        slide.addText(number(i + 1), { ...base, x, y: y + .14, w: .74, h: .46,
          fontSize: columns ? 20 : 14, color: '237667', bold: true, objectName: 'Point number' });
        slide.addText(text, columns
          ? { ...base, x, y: 3.42, w: width - .34, h: 3.12, fontSize: 20, valign: 'top' }
          : { ...base, x: 1.6, y: y + .04, w: 10.9, h: height - .08,
            fontSize: lines.length === 1 ? 29 : text.length > 140 ? 15 : 19 });
      });
    }
    slide.addText(number(index + 1) + ' / ' + number(slides.length), { ...base, x: 11.05, y: 7,
      w: 1.5, h: .23, objectName: 'Slide number', color: cover ? mint : '456478', fontSize: 11, align: 'right' });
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
