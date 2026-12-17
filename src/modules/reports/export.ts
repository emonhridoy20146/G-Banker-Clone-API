import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { flatColumns, type Column, type ReportGroup, type Row } from './engine.js';

export interface ReportData {
  slug: string;
  title: string;
  header: { organization: string; address: string | null; office: string; lines: string[]; printDate: string };
  columns: Column[];
  groups: ReportGroup[];
  totals: Row;
  totalLabel: string | null;
  signatures: string[];
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MIN_COLUMN_WIDTH = 10;
const MAX_COLUMN_WIDTH = 40;
const SHEET_NAME_LIMIT = 31;
const WIDTH_PADDING = 2;
const MONEY_DECIMALS = 2;

const cell = (row: Row, column: Column): string | number => {
  const value = row[column.key];
  if (value === null || value === undefined) return '';
  return column.type === 'money' || column.type === 'number' ? Number(value) : String(value);
};

/** A totals line: the label sits in the first column, the amounts under their own columns. */
const totalsLine = (label: string, totals: Row, columns: Column[]): (string | number)[] =>
  columns.map((column, index) => {
    if (column.key in totals) return cell(totals, column);
    return index ? '' : label;
  });

/** The report as plain lines of cells, shared by both file formats. */
function lines(data: ReportData, columns: Column[]): Array<{ kind: 'group' | 'row' | 'total'; cells: (string | number)[] }> {
  const body = data.groups.flatMap((group) => [
    ...(group.label ? [{ kind: 'group' as const, cells: [group.label] }] : []),
    ...group.rows.map((row) => ({ kind: 'row' as const, cells: columns.map((column) => cell(row, column)) })),
    ...(group.totals ? [{ kind: 'total' as const, cells: totalsLine(group.totalLabel ?? 'Sub Total', group.totals, columns) }] : []),
  ]);
  const grand = Object.keys(data.totals).length ? [{ kind: 'total' as const, cells: totalsLine(data.totalLabel ?? 'Grand Total', data.totals, columns) }] : [];
  return [...body, ...grand];
}

async function xlsx(data: ReportData): Promise<Buffer> {
  const columns = flatColumns(data.columns);
  const book = new ExcelJS.Workbook();
  // Characters Excel does not allow in a sheet name. Matches "/" in "Loan/Savings"; does not match "Loan Ledger".
  // https://regex101.com/?regex=%5B%5C%5C%2F*%3F%3A%5B%5C%5D%5D&testString=Loan%2FSavings
  const sheet = book.addWorksheet(data.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, SHEET_NAME_LIMIT));
  const headings = [data.header.organization, data.header.office, data.title, ...data.header.lines];
  headings.forEach((heading) => {
    sheet.addRow([heading]).font = { bold: true };
  });
  sheet.addRow([]);
  sheet.addRow(columns.map((c) => c.label)).font = { bold: true };
  lines(data, columns).forEach((line) => {
    sheet.addRow(line.cells).font = { bold: line.kind !== 'row' };
  });
  sheet.columns.forEach((column, index) => {
    const label = columns[index]?.label ?? '';
    Object.assign(column, { width: Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, label.length + WIDTH_PADDING)), numFmt: columns[index]?.type === 'money' ? '#,##0.00' : undefined });
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}

const PAGE_MARGIN = 28;
const TITLE_SIZE = 13;
const TEXT_SIZE = 7;
const ROW_HEIGHT = 13;
const CELL_PADDING = 2;
const SIGNATURE_GAP = 40;
const SIDES = 2;
const HEADING_SIZE = 9;
const NOTE_SIZE = 8;
const FOOTER_OFFSET = 26;

/**
 * Noto Sans Bengali covers Bangla and Latin text, so one font renders mixed names and labels.
 * When the font files are missing the built-in Helvetica is used (Latin only).
 */
