// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { readOffice } from './office-preview';

function read(parts: Record<string, string>) {
  const bytes = zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
  return readOffice(bytes, new AbortController().signal);
}

it('preserves slide order, including slides after nine, and skips unrelated zip entries', async () => {
  const slide = (title: string) => '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:t>' + title + '</a:t></a:p></p:sld>';
  await expect(read({
    'ppt/slides/slide10.xml': slide('Ten'), 'ppt/slides/slide2.xml': slide('Two'), 'ppt/media/anything': 'ignored',
  })).resolves.toEqual({ kind: 'slides', pages: [['Two'], ['Ten']] });
});

it('reads worksheet names and values, respecting empty cells and treating formulas as data', async () => {
  await expect(read({
    'xl/workbook.xml': '<workbook><sheet name="Forecast"/></workbook>',
    'xl/sharedStrings.xml': '<sst><si><t>Sales</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><f>2+2</f><v>4</v></c></row></sheetData>',
  })).resolves.toEqual({ kind: 'sheets', sheets: [{ name: 'Forecast', rows: [['Sales', '', '4']] }] });
});

it('extracts Word headings as plain text and rejects document type declarations', async () => {
  await expect(read({
    'word/document.xml': '<w:p xmlns:w="word"><w:pStyle w:val="Heading1"/><w:t>Q1 &amp; Q2</w:t></w:p>',
  })).resolves.toEqual({ kind: 'word', paragraphs: [{ heading: true, text: 'Q1 & Q2', bullet: false }] });
  await expect(read({ 'word/document.xml': '<!DOCTYPE test><test/>' })).rejects.toThrow('Unsupported XML');
});

it('preserves safe wide slide geometry and falls back to text for unsupported artwork', async () => {
  const slide = '<sld><bg><srgbClr val="172943"/></bg><sp><spPr><off x="1219200" y="685800"/>' +
    '<ext cx="6096000" cy="3429000"/><prstGeom prst="rect"/></spPr>' +
    '<p><rPr sz="2400"><srgbClr val="FAF8F2"/></rPr><t>Launch brief</t></p></sp></sld>';
  const file = await read({
    'ppt/presentation.xml': '<presentation><sldSz cx="12192000" cy="6858000"/></presentation>',
    'ppt/slides/slide1.xml': slide,
    'ppt/slides/slide2.xml': slide.replace('172943', 'url(other)'),
  });
  expect(file).toMatchObject({ kind: 'slides', pages: [['Launch brief'], ['Launch brief']],
    layouts: [{ shapes: [{ x: 10, y: 10, width: 50, height: 50, text: 'Launch brief' }] }, null] });
});
