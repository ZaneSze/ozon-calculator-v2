import type { CalculationInput } from "./types";
import { compareCurrencyAmount } from "./currency";

export { compareCurrencyAmount as compareVatThreshold };

export const IMPORT_VAT_START = "2027-01-01";
export const IMPORT_VAT_RATE = 0.22;
const DUTY_FREE_EUR = 200;

export interface ImportVatSettings {
  enabled?: boolean;
  valueBand?: "upTo200" | "over200" | "auto";
  rubPerEur?: number;
  paidOn?: string;
  customsDutyRMB?: number;
}

export type ImportVatInput = Pick<CalculationInput, "importVat" | "exchangeRate">;

interface VatBand {
  minExclusive: number;
  maxInclusive: number;
  rate: number;
  fixed: number;
  basis: "off" | "before-start" | "gross" | "customs" | "missing-rate";
}

export function importVatBands({ importVat, exchangeRate }: ImportVatInput): VatBand[] {
  const wholeRange = { minExclusive: 0, maxInclusive: Infinity };
  if (!importVat?.enabled) return [{ ...wholeRange, rate: 0, fixed: 0, basis: "off" }];

  // 空日期用于新政策下的定价规划。复盘旧订单时使用填写的付款日期。
  const paidOn = importVat.paidOn || IMPORT_VAT_START;
  const belowThreshold: VatBand = paidOn >= IMPORT_VAT_START
    ? { ...wholeRange, rate: IMPORT_VAT_RATE / (1 + IMPORT_VAT_RATE), fixed: 0, basis: "gross" }
    : { ...wholeRange, rate: 0, fixed: 0, basis: "before-start" };
  const duty = importVat?.customsDutyRMB ?? 0;
  // 预计清关已进入新税期，超过门槛时按成交货值加应付进口关税计税。
  const aboveThreshold: VatBand = {
    ...wholeRange,
    rate: IMPORT_VAT_RATE,
    fixed: (Number.isFinite(duty) && duty > 0 ? duty : 0) * IMPORT_VAT_RATE,
    basis: "customs",
  };

  if (importVat?.valueBand === "over200") return [aboveThreshold];
  if (importVat?.valueBand !== "auto") return [belowThreshold];
  const rubPerEur = importVat.rubPerEur ?? 0;
  const thresholdRMB = DUTY_FREE_EUR * rubPerEur / exchangeRate;
  if (!Number.isFinite(thresholdRMB) || thresholdRMB <= 0 || exchangeRate <= 0) {
    return [{ ...wholeRange, rate: 0, fixed: 0, basis: "missing-rate" }];
  }
  return [{ ...belowThreshold, maxInclusive: thresholdRMB }, { ...aboveThreshold, minExclusive: thresholdRMB }];
}

export function calculateImportVat(input: ImportVatInput, priceRMB: number) {
  const bands = importVatBands(input);
  const price = Number.isFinite(priceRMB) ? Math.max(0, priceRMB) : 0;
  const band = bands.find((item) => compareCurrencyAmount(price, item.maxInclusive) <= 0) ?? bands[0];
  return { basis: band.basis, amount: price > 0 ? price * band.rate + band.fixed : 0 };
}
