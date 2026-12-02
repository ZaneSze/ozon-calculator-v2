import type { CalculationInput } from "./types";
import { compareCurrencyAmount } from "./currency";

export { compareCurrencyAmount as compareVatThreshold };

export const IMPORT_VAT_START = "2027-01-01";
export const IMPORT_VAT_RATE = 0.22;
export const DUTY_FREE_EUR = 200;
export const CUSTOMS_POLICY_SOURCES = {
  vat: "https://www.garant.ru/products/ipo/prime/doc/415271341/",
  threshold: "https://docs.eaeunion.org/documents/447/10437/",
  duty: "https://docs.eaeunion.org/documents/447/10429/",
  protocol: "https://docs.eaeunion.org/documents/236/7896/",
};

export interface ImportVatSettings {
  enabled?: boolean;
  dutyEnabled?: boolean;
  valueBand?: "upTo200" | "over200" | "auto";
  regime?: "planned2027" | "legacy";
  effectiveOn?: string;
  rubPerEur?: number;
  customsRubPerEur?: number;
  customsRubPerCny?: number;
  customsValueEUR?: number;
  customsWeightGrams?: number;
  orderedOn?: string;
  paidOn?: string;
  clearanceOn?: string;
  dutyMode?: "auto" | "manual";
  dutyPayer?: "buyer" | "seller";
  customsDutyRMB?: number;
}

export type ImportVatInput = Pick<CalculationInput, "importVat" | "exchangeRate"> & Partial<Pick<CalculationInput, "weight" | "quoteExchangeRate" | "customsReferenceRates">>;
type Basis = "off" | "before-start" | "gross" | "customs" | "missing-rate" | "missing-duty";
type Line = { rate: number; fixed: number };
interface VatBand extends Line {
  minExclusive: number;
  maxInclusive: number;
  basis: Basis;
  duty: Line;
  assessedDuty: Line;
  sellerDuty: Line;
}

