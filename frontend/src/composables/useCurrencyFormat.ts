import { Decimal } from 'decimal.js';

const currencyFormatter = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 0,
});

const decimalFormatter = new Intl.NumberFormat('es-CO', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const decimalUnits = new Set(['kg', 'lb', 'g', 'l', 'ml']);

/**
 * Composable for formatting currency and quantity values in Colombian locale (es-CO).
 */
export function useCurrencyFormat() {
  /**
   * Formats a Decimal or number to a currency string without the $ sign.
   * @example formatCurrency(new Decimal(1500000)) => "1.500.000"
   */
  const formatCurrency = (val: Decimal | number): string => {
    const num = val instanceof Decimal ? val.toDecimalPlaces(0).toNumber() : Math.round(Number(val) || 0);
    return currencyFormatter.format(num);
  };

  /**
   * Formats a Decimal or number to a currency string with the $ sign.
   * @example formatWithSign(1500000) => "$ 1.500.000"
   * @example formatWithSign(-15000) => "-$ 15.000"
   */
  const formatWithSign = (val: Decimal | number): string => {
    const num = val instanceof Decimal ? val.toDecimalPlaces(0).toNumber() : Math.round(Number(val) || 0);
    if (num < 0) {
      return `-$ ${currencyFormatter.format(Math.abs(num))}`;
    }
    return `$ ${currencyFormatter.format(num)}`;
  };

  /**
   * Formats a Decimal to show fixed decimal places (es-CO comma for weight products).
   * @example formatDecimal(new Decimal(2.5), 1) => "2,5"
   */
  const formatDecimal = (val: Decimal | number, decimals: number = 1): string => {
    const num = val instanceof Decimal ? val.toNumber() : Number(val) || 0;
    if (decimals === 1) {
      return decimalFormatter.format(num);
    }
    return new Intl.NumberFormat('es-CO', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(num);
  };

  /**
   * Formats a stock or sold quantity respecting measurement unit (comma decimal for kg/lb).
   * @example formatQuantity(14.5, 'kg') => "14,5 kg"
   * @example formatQuantity(48, 'und') => "48 und"
   */
  const formatQuantity = (val: Decimal | number, unit?: string | null): string => {
    const normalizedUnit = (unit || 'und').trim();
    const num = val instanceof Decimal ? val.toNumber() : Number(val) || 0;
    const isDecimalUnit = decimalUnits.has(normalizedUnit.toLowerCase()) || !Number.isInteger(num);
    const formatted = isDecimalUnit ? decimalFormatter.format(num) : currencyFormatter.format(num);
    return `${formatted} ${normalizedUnit}`;
  };

  /**
   * Redondea un valor monetario a múltiplos de $50 (política empresarial Colombia).
   */
  const roundHybrid50 = (val: Decimal | number): Decimal => {
    const decimal = val instanceof Decimal ? val : new Decimal(val);
    const value = decimal.toNumber();
    const remainder = value % 50;

    if (remainder <= 25) {
      return new Decimal(Math.floor(value / 50) * 50);
    } else {
      return new Decimal(Math.ceil(value / 50) * 50);
    }
  };

  return {
    formatCurrency,
    formatWithSign,
    formatDecimal,
    formatQuantity,
    roundHybrid50,
  };
}
