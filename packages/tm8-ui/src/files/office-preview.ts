import { unzip, type Unzipped } from 'fflate';

type Paragraph = { text: string; heading: boolean; bullet: boolean };
export type OfficePreview =
  | { kind: 'word'; paragraphs: Paragraph[] }
  | { kind: 'slides'; pages: string[][]; layouts?: (SlideLayout | null)[] }
  | { kind: 'sheets'; sheets: { name: string; rows: string[][] }[] };

// Read only the text and grid parts. No embedded objects, fonts, macros,
// linked resources or formulas are executed or sent to a hosted viewer.
const visibleXml = /^(word\/document|ppt\/presentation|ppt\/slides\/slide\d+|xl\/(workbook|sharedStrings|worksheets\/sheet\d+))\.xml$/;
function unpack(bytes: Uint8Array, signal: AbortSignal) {
  return new Promise<Unzipped>((resolve, reject) => {
    let remaining = 8 * 1024 * 1024;
    let count = 0;
    const cancel = unzip(bytes, {
      filter(entry) {
        if (!visibleXml.test(entry.name)) return false;
        remaining -= entry.originalSize;
        if (remaining < 0 || ++count > 128) return false;
        return true;
      },
    }, (error, files) => {
      if (error || remaining < 0 || count > 128) reject(new Error('Office preview unavailable'));
      else resolve(files);
    });
    signal.addEventListener('abort', () => { cancel(); reject(signal.reason); }, { once: true });
  });
}

function xml(data: Uint8Array) {
  const source = new TextDecoder().decode(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('Unsupported XML');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid XML');
  return doc;
}
function all(node: Document | Element, name: string) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}
function text(node: Element) {
  return all(node, 't').map(run => run.textContent).join('');
}
function cellText(cell: Element, strings: string[]) {
  const value = all(cell, 'v')[0]?.textContent ?? '';
  switch (cell.getAttribute('t')) {
    case 's': return strings[Number(value)] ?? '';
    case 'inlineStr': return text(cell);
    case 'b': return value === '1' ? 'TRUE' : 'FALSE';
    default: return value;
  }
}
function readRow(row: Element, strings: string[]) {
  const values: string[] = [];
  for (const cell of all(row, 'c')) {
    const letters = /^[A-Z]+/.exec(cell.getAttribute('r') ?? '')?.[0];
    let column = 0;
    for (const letter of letters ?? '') column = column * 26 + letter.charCodeAt(0) - 64;
    if (!column) column = values.length + 1;
    if (column > 128) throw new Error('Sheet too wide for a preview');
    while (values.length < column - 1) values.push('');
    values[column - 1] = cellText(cell, strings);
  }
  return values;
}

// A small, inert subset of DrawingML for editable decks. Never inject XML,
// load relationships, or copy arbitrary style values from the document.
export type SlideLayout = {
  background: string;
  shapes: Array<{
    x: number; y: number; width: number; height: number;
    fill?: string | undefined; circle: boolean; text: string;
    size: number; bold: boolean; center: boolean; right: boolean;
    color?: string | undefined; anchor?: string | null | undefined;
  }>;
};
function slideLayout(doc: Document): SlideLayout | null {
  const color = (node?: Element) => {
    const hex = node && all(node, 'srgbClr')[0]?.getAttribute('val');
    return hex && /^[\da-f]{6}$/i.test(hex) ? '#' + hex : undefined;
  };
  const background = color(all(doc, 'bg')[0]);
  const shapes = all(doc, 'sp');
  if (!background || !shapes.length || shapes.length > 180 ||
    ['pic', 'graphicFrame', 'grpSp', 'cxnSp'].some(kind => all(doc, kind).length)) return null;
  const layout: SlideLayout = { background, shapes: [] };
  for (const shape of shapes) {
    const props = all(shape, 'spPr')[0];
    if (!props) return null;
    const off = all(props, 'off')[0], ext = all(props, 'ext')[0];
    const geom = all(props, 'prstGeom')[0]?.getAttribute('prst');
    if (!off || !ext || (geom !== 'rect' && geom !== 'ellipse')) return null;
    // Wide PowerPoint canvas in English Metric Units.
    const x = Number(off.getAttribute('x')) / 121920;
    const y = Number(off.getAttribute('y')) / 68580;
    const width = Number(ext.getAttribute('cx')) / 121920;
    const height = Number(ext.getAttribute('cy')) / 68580;
    if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 100.1 && y + height <= 100.1)) return null;
    const value = all(shape, 'p').map(text).join('\n');
    const run = all(shape, 'rPr')[0];
    const size = Number(run?.getAttribute('sz')) / 960;
    const align = all(shape, 'pPr')[0]?.getAttribute('algn');
    const foreground = color(run);
    if (value && (!foreground || !(size > 0 && size <= 16))) return null;
    layout.shapes.push({ x, y, width, height, text: value, fill: color(props),
      color: foreground, size, bold: run?.getAttribute('b') === '1', circle: geom === 'ellipse',
      center: align === 'ctr', right: align === 'r', anchor: all(shape, 'bodyPr')[0]?.getAttribute('anchor') });
  }
  return layout;
}

export async function readOffice(bytes: Uint8Array, signal: AbortSignal): Promise<OfficePreview> {
  const files = await unpack(bytes, signal);
  signal.throwIfAborted();
  if (files['word/document.xml']) {
    const paragraphs = all(xml(files['word/document.xml']), 'p').map(p => ({
      text: text(p),
      heading: /^Heading|^Title/.test(all(p, 'pStyle')[0]?.getAttribute('w:val') ?? ''),
      bullet: all(p, 'numPr').length > 0,
    }));
    if (paragraphs.length && paragraphs.length <= 5000) return { kind: 'word', paragraphs };
  }
  const ordered = (prefix: string) => Object.keys(files).filter(key => key.startsWith(prefix))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const slides = ordered('ppt/slides/');
  if (slides.length) {
    const presentation = files['ppt/presentation.xml'];
    const dimensions = presentation && all(xml(presentation), 'sldSz')[0];
    const wide = dimensions?.getAttribute('cx') === '12192000' && dimensions.getAttribute('cy') === '6858000';
    const layouts: (SlideLayout | null)[] = [];
    const pages = slides.map(path => {
      const doc = xml(files[path]);
      layouts.push(wide ? slideLayout(doc) : null);
      for (const shape of all(doc, 'sp')) {
        const name = all(shape, 'cNvPr')[0]?.getAttribute('name');
        if (name === 'Slide number' || name === 'Point number') shape.remove();
      }
      return all(doc, 'p').map(text).filter(Boolean);
    });
    if (pages.some(page => page.length)) return { kind: 'slides', pages, ...(layouts.some(Boolean) ? { layouts } : {}) };
  }
  if (files['xl/workbook.xml']) {
    const strings = files['xl/sharedStrings.xml'] ? all(xml(files['xl/sharedStrings.xml']), 'si').map(text) : [];
    const names = all(xml(files['xl/workbook.xml']), 'sheet').map(node => node.getAttribute('name'));
    const sheets = ordered('xl/worksheets/').map((path, i) => {
      const rows = all(xml(files[path]), 'row');
      if (rows.length > 5000) throw new Error('Sheet too large for a preview');
      return { name: names[i] || 'Sheet ' + (i + 1), rows: rows.map(row => readRow(row, strings)) };
    });
    if (sheets.length) return { kind: 'sheets', sheets };
  }
  throw new Error('No previewable content');
}
