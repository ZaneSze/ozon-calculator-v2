import { parseEuropeanNumber } from "./number-parsing";

export interface ParsedRange {
  min: number;
  max: number;
  hasLimit: boolean;
}

export interface ParsedDeliveryTime {
  min: number;
  max: number;
  normalizedFromDate: boolean;
}

export function normalizeLimitValue(value: number | undefined): number | undefined {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0 || value === 999999) {
    return undefined;
  }
  return value;
}

export function parseShippingDimensionLimits(value: string) {
  const sum = value.match(/(?:总和|总尺寸|三边和|sum(?:\s+of\s+(?:sides|dimensions))?|сумма)\s*(?:≤|<=?|少于|不超过)\s*(\d+(?:[.,]\d+)?)/i);
  const length = value.match(/(?:长边|最大边|长度|length|длин[аы]?)\s*(?:≤|<=?|少于|不超过)\s*(\d+(?:[.,]\d+)?)/i);
  return {
    maxSum: sum ? Number(sum[1].replace(",", ".")) : Infinity,
    maxLength: length ? Number(length[1].replace(",", ".")) : Infinity,
  };
}

export function isShippingAttributeAllowed(value = ""): boolean {
  const normalized = value.trim().toLowerCase().replace(/[。.!]$/, "");
  return /^(?:允许(?:(?:携带|带)?(?:电池|液体|电))?|可以|是|allowed?|yes|разрешено|да)$/.test(normalized);
}

function normalizeRangeNumber(value: string): number {
  const decimal = /^-?0,\d+$/.test(value) ? value.replace(",", ".") : value;
  return Math.max(0, parseEuropeanNumber(decimal));
}

function normalizeNonNegativeNumber(value: string): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

export function parseValueRange(valStr: string): ParsedRange {
  if (!valStr || valStr.trim() === "" || valStr.trim() === "-") {
    return { min: 0, max: 0, hasLimit: false };
  }

  const cleanStr = valStr.replace(/\s/g, "").replace(/(?:CNY|RMB|RUB)|[¥￥₽€$]/gi, "");
  const match = cleanStr.match(/(-?\d+(?:[.,]\d+)*)[-–—](-?\d+(?:[.,]\d+)*)/);
  if (match) {
    const first = normalizeRangeNumber(match[1]);
    const second = normalizeRangeNumber(match[2]);
    return { min: Math.min(first, second), max: Math.max(first, second), hasLimit: true };
  }

  const singleNum = cleanStr.match(/(-?\d+(?:[.,]\d+)*)/);
  if (singleNum) {
    const value = normalizeRangeNumber(singleNum[1]);
    const prefix = cleanStr.slice(0, singleNum.index);
    if (/(?:≥|>=|不低于|至少|起价|\bfrom)$/i.test(prefix)) return { min: value, max: Infinity, hasLimit: true };
    if (/>$/.test(prefix)) return { min: value + 0.01, max: Infinity, hasLimit: true };
    if (/<$/.test(prefix)) return { min: 0, max: Math.max(0.01, value - 0.01), hasLimit: true };
    return { min: 0, max: value, hasLimit: true };
  }

  return { min: 0, max: 0, hasLimit: false };
}

