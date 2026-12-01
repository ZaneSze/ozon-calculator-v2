export type ExchangeRateMode = "auto" | "manual";
export type Currency = "CNY" | "RUB" | "EUR";

export interface ExchangeRates {
  rubPerCny: number;
  rubPerEur?: number;
}

export interface ExchangeRateQuote {
  rates: ExchangeRates & { rubPerEur: number };
  fetchedAt: number;
}

export const EXCHANGE_RATE_ENDPOINT = "https://api.coinbase.com/v2/exchange-rates?currency=RUB";
export const EXCHANGE_RATE_REFRESH_MS = 60_000;
export const EXCHANGE_RATE_CACHE_KEY = "ozon-exchange-quote-v1";

export function positiveRate(value: unknown): number | undefined {
  const rate = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : undefined;
}

export function parseExchangeRates(payload: { data?: { currency?: string; rates?: Partial<Record<Currency, unknown>> } } | null): ExchangeRateQuote["rates"] {
  // 报价以 1 RUB 为基准，业务统一使用 1 CNY / 1 EUR 对应的 RUB 数量。
  const cny = positiveRate(payload?.data?.rates?.CNY);
  const eur = positiveRate(payload?.data?.rates?.EUR);
  const rubPerCny = cny && positiveRate(1 / cny);
  const rubPerEur = eur && positiveRate(1 / eur);
  if (payload?.data?.currency !== "RUB" || !rubPerCny || !rubPerEur) throw new Error("汇率接口未返回完整的三币种报价");
  return { rubPerCny, rubPerEur };
}

export function convertCurrency(amount: number, from: Currency, to: Currency, rates: ExchangeRates): number | undefined {
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  if (from === to) return amount;
  const rubPerUnit = { CNY: rates.rubPerCny, RUB: 1, EUR: rates.rubPerEur };
  const fromRate = rubPerUnit[from];
  const toRate = rubPerUnit[to];
  if (!fromRate || !toRate) return undefined;
  const converted = amount * fromRate / toRate;
  return Number.isFinite(converted) ? converted : undefined;
}
