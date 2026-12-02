import Papa from "papaparse";
import type { Currency } from "./exchange-rates";
import { parseEuropeanNumber } from "./number-parsing";
import type { CalculationInput } from "./types";

export interface BatchInputRow extends Partial<CalculationInput> {
  sku?: string;
  targetPrice?: { amount: number; currency: Exclude<Currency, "CNY"> };
  targetPriceError?: string;
  estimateTargetPrice?: boolean;
  backendPriceError?: string;
  customsDutyRMB?: number;
  customsDutyError?: string;
  productInputError?: string;
}

/** 当前单品提供共享费用；商品事实属于当前行。缺失的必填值由 productInputError 阻止报价。 */
export function getBatchProductFields(row: BatchInputRow) {
  return {
    primaryCategory: row.primaryCategory ?? "",
    secondaryCategory: row.secondaryCategory ?? "",
    tertiaryCategory: row.tertiaryCategory ?? "",
    length: row.length ?? 0,
    width: row.width ?? 0,
    height: row.height ?? 0,
    weight: row.weight ?? 0,
    purchaseCost: row.purchaseCost ?? 0,
    hasBattery: row.hasBattery ?? false,
    hasLiquid: row.hasLiquid ?? false,
    multiItemCount: 1,
    multiItemParcel: undefined,
  };
}

export interface BatchParseResult {
  rows: BatchInputRow[];
  errors: string[];
}

function parseNumeric(value: string): number {
  const parsed = parseEuropeanNumber(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function parseYesNo(value: string): boolean | undefined {
  const normalized = value.trim().toLowerCase();
  if (["是", "yes", "true", "1"].includes(normalized)) return true;
  if (["否", "no", "false", "0"].includes(normalized)) return false;
  return undefined;
}

const currencyTokens: Record<string, Currency> = {
  CNY: "CNY", RMB: "CNY", "人民币": "CNY", "元": "CNY", "¥": "CNY",
  RUB: "RUB", "俄罗斯卢布": "RUB", "卢布": "RUB", "₽": "RUB", "РУБ": "RUB", "РУБ.": "RUB",
  EUR: "EUR", "欧元": "EUR", "€": "EUR",
};
const priceColumn = /^(?:目标|前台)?售价(.*)$/;
const currencyColumn = /^(?:(?:(?:目标|前台)?售价)?币种|货币|CURRENCY)$/;
const currencyTokenPattern = /俄罗斯卢布|人民币|卢布|欧元|РУБ\.?|CNY|RMB|RUB|EUR|[¥₽€元]/iu;
const pricePrefix = new RegExp(`^(?:${currencyTokenPattern.source})\\s*`, "iu");
const priceSuffix = new RegExp(`\\s*(?:${currencyTokenPattern.source})$`, "iu");
const numberPattern = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+|\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?)$/u;

type NumericField = "length" | "width" | "height" | "weight" | "purchaseCost" | "domesticShipping" | "packagingFee";
const dimensionUnits: Record<string, number> = { cm: 1, 厘米: 1, mm: 0.1, 毫米: 0.1, m: 100, 米: 100 };
const weightUnits: Record<string, number> = { g: 1, 克: 1, kg: 1000, 千克: 1000, 公斤: 1000 };
const yuanUnits: Record<string, number> = { cny: 1, rmb: 1, 人民币: 1, 元: 1, "¥": 1 };
const numericFields: { field: NumericField; label: string; name: RegExp; units: Record<string, number>; positive: boolean }[] = [
  { field: "length", label: "包装长", name: /^(?:商品|包装|包裹)?长(?:度)?$/, units: dimensionUnits, positive: true },
  { field: "width", label: "包装宽", name: /^(?:商品|包装|包裹)?宽(?:度)?$/, units: dimensionUnits, positive: true },
  { field: "height", label: "包装高", name: /^(?:商品|包装|包裹)?高(?:度)?$/, units: dimensionUnits, positive: true },
  { field: "weight", label: "重量", name: /^(?:商品|包装|包裹|实际|实际物理)?(?:重|重量|实重)$/, units: weightUnits, positive: true },
  { field: "purchaseCost", label: "采购成本", name: /^(?:单件|商品)?采购(?:成本|价格|价)?$/, units: yuanUnits, positive: false },
  { field: "domesticShipping", label: "国内头程", name: /^(?:国内)?头程(?:运费|费用|费)?$/, units: yuanUnits, positive: false },
  { field: "packagingFee", label: "包装费", name: /^包装(?:杂费|费用|费|成本)?$/, units: yuanUnits, positive: false },
];

function getNumericColumn(header: string) {
  const normalized = header.trim().toLowerCase();
  // 兼容「重量(kg)」「重量 kg」「长度cm」及旧表无单位表头。
  const parts = /^(.*?)(?:\s*\(([^()]*)\)|\s*[/_-]?\s*(mm|cm|kg|g|m|rmb|cny|usd|rub|eur|毫米|厘米|公斤|千克|克|米|人民币|元|¥|₽|€))?$/.exec(normalized);
  const definition = numericFields.find(({ name }) => name.test(parts?.[1]?.trim() ?? ""));
  if (!definition) return undefined;
  const unit = (parts?.[2] ?? parts?.[3])?.trim();
  return { ...definition, unit, scale: unit ? definition.units[unit] : 1 };
}

function getBatchAmount(value: string, column: NonNullable<ReturnType<typeof getNumericColumn>>) {
  const parts = /^([^+\-\d.,]*)([+\-]?[\d.,\s]+)([^\d.,\s]*)$/.exec(value.toLowerCase());
  if (!parts || column.scale === undefined) return undefined;
  const numeric = parts[2].trim();
  const markedUnits = [parts[1].trim(), parts[3].trim()].filter(Boolean);
  const unitScale = markedUnits.length ? column.units[markedUnits[0]] : column.scale;
  if (!numberPattern.test(numeric) || unitScale === undefined
    || markedUnits.some((unit) => column.units[unit] !== unitScale)
    || (column.unit && column.scale !== unitScale)) return undefined;
  const amount = parseEuropeanNumber(numeric) * unitScale;
  if (amount === 0 && /[1-9]/.test(numeric)) return undefined;
  return Number.isFinite(amount) && (column.positive ? amount > 0 : amount >= 0) ? amount : undefined;
}

function readCurrency(token: string | undefined): Currency | undefined {
  return token ? currencyTokens[token.trim().toUpperCase()] : undefined;
}

function getPriceColumnMarker(header: string): string | undefined {
  const tail = priceColumn.exec(header)?.[1]?.trim();
  if (tail === undefined || tail === "") return tail;
  const marker = tail.replace(/^[\s(_:/-]+|[\s)]+$/g, "");
  if (readCurrency(marker) || /^[A-Z]{3}$/i.test(marker) || /^\([^)]+\)$/.test(tail)) return marker;
  return undefined;
}

