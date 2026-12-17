import { describe, expect, it } from 'vitest';
import { addDays, addMonths, monthEnd, weekday } from '../src/lib/dates.js';
import { m } from '../src/lib/money.js';
import { quoteLoan, type Product } from '../src/modules/finance/loan.service.js';

const PRINCIPAL = 10000;
const INSTALLMENTS = 46;
const FRIDAY = 5;

/** A weekly loan product; only the fields the calculation reads matter. */
const product = (overrides: Partial<Product>): Product =>
  ({
    scRate: '24.0000', duration: INSTALLMENTS, loanInstallmentFactor: '0', scInstallmentFactor: '0', scCalcMethod: 'F', paymentFrequency: 'W', ...overrides,
  }) as Product;

const sumOf = (values: string[]): number => values.reduce((total, value) => total + Number(value), 0);

describe('loan quote', () => {
  it('flat method: instalments add up to the principal and to rate x principal of service charge', () => {
    const quote = quoteLoan(product({}), PRINCIPAL);
    expect(quote.installments).toHaveLength(INSTALLMENTS);
    expect(sumOf(quote.installments.map((row) => row.principalDue))).toBeCloseTo(PRINCIPAL);
    expect(quote.scTotal).toBe('2400.00');
    expect(sumOf(quote.installments.map((row) => row.scDue))).toBeCloseTo(Number(quote.scTotal));
  });

  it('flat method with factors: every instalment is principal x factor, the last one takes the remainder', () => {
    const quote = quoteLoan(product({ loanInstallmentFactor: '0.022', scInstallmentFactor: '0.003' }), PRINCIPAL);
    expect(quote.loanInstallment).toBe('220.00');
    expect(quote.scInstallment).toBe('30.00');
    expect(quote.scTotal).toBe('1380.00');
    expect(sumOf(quote.installments.map((row) => row.principalDue))).toBeCloseTo(PRINCIPAL);
    expect(quote.installments.at(-1)?.principalDue).toBe('100.00');
  });

  it('declining method: service charge falls as the balance falls', () => {
    const quote = quoteLoan(product({ scCalcMethod: 'D' }), PRINCIPAL);
    const [first] = quote.installments;
    const last = quote.installments.at(-1);
    expect(sumOf(quote.installments.map((row) => row.principalDue))).toBeCloseTo(PRINCIPAL);
    expect(Number(first?.scDue)).toBeGreaterThan(Number(last?.scDue));
    expect(Number(quote.scTotal)).toBeLessThan(Number(quoteLoan(product({}), PRINCIPAL).scTotal));
  });
});

describe('money and dates', () => {
  it('rounds half up to two decimals', () => {
    expect(m('1.005')).toBe('1.01');
    expect(m('2.004')).toBe('2.00');
  });

  it('moves dates without time zone drift', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(monthEnd('2028-02-10')).toBe('2028-02-29');
    expect(weekday('2026-12-04')).toBe(FRIDAY);
  });
});
