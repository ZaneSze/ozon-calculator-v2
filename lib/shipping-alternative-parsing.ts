import type { ShippingChannel } from "./types";
import { parseEuropeanNumber } from "./number-parsing";
import {
  assertShippingRateCurrency,
  isShippingAttributeAllowed,
  parseDeliveryTime,
  parseShippingRateString,
} from "./logistics-parsing";

function generateShippingUniqueId(name: string, serviceLevel: string): string {
  const normalizedName = (name || "").trim().toLowerCase().replace(/\s+/g, "-");
  const normalizedLevel = (serviceLevel || "").trim().toLowerCase().replace(/\s+/g, "-");
  return `${normalizedName}_${normalizedLevel}`;
}

export function normalizeOzonRating(value: string | number | null | undefined): number {
  const parsedRating = parseEuropeanNumber(value);
  return Number.isFinite(parsedRating) ? Math.max(0, parsedRating) : 0;
}

export function parseAlternativeShippingRows(rawRows: string[][]): ShippingChannel[] {
  const parsed: ShippingChannel[] = [];
  const idCounter = new Map<string, number>();
  const headerIndex = rawRows.findIndex((row) => row.some((cell) => /^\s*(?:метод|delivery method|配送方式)\s*$/i.test(cell)));
  const headers = headerIndex >= 0 ? rawRows[headerIndex] : [];
  const fixedIndex = headers.findIndex((cell) => /^\s*(?:fix(?:ed)?(?: fee)?|固定费)(?:\s|\(|$)/i.test(cell));
  const variableIndex = headers.findIndex((cell) => /^\s*(?:var(?:iable)?(?: fee)?|每克费)(?:\s|\(|$)/i.test(cell));
  const currencyIndex = headers.findIndex((cell) => /^\s*(?:валюта|currency|币种|运费币种|货币)\s*$/i.test(cell));
  const separateFee = fixedIndex >= 0 && variableIndex >= 0;
  if (separateFee) {
    assertShippingRateCurrency(headers[fixedIndex]);
    assertShippingRateCurrency(headers[variableIndex]);
  }

  for (let i = headerIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (row.length < 10) continue;

    const name = row[1]?.trim();
    if (!name) continue;

    const rating = normalizeOzonRating(row[2]);
    const time = parseDeliveryTime(row[3] || "");
    if (currencyIndex >= 0) assertShippingRateCurrency(row[currencyIndex] || "");
    let rateText = row[4] || "";
    if (separateFee) {
      const variable = row[variableIndex]?.trim() ?? "";
      const unit = /\bkg\b|кг|千克|公斤/i.test(headers[variableIndex]) ? "kg" : "g";
      const enteredUnit = /(?:\/|每|per)\s*(?:\d+(?:[.,]\d+)?\s*)?(?:kg|кг|千克|公斤|g|г|克|lb|oz|磅|盎司)(?![a-z])/i.test(variable);
      const normalizedVariable = variable ? (enteredUnit ? variable : `${variable}/${unit}`) : "0/g";
      rateText = `${row[fixedIndex] || "0"} + ${normalizedVariable}`;
    }
    const { fixFee, varFeePerGram } = parseShippingRateString(rateText);
    const serviceLevel = "";
    const baseId = generateShippingUniqueId(name, serviceLevel);
    const count = idCounter.get(baseId) || 0;
    const uniqueId = count > 0 ? `${baseId}_${count + 1}` : baseId;
    idCounter.set(baseId, count + 1);

    parsed.push({
      id: uniqueId,
      name,
      thirdParty: name.split(" ")[0] || "",
      serviceTier: "",
      serviceLevel,
      fixFee,
      varFeePerGram,
      pricePerKg: fixFee + varFeePerGram * 1000,
      pricePerCubic: 0,
      minWeight: 0,
      maxWeight: 999999,
      maxLength: 999,
      maxWidth: 999,
      maxHeight: 999,
      maxSumDimension: 9999,
      deliveryTimeMin: time.min,
      deliveryTimeMax: time.max,
      deliveryTime: Math.round((time.min + time.max) / 2),
      billingType: "实际重量",
      volumetricDivisor: 0,
      ozonRating: rating,
      batteryAllowed: isShippingAttributeAllowed(row[6]),
      liquidAllowed: false,
    });
  }

  return parsed;
}