const FONT_DIR = fileURLToPath(new URL('../../../assets/fonts/', import.meta.url));
const UNICODE_FONTS = { regular: `${FONT_DIR}NotoSansBengali-Regular.ttf`, bold: `${FONT_DIR}NotoSansBengali-Bold.ttf` };
const HAS_UNICODE_FONTS = existsSync(UNICODE_FONTS.regular) && existsSync(UNICODE_FONTS.bold);
const BODY_FONT = HAS_UNICODE_FONTS ? 'Body' : 'Helvetica';
const BOLD_FONT = HAS_UNICODE_FONTS ? 'Body-Bold' : 'Helvetica-Bold';
const fontOf = (bold: boolean): string => (bold ? BOLD_FONT : BODY_FONT);

function pdf(data: ReportData): Promise<Buffer> {
  const columns = flatColumns(data.columns);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: PAGE_MARGIN });
  if (HAS_UNICODE_FONTS) {
    doc.registerFont(BODY_FONT, UNICODE_FONTS.regular);
    doc.registerFont(BOLD_FONT, UNICODE_FONTS.bold);
  }
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });
  const width = doc.page.width - PAGE_MARGIN * SIDES;
  const columnWidth = width / Math.max(1, columns.length);
  const bottom = (): number => doc.page.height - PAGE_MARGIN - ROW_HEIGHT;

  const drawCells = (cells: (string | number)[], bold: boolean): void => {
    if (doc.y > bottom()) doc.addPage();
    const y = doc.y;
    doc.font(fontOf(bold)).fontSize(TEXT_SIZE);
    cells.forEach((value, index) => {
      const column = columns[index];
      const spansRow = cells.length === 1;
      const text = typeof value === 'number' && column?.type === 'money' ? value.toFixed(MONEY_DECIMALS) : String(value);
      doc.text(text, PAGE_MARGIN + index * columnWidth + CELL_PADDING, y, {
        width: (spansRow ? width : columnWidth) - CELL_PADDING * SIDES, height: ROW_HEIGHT, ellipsis: true, lineBreak: false, align: spansRow ? 'left' : (column?.align ?? 'left'),
      });
    });
    doc.y = y + ROW_HEIGHT;
  };

  doc.font(BOLD_FONT).fontSize(TITLE_SIZE).text(data.header.organization, { align: 'center' });
  doc.fontSize(HEADING_SIZE).text(data.header.office, { align: 'center' }).text(data.title, { align: 'center' });
  data.header.lines.forEach((line) => doc.font(BODY_FONT).fontSize(NOTE_SIZE).text(line, { align: 'center' }));
  doc.moveDown();
  drawCells(columns.map((c) => c.label), true);
  doc.moveTo(PAGE_MARGIN, doc.y - 1).lineTo(PAGE_MARGIN + width, doc.y - 1).stroke();
  lines(data, columns).forEach((line) => drawCells(line.cells, line.kind !== 'row'));

  if (doc.y + SIGNATURE_GAP > bottom()) doc.addPage();
  const signatureY = doc.y + SIGNATURE_GAP;
  const slot = width / Math.max(1, data.signatures.length);
  doc.font(BODY_FONT).fontSize(NOTE_SIZE);
  data.signatures.forEach((label, index) => doc.text(label, PAGE_MARGIN + index * slot, signatureY, { width: slot, align: 'center', lineBreak: false }));
  doc.fontSize(TEXT_SIZE).text(`Print date: ${data.header.printDate}`, PAGE_MARGIN, signatureY + FOOTER_OFFSET, { lineBreak: false });
  doc.end();
  return done;
}

const WRITERS = {
  xlsx: { mime: XLSX_MIME, build: xlsx },
  pdf: { mime: 'application/pdf', build: pdf },
};

/** Builds the report file in the given format. */
export const buildReportFile = (data: ReportData, format: keyof typeof WRITERS): Promise<Buffer> => WRITERS[format].build(data);

export async function sendReportFile(res: Response, data: ReportData, format: keyof typeof WRITERS): Promise<void> {
  const writer = WRITERS[format];
  const file = await buildReportFile(data, format);
  res.setHeader('Content-Type', writer.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${data.slug}-${data.header.printDate}.${format}"`);
  res.send(file);
}
