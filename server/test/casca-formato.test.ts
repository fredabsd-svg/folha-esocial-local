import { describe, expect, it } from 'vitest';
import { converterNumeroBr } from '../../web/src/formato';

describe('número digitado no padrão brasileiro', () => {
  it('trata ponto seguido de três dígitos como milhar', () => {
    expect(converterNumeroBr('2.500')).toBe(2500);
    expect(converterNumeroBr('R$ 1.234.567')).toBe(1234567);
    expect(converterNumeroBr('-12.000')).toBe(-12000);
  });
  it('mantém os decimais', () => {
    expect(converterNumeroBr('2.500,75')).toBe(2500.75);
    expect(converterNumeroBr('1234.56')).toBe(1234.56);
    expect(converterNumeroBr('2.5')).toBe(2.5);
    expect(converterNumeroBr('0.500')).toBe(0.5);
    expect(converterNumeroBr('1500.000')).toBe(1500);
  });
});