const ZERO = { rate: 0, fixed: 0 };
const ALL_PRICES = { minExclusive: 0, maxInclusive: Infinity };
const nonNegative = (value: number | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const positive = (value: number | undefined): value is number => nonNegative(value) && value > 0;

function validDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

export function resolveCustomsDutyMode(settings?: ImportVatSettings) {
  return settings?.dutyMode ?? (nonNegative(settings?.customsDutyRMB) ? "manual" : "auto");
}

// 旧记录只有一个总开关。独立开关保存后由新字段控制。
export function resolveCustomsDutyEnabled(settings?: ImportVatSettings) {
  return settings?.dutyEnabled ?? (settings?.enabled === true);
}

function taxContext({ importVat, exchangeRate, quoteExchangeRate, customsReferenceRates, weight }: ImportVatInput) {
  const settings = importVat ?? {};
  const requestedDate = validDate(settings.effectiveOn);
  const effectiveOn = requestedDate && requestedDate > IMPORT_VAT_START ? requestedDate : IMPORT_VAT_START;
  const clearanceOn = validDate(settings.clearanceOn);
  const regime = settings.regime === "legacy" || (clearanceOn && clearanceOn < effectiveOn) ? "legacy" : "planned2027";
  const paidOn = validDate(settings.paidOn) ?? effectiveOn;
  const orderedOn = validDate(settings.orderedOn) ?? paidOn;
  const rubPerEur = settings.customsRubPerEur ?? customsReferenceRates?.rubPerEur ?? settings.rubPerEur ?? 0;
  const ratio = positive(exchangeRate) ? rubPerEur / exchangeRate : 0;
  const eurRMB = positive(ratio) ? ratio : 0;
  const quoteRate = positive(quoteExchangeRate) ? quoteExchangeRate : exchangeRate;
  // 候选价已按回款汇率折算。独立报关汇率先还原报价所用人民币，再按报关汇率估值。
  const customsValueFactor = positive(settings.customsRubPerCny) && positive(quoteRate) ? settings.customsRubPerCny / quoteRate : 1;
  const declaredValueEUR = nonNegative(settings.customsValueEUR) ? settings.customsValueEUR : undefined;
  const goods = declaredValueEUR !== undefined && eurRMB > 0
    ? { rate: 0, fixed: declaredValueEUR * eurRMB } : { rate: customsValueFactor, fixed: 0 };
  const gross = nonNegative(settings.customsWeightGrams) ? settings.customsWeightGrams : weight;
  return { settings, regime, effectiveOn, paidOn, orderedOn, eurRMB, goods, declaredValueEUR, kg: nonNegative(gross) ? gross / 1000 : 0 };
}

export function isImportTaxPending(basis: Basis) {
  return basis === "missing-rate" || basis === "missing-duty";
}

export function importTaxPendingMessage(basis: Basis) {
  if (basis === "missing-rate") return "请补充欧元兑卢布参考汇率，或手选上架货值档并填写预计关税。";
  if (basis === "missing-duty") return "请填写预计应付关税（免税填 0），或改用普通商品自动估算。";
  return null;
}

// 分别保留税额和关税的线性分段，反推售价与前向报价使用同一套税费。
export function importVatBands(input: ImportVatInput): VatBand[] {
  const { settings, regime, effectiveOn, paidOn, orderedOn, eurRMB, goods, declaredValueEUR, kg } = taxContext(input);
  const vatEnabled = settings.enabled === true;
  const dutyEnabled = resolveCustomsDutyEnabled(settings);
  const band = (basis: Basis, from: number, to: number, vat = ZERO, assessedDuty = ZERO): VatBand => ({
    minExclusive: from, maxInclusive: to, basis, ...vat, assessedDuty, duty: dutyEnabled ? assessedDuty : ZERO,
    sellerDuty: dutyEnabled && settings.dutyPayer === "seller" ? assessedDuty : ZERO,
  });
  if (!vatEnabled && !dutyEnabled) return [band("off", 0, Infinity)];
  const mode = resolveCustomsDutyMode(settings);
  const bound = DUTY_FREE_EUR * eurRMB;
  const lowVat = vatEnabled && regime === "planned2027" && paidOn >= effectiveOn && orderedOn >= effectiveOn;
  const lowBasis = lowVat ? "gross" : vatEnabled ? "before-start" : "off";
  const lowRate = lowVat ? { rate: IMPORT_VAT_RATE / (1 + IMPORT_VAT_RATE), fixed: 0 } : ZERO;
  // 手选档位用于补充未知货值。已填 EUR 申报值时，直接用它判断法定门槛。
  const forcedBand = regime === "planned2027" && declaredValueEUR === undefined ? settings.valueBand ?? "auto" : "auto";
  if (regime === "legacy" && !dutyEnabled) return [band(lowBasis, 0, Infinity)];
  if (regime === "legacy" && mode === "manual") {
    return nonNegative(settings.customsDutyRMB) ? [band(lowBasis, 0, Infinity, ZERO, { rate: 0, fixed: settings.customsDutyRMB })]
      : [band("missing-duty", 0, Infinity)];
  }
  if (!eurRMB && declaredValueEUR === undefined && forcedBand === "auto") return [band("missing-rate", 0, Infinity)];
  const threshold = declaredValueEUR === undefined ? bound / goods.rate
    : compareCurrencyAmount(declaredValueEUR, DUTY_FREE_EUR) <= 0 ? Infinity : 0;
  const intervals = forcedBand === "over200" ? [{ ...ALL_PRICES, above: true }]
    : forcedBand === "upTo200" ? [{ ...ALL_PRICES, above: false }]
      : [{ minExclusive: 0, maxInclusive: threshold, above: false }, { minExclusive: threshold, maxInclusive: Infinity, above: true }];

  return intervals.flatMap(({ minExclusive: from, maxInclusive: to, above }) => {
    if (from >= to) return [];
    const customsVat = vatEnabled && regime === "planned2027" && above;
    // 即使关闭关税支出，高货值进口 VAT 仍须按依法应付的关税确定税基。
    const covered = customsVat || (dutyEnabled && (above || (regime === "legacy" && kg > 31)));
    const build = (start: number, end: number, duty: Line) => customsVat
      ? band("customs", start, end, { rate: (goods.rate + duty.rate) * IMPORT_VAT_RATE, fixed: (goods.fixed + duty.fixed) * IMPORT_VAT_RATE }, duty)
      : band(lowBasis, start, end, lowRate, duty);
    if (customsVat && declaredValueEUR !== undefined && !eurRMB) return [band("missing-rate", from, to)];
    if (!covered) return [build(from, to, ZERO)];
    if (mode === "manual") {
      if (!nonNegative(settings.customsDutyRMB)) return [band("missing-duty", from, to)];
      return [build(from, to, { rate: 0, fixed: settings.customsDutyRMB })];
    }
    if (!eurRMB) return [band("missing-rate", from, to)];

    const percentDuty = regime === "legacy" ? 0.15 : 0.05;
    const minimum = (regime === "legacy" ? Math.max(kg - 31, 0) * 2 : kg) * eurRMB;
    const variable = regime === "legacy" && !above ? ZERO : {
      rate: goods.rate * percentDuty,
      fixed: (goods.fixed - (regime === "legacy" ? bound : 0)) * percentDuty,
    };
    const floor = { rate: 0, fixed: minimum };
    if (!variable.rate) return [build(from, to, variable.fixed > minimum ? variable : floor)];
    const breakpoint = (minimum - variable.fixed) / variable.rate;
    if (breakpoint <= from) return [build(from, to, variable)];
    if (breakpoint >= to) return [build(from, to, floor)];
    return [build(from, breakpoint, floor), build(breakpoint, to, variable)];
  });
}

export function calculateImportVat(input: ImportVatInput, priceRMB: number) {
  const bands = importVatBands(input);
  const price = nonNegative(priceRMB) ? priceRMB : 0;
  const selected = bands.find((item) => compareCurrencyAmount(price, item.maxInclusive) <= 0) ?? bands[0];
  const amount = price > 0 ? selected.rate * price + selected.fixed : 0;
  const dutyRMB = price > 0 ? selected.duty.rate * price + selected.duty.fixed : 0;
  const assessedDutyRMB = price > 0 ? selected.assessedDuty.rate * price + selected.assessedDuty.fixed : 0;
  const { goods, eurRMB, declaredValueEUR, regime, effectiveOn } = taxContext(input);
  const customsValueRMB = declaredValueEUR !== undefined && !eurRMB ? undefined : price * goods.rate + goods.fixed;
  return {
    basis: selected.basis,
    amount,
    dutyRMB,
    assessedDutyRMB,
    sellerDutyRMB: price > 0 ? selected.sellerDuty.rate * price + selected.sellerDuty.fixed : 0,
    customsValueRMB,
    taxableBaseRMB: amount / IMPORT_VAT_RATE,
    goodsValueEUR: declaredValueEUR ?? (eurRMB > 0 && customsValueRMB !== undefined ? customsValueRMB / eurRMB : undefined),
    valueSource: declaredValueEUR !== undefined ? "declared" as const : "sale-estimate" as const,
    regime,
    effectiveOn,
  };
}

export type ImportCustomsBreakdown = ReturnType<typeof calculateImportVat>;