export function parseDeliveryTime(timeStr: string): ParsedDeliveryTime {
  if (!timeStr || timeStr.trim() === "") {
    return { min: 20, max: 40, normalizedFromDate: false };
  }

  const normalizeRange = (a: number, b: number, normalizedFromDate = false): ParsedDeliveryTime => {
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    if (min > 0 && max <= 120) {
      return { min, max, normalizedFromDate };
    }
    return { min: 20, max: 40, normalizedFromDate: false };
  };

  const value = String(timeStr).trim();
  const dateTokens = value.match(/\d+/g)?.map((token) => parseInt(token, 10)) || [];
  if (dateTokens.length >= 3) {
    const [first, second, third] = dateTokens;
    if (first >= 1900 && second >= 1 && second <= 120 && third >= 1 && third <= 120) {
      return normalizeRange(second, third, true);
    }
    if ((third >= 1900 || third <= 99) && first >= 1 && first <= 120 && second >= 1 && second <= 120) {
      return normalizeRange(first, second, true);
    }
  }

  const rangeMatch = value.match(/(-?\d{1,3})\s*(?:[-–—~至到]|\.{2})\s*(-?\d{1,3})/);
  if (rangeMatch) {
    return normalizeRange(parseInt(rangeMatch[1], 10), parseInt(rangeMatch[2], 10));
  }

  const chineseDateLike = value.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)?/);
  if (chineseDateLike) {
    return normalizeRange(parseInt(chineseDateLike[1], 10), parseInt(chineseDateLike[2], 10), true);
  }

  if (dateTokens.length === 2 && /[/.]/.test(value)) {
    return normalizeRange(dateTokens[0], dateTokens[1], true);
  }

  const singleNum = value.match(/-?\d{1,3}/);
  if (singleNum) {
    const days = parseInt(singleNum[0], 10);
    if (days > 0 && days <= 120) {
      return { min: days, max: days, normalizedFromDate: false };
    }
  }

  return { min: 20, max: 40, normalizedFromDate: false };
}

export function assertShippingRateCurrency(text: string): void {
  // 物流费字段固定以人民币计价。外币费率需先折成人民币再导入。
  const foreignCurrency = text.match(/[$€₽£₩₸₹₴]|(?:USD|EUR|euros?|RUR|RUB|r(?:u|ou)bles?|GBP|HKD|TWD|JPY|KRW|KZT|UAH)(?![a-z])|卢布|欧元|美元|港币|港元|英镑|日元|руб/i);
  if (foreignCurrency) throw new Error(`物流费率使用非人民币币种（${foreignCurrency[0]}），请先换算为人民币再导入`);
}

export function parseShippingRateString(rateStr: string): { fixFee: number; varFeePerGram: number } {
  if (!rateStr || rateStr.trim() === "-" || rateStr.trim() === "") {
    return { fixFee: 0, varFeePerGram: 0 };
  }

  assertShippingRateCurrency(rateStr);
  const result = { fixFee: 0, varFeePerGram: 0 };
  let cleaned = rateStr
    .replace(/,/g, ".")
    .replace(/[¥￥$€₽]/gi, "")
    .replace(/rmb|cny|rub|rubles?|元|卢布/gi, "")
    .replace(/人民币|固定费|变动费|价格|费用|成本/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  const variablePattern = /(-?\d+(?:\.\d+)?)\s*(?:\/|每|per)\s*(?:(\d+(?:\.\d+)?)\s*)?(kg|кг|千克|公斤|g|г|克)(?![a-zа-я])/i;
  const variable = cleaned.match(variablePattern);
  if (variable) {
    const perWeight = variable[2] ? Number(variable[2]) : 1;
    if (!(perWeight > 0)) throw new Error("物流每重量费率的分母必须大于零");
    const grams = /^(kg|кг|千克|公斤)$/i.test(variable[3]) ? perWeight * 1000 : perWeight;
    result.varFeePerGram = normalizeNonNegativeNumber(variable[1]) / grams;
    cleaned = cleaned.replace(variablePattern, "");
  } else if (/(?:\/|每|per)\s*(?:\d+(?:\.\d+)?\s*)?(?:lb|oz|磅|盎司)(?![a-z])/i.test(cleaned)) {
    throw new Error("物流费率使用了不支持的重量单位，请改用克或千克");
  }

  const fixedMatch = cleaned.match(/(-?\d+\.?\d*)/);
  if (fixedMatch) {
    result.fixFee = normalizeNonNegativeNumber(fixedMatch[1]);
  }

  if (!variable && result.fixFee === 0 && result.varFeePerGram === 0) {
    const numbers = rateStr.replace(/,/g, ".").match(/-?\d+\.?\d*/g);
    if (numbers && numbers.length >= 1) {
      result.fixFee = normalizeNonNegativeNumber(numbers[0]);
      if (numbers.length >= 2) {
        result.varFeePerGram = normalizeNonNegativeNumber(numbers[1]);
      }
    }
  }

  return result;
}
