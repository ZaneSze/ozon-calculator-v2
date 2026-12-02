import Papa from "papaparse";
import type { Currency } from "./exchange-rates";
import { parseEuropeanNumber } from "./number-parsing";
import type { CalculationInput } from "./types";

export interface BatchInputRow extends Partial<CalculationInput> {
  sku?: string;
  targetPrice?: { amount: number; currency: Exclude<Currency, "CNY"> };
  targetPriceError?: string;
  backendPriceError?: string;
  customsDutyRMB?: number;
  customsDutyError?: string;
}

export interface BatchParseResult {
  rows: BatchInputRow[];
  errors: string[];
}

function parseNumeric(value: string): number {
  const parsed = parseEuropeanNumber(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function parseYesNo(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "是" || normalized === "yes" || normalized === "true" || normalized === "1";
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
): Pick<BatchInputRow, "targetPrice" | "targetPriceRMB" | "targetPriceError"> {
  const filled = priceColumns.flatMap(({ index, marker }) => {
    const value = String(values[index] ?? "").normalize("NFKC").trim();
    return value ? [{ value, marker }] : [];
  });
  if (!filled.length) return { targetPriceError: "缺少目标售价" };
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
  const rows: BatchInputRow[] = [];

  for (let i = 1; i < data.length; i++) {
    const values = data[i];
    if (values.length > headers.length) {
      errors.push(`第 ${i + 1} 行列数超过表头，可能存在未加引号的逗号。`);
      continue;
    }

    const row: BatchInputRow = {};
    const targetPrice = readBatchTargetPrice(values, priceColumns, currencyColumns);
    const firstPriceColumn = priceColumns[0]?.index;
    headers.forEach((header, idx) => {
      if (idx === firstPriceColumn) Object.assign(row, targetPrice);
      const value = String(values[idx] || "").trim();
      const key = header.toLowerCase();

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
      else if (key.includes("长度")) row.length = parseNumeric(value);
      else if (key.includes("宽度")) row.width = parseNumeric(value);
      else if (key.includes("高度")) row.height = parseNumeric(value);
      else if (key.includes("重量")) row.weight = parseNumeric(value);
      else if (key.includes("采购")) row.purchaseCost = parseNumeric(value);
      else if (key.includes("头程")) row.domesticShipping = parseNumeric(value);
      else if (key.includes("包装")) row.packagingFee = parseNumeric(value);
      else if (key.includes("带电")) row.hasBattery = parseYesNo(value);
      else if (key.includes("液体")) row.hasLiquid = parseYesNo(value);
      else if (key.includes("一级")) row.primaryCategory = value;
      else if (key.includes("二级")) row.secondaryCategory = value;
      else if (key.includes("三级")) row.tertiaryCategory = value;
    });
    if (firstPriceColumn === undefined) Object.assign(row, targetPrice);

    const missingCore: string[] = [];
    if (!row.primaryCategory) missingCore.push("一级类目");
    if (!row.secondaryCategory) missingCore.push("二级类目");
    if (!row.weight) missingCore.push("重量");
    const issues = [
      missingCore.length ? `缺少核心字段：${missingCore.join("、")}` : "",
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