function readBatchTargetPrice(
  values: string[],
  priceColumns: { index: number; marker: string }[],
  currencyColumns: number[],
): Pick<BatchInputRow, "targetPrice" | "targetPriceRMB" | "targetPriceError" | "estimateTargetPrice"> {
  const filled = priceColumns.flatMap(({ index, marker }) => {
    const value = String(values[index] ?? "").normalize("NFKC").trim();
    return value ? [{ value, marker }] : [];
  });
  if (!filled.length) return priceColumns.length ? { estimateTargetPrice: true } : { targetPriceError: "缺少目标售价列" };
  if (filled.length > 1) return { targetPriceError: "目标售价有多列填写，每行只能填写一列售价" };

  const { value, marker } = filled[0];
  const prefix = value.match(pricePrefix)?.[0]?.trim();
  const remainder = value.replace(pricePrefix, "");
  const suffix = remainder.match(priceSuffix)?.[0]?.trim();
  const separateMarkers = currencyColumns
    .map((index) => String(values[index] ?? "").normalize("NFKC").trim())
    .filter(Boolean);
  const markers = [marker, prefix, suffix, ...separateMarkers].filter(Boolean) as string[];
  const currencies = markers.map(readCurrency);
  if (currencies.some((currency) => !currency)) return { targetPriceError: "目标售价币种无法识别，请使用 CNY / RMB、RUB 或 EUR" };
  if (new Set(currencies).size > 1) return { targetPriceError: "目标售价币种标注有冲突" };
  const currency = currencies[0] ?? "CNY";
  const numeric = remainder.replace(priceSuffix, "").replace(/\s+/g, " ").trim();
  const amount = numberPattern.test(numeric) ? parseNumeric(numeric) : 0;
  if (!amount) {
    return {
      ...(currency === "CNY" ? { targetPriceRMB: 0 } : {}),
      targetPriceError: "目标售价必须是有效的正数",
    };
  }
  return currency === "CNY" ? { targetPriceRMB: amount } : { targetPrice: { amount, currency } };
}

