export const CUSTOMS_EXCHANGE_RATE_PATH = "/api/customs-rates";
export const CUSTOMS_EXCHANGE_RATE_SOURCE_URL = "https://www.cbr.ru/eng/currency_base/daily/";
const CBR_DAILY_XML_URL = "https://www.cbr.ru/scripts/XML_daily.asp";

export interface CustomsExchangeRates {
  rubPerCny: number;
  rubPerEur: number;
  effectiveDate: string;
}

function positiveRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function parseCustomsExchangeRates(value: unknown): CustomsExchangeRates | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { rubPerCny, rubPerEur, effectiveDate } = value as Partial<CustomsExchangeRates>;
  if (!positiveRate(rubPerCny) || !positiveRate(rubPerEur) || typeof effectiveDate !== "string"
    || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return undefined;
  const date = new Date(effectiveDate);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== effectiveDate) return undefined;
  return { rubPerCny, rubPerEur, effectiveDate };
}

function parseDecimal(value?: string) {
  return value && /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.trim().replace(",", ".")) : NaN;
}

export function parseCbrDailyXml(xml: string): CustomsExchangeRates {
  const document = xml.trim().match(/^(?:<\?xml[^>]*>\s*)?<ValCurs\b([^>]*)>([\s\S]*)<\/ValCurs>$/);
  const date = document?.[1].match(/\bDate="(\d{2})\.(\d{2})\.(\d{4})"/);
  if (!document || !date) throw new Error("俄罗斯央行未返回有效的汇率日表");
  const rates: Partial<Record<"CNY" | "EUR", number>> = {};
  for (const entry of document[2].matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g)) {
    const currency = entry[1].match(/<CharCode>\s*(CNY|EUR)\s*<\/CharCode>/)?.[1];
    if (currency !== "CNY" && currency !== "EUR") continue;
    const nominal = parseDecimal(entry[1].match(/<Nominal>([^<]*)<\/Nominal>/)?.[1]);
    const quote = parseDecimal(entry[1].match(/<Value>([^<]*)<\/Value>/)?.[1]);
    // VunitRate 可能经过上游舍入。原表总值除以单位数可保留推导精度。
    const unitRate = quote / nominal;
    if (!Number.isInteger(nominal) || !positiveRate(nominal) || !positiveRate(unitRate) || currency in rates) {
      throw new Error("俄罗斯央行汇率日表含无效币种报价");
    }
    rates[currency] = unitRate;
  }
  const parsed = parseCustomsExchangeRates({
    rubPerCny: rates.CNY,
    rubPerEur: rates.EUR,
    effectiveDate: `${date[3]}-${date[2]}-${date[1]}`,
  });
  if (!parsed) throw new Error("俄罗斯央行汇率日表缺少有效的人民币或欧元报价");
  return parsed;
}

export async function fetchCustomsExchangeRates(request = fetch, date = new Date()): Promise<CustomsExchangeRates> {
  // 指定莫斯科当日，避免误用央行已公布但尚未生效的下一日汇率。
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  const url = new URL(CBR_DAILY_XML_URL);
  url.searchParams.set("date_req", day);
  const response = await request(url, {
    headers: { Accept: "application/xml,text/xml" },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    next: { revalidate: 900 },
  });
  if (!response.ok) throw new Error(`俄罗斯央行汇率暂不可用（HTTP ${response.status}）`);
  const data = await response.arrayBuffer();
  if (data.byteLength > 128 * 1024) throw new Error("俄罗斯央行汇率日表大小异常");
  const rates = parseCbrDailyXml(new TextDecoder("windows-1251").decode(data));
  const requestedDate = day.split("/").reverse().join("-");
  if (rates.effectiveDate > requestedDate) throw new Error("俄罗斯央行返回的汇率尚未生效");
  return rates;
}
