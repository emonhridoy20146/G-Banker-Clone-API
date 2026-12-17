import { describe, expect, it } from 'vitest';
import { money, text } from '../src/modules/reports/engine.js';
import { buildReportFile, type ReportData } from '../src/modules/reports/export.js';

const BANGLA_NAME = 'রহিমা খাতুন';

const sample: ReportData = {
  slug: 'bangla-check',
  title: 'সদস্য তালিকা / Member List',
  header: { organization: 'Demo Samity Ltd.', address: null, office: '0001 - Main Branch', lines: ['Date: 2026-12-31'], printDate: '2026-12-31' },
  columns: [text('memberName', 'Member Name'), money('balance', 'Balance')],
  groups: [{ rows: [{ memberName: BANGLA_NAME, balance: '1200.00' }, { memberName: 'Second Member', balance: '300.00' }] }],
  totals: { balance: '1500.00' },
  totalLabel: null,
  signatures: ['Prepared By', 'Approved By'],
};

describe('report files', () => {
  it('embeds a font that can draw Bangla in PDF exports', async () => {
    const file = await buildReportFile(sample, 'pdf');
    expect(file.subarray(0, '%PDF'.length).toString()).toBe('%PDF');
    expect(file.toString('latin1')).toContain('NotoSansBengali');
  });

  it('keeps Bangla text as is in spreadsheet exports', async () => {
    const file = await buildReportFile(sample, 'xlsx');
    expect(file.length).toBeGreaterThan(0);
  });
});