export function parseBatchInput(csvContent: string): BatchParseResult {
  const parsed = Papa.parse<string[]>(csvContent, {
    header: false,
    skipEmptyLines: true,
  });

  const errors = parsed.errors.map((error) => `第 ${error.row ?? "?"} 行 CSV 解析失败：${error.message}`);
  const data = parsed.data.filter((row) => row.some((cell) => String(cell || "").trim() !== ""));
  if (data.length < 2) {
    return { rows: [], errors };
  }

  const headers = data[0].map((header) => String(header || "").normalize("NFKC").trim());
  const priceColumns = headers.flatMap((header, index) => {
    if (currencyColumn.test(header.toUpperCase())) return [];
    const marker = getPriceColumnMarker(header);
    return marker === undefined ? [] : [{ index, marker }];
  });
  const currencyColumns = headers.flatMap((header, index) => currencyColumn.test(header.toUpperCase()) ? [index] : []);
  const numericColumns = headers.map(getNumericColumn);
  const rows: BatchInputRow[] = [];

  for (let i = 1; i < data.length; i++) {
    const values = data[i];
    if (values.length > headers.length) {
      errors.push(`第 ${i + 1} 行列数超过表头，可能存在未加引号的逗号。`);
      continue;
    }

    const row: BatchInputRow = {};
    const fieldErrors: string[] = [];
    const targetPrice = readBatchTargetPrice(values, priceColumns, currencyColumns);
    const firstPriceColumn = priceColumns[0]?.index;
    headers.forEach((header, idx) => {
      if (idx === firstPriceColumn) Object.assign(row, targetPrice);
      const value = String(values[idx] ?? "").normalize("NFKC").trim();
      const key = header.toLowerCase();
      const numeric = numericColumns[idx];
      if (numeric) {
        if (!value) return;
        if (row[numeric.field] !== undefined) {
          fieldErrors.push(`${numeric.label}重复填写`);
          return;
        }
        const scaled = getBatchAmount(value, numeric);
        if (scaled === undefined) {
          row[numeric.field] = 0;
          fieldErrors.push(numeric.scale === undefined ? `${numeric.label}的列单位无法识别` :
            `${numeric.label}须填${numeric.positive ? "正数" : "非负数"}，单位按表头填写`);
        } else {
          row[numeric.field] = scaled;
        }
        return;
      }

      if (key.includes("sku") || key.includes("编号")) {
        row.sku = value;
        return;
      }
      if (/^(?:后台)?最高价格(?:\s*\((?:CNY|RMB|人民币|元|¥)\))?$/i.test(key)) {
        if (value) {
          const amount = numberPattern.test(value) ? parseNumeric(value) : 0;
          if (amount > 0) row.listingFees = { ...row.listingFees, backendPriceRMB: amount };
          else row.backendPriceError = "后台最高价格须填有效的人民币正数";
        }
      }
      else if (/^(?:整票)?手动关税(?:\s*\((?:CNY|RMB|人民币|元|¥)\))?$/i.test(key)) {
        if (value) {
          const amount = numberPattern.test(value) ? parseEuropeanNumber(value) : NaN;
          if (Number.isFinite(amount) && amount >= 0) row.customsDutyRMB = amount;
          else row.customsDutyError = "手动关税须为有效的人民币非负金额";
        }
      }
      else if (key.includes("带电") || key.includes("液体")) {
        if (!value) return;
        const flag = parseYesNo(value);
        if (flag === undefined) fieldErrors.push(`${header}须填是/否、true/false 或 1/0`);
        else row[key.includes("带电") ? "hasBattery" : "hasLiquid"] = flag;
      }
      else if (key.includes("一级")) row.primaryCategory = value;
      else if (key.includes("二级")) row.secondaryCategory = value;
      else if (key.includes("三级")) row.tertiaryCategory = value;
    });
    if (firstPriceColumn === undefined) Object.assign(row, targetPrice);

    const missingCore: string[] = [];
    if (!row.primaryCategory) missingCore.push("一级类目");
    if (!row.secondaryCategory) missingCore.push("二级类目");
    for (const { field, label } of numericFields) {
      if (field !== "domesticShipping" && field !== "packagingFee" && row[field] === undefined) missingCore.push(label);
    }
    if (missingCore.length) fieldErrors.unshift(`缺少核心字段：${missingCore.join("、")}`);
    if (fieldErrors.length) row.productInputError = fieldErrors.join("，");
    const issues = [
      row.productInputError,
      row.targetPriceError,
      row.backendPriceError,
      row.customsDutyError,
    ].filter(Boolean);
    if (issues.length > 0) {
      errors.push(`第 ${i + 1} 行 ${issues.join("，")}`);
    }

    if (row.primaryCategory || row.targetPriceRMB || row.targetPrice || row.sku) {
      rows.push(row);
    }
  }

  return { rows, errors };
}
