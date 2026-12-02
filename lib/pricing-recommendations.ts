import { calculatePriceQuote, reversePriceFromMargin } from "./calculator";
import { cnyToRub, compareCurrencyAmount, getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny, normalizeRubPerCny } from "./currency";
import { calculateImportVat, isImportTaxPending } from "./import-vat";
import { getShippingValueRange } from "./shipping-eligibility";
import { usesBackendShippingValue } from "./listing-fees";
import { getAfterSalesIssue } from "./after-sales";
import { getWhdEstimateVolumeLiters } from "./whd-resale";
import type { CalculationInput, CategoryCommission, ShippingChannel } from "./types";

export interface PricingOption {
  priceRMB: number;
  priceRUB: number;
  channelId: string;
  channelName: string;
  transportFee: number;
  oglServiceFee: number;
  shippingFee: number;
  netProfit: number;
  profitMargin: number;
  meetsTarget: boolean;
}

export interface PricingBoundary {
  before: PricingOption;
  after: PricingOption;
  priceIncrease: number;
  shippingIncrease: number;
  netProfitChange: number;
}

export interface PricingRecommendations {
  targetMargin: number;
  current: PricingOption | null;
  recommended: PricingOption | null;
  keepLowerTier: PricingOption | null;
  higherTierTarget: PricingOption | null;
  boundary: PricingBoundary | null;
  pendingTax: boolean;
}

type ChannelRange = {
  channel: ShippingChannel;
  firstCent: number;
  lastCent: number;
  contains: (price: number) => boolean;
};

// 价格只按前台人民币分离散，换算浮点误差不会把边界推入下一分。
function toCents(price: number, end: "min" | "max") {
  const cents = price * 100;
  const nearest = Math.round(cents);
  if (compareCurrencyAmount(cents, nearest) === 0) return nearest;
  return end === "min" ? Math.ceil(cents) : Math.floor(cents);
}

function getPriceRange(channel: ShippingChannel, preferred: CalculationInput["valueLimitCurrency"], rate: number, backendPriceRMB?: number): ChannelRange | null {
  const { currency, min, max } = getShippingValueRange(channel, preferred);
  const currencyRate = currency === "RUB" ? rate : 1;
  if (typeof backendPriceRMB === "number" && Number.isFinite(backendPriceRMB) && backendPriceRMB > 0 && usesBackendShippingValue(channel)) {
    const value = backendPriceRMB * currencyRate;
    if ((min !== undefined && compareCurrencyAmount(value, min) < 0) || (max !== undefined && compareCurrencyAmount(value, max) > 0)) return null;
    return { channel, firstCent: 1, lastCent: Infinity, contains: (price) => price > 0 };
  }
  const firstCent = Math.max(1, toCents((min ?? 0) / currencyRate, "min"));
  const lastCent = toCents((max ?? Infinity) / currencyRate, "max");
  if (!Number.isSafeInteger(firstCent) || firstCent > lastCent) return null;
  return {
    channel, firstCent, lastCent,
    contains(price) {
      const value = price * currencyRate;
      return (min === undefined || compareCurrencyAmount(value, min) >= 0)
        && (max === undefined || compareCurrencyAmount(value, max) <= 0);
    },
  };
}

function moreProfitable(a: PricingOption, b: PricingOption) {
  return b.netProfit - a.netProfit || a.shippingFee - b.shippingFee || a.channelId.localeCompare(b.channelId);
}

/** 当包裹属性不变时，比较实际可发档位与目标利润率。此函数不修改售价或渠道。 */
export function calculatePricingRecommendations(
  input: CalculationInput,
  commission: CategoryCommission,
  eligibleChannels: ShippingChannel[],
  targetMargin: number,
  selectedChannelId?: string | null
): PricingRecommendations {
  const target = Number.isFinite(targetMargin) ? targetMargin : 20;
  const rate = normalizeRubPerCny(input.exchangeRate);
  const settlementRate = getRiskAdjustedRubPerCny(rate, input.exchangeRateBuffer);
  const asSettlementInput = (price: number): CalculationInput => ({
    ...input,
    exchangeRate: settlementRate,
    quoteExchangeRate: rate,
    targetPriceRMB: getRiskAdjustedRevenueRMB(price, input.exchangeRateBuffer),
  });
  const settlement = asSettlementInput(input.targetPriceRMB);
  const pendingTax = isImportTaxPending(calculateImportVat(settlement, settlement.targetPriceRMB).basis);
  const empty = { targetMargin: target, current: null, recommended: null, keepLowerTier: null, higherTierTarget: null, boundary: null, pendingTax };
  if (input.purchaseCostMissing || getAfterSalesIssue(input.afterSales, input.weight,
    getWhdEstimateVolumeLiters(input.length, input.width, input.height)) || !eligibleChannels.length) return empty;

  const ranges = eligibleChannels.map((channel) => getPriceRange(channel, input.valueLimitCurrency, rate, input.listingFees?.backendPriceRMB))
    .filter((range): range is ChannelRange => range !== null);

  const quote = (priceRMB: number, channel: ShippingChannel): PricingOption | null => {
    const result = calculatePriceQuote(asSettlementInput(priceRMB), commission, channel);
    if (isImportTaxPending(result.importVat.basis) || result.afterSalesIssue) return null;
    const transportFee = result.costs.internationalShipping;
    const oglServiceFee = result.costs.oglServiceFee ?? 0;
    const profitMargin = result.afterSales?.profitMargin ?? result.profitMargin;
    return {
      priceRMB,
      priceRUB: cnyToRub(priceRMB, rate),
      channelId: channel.id,
      channelName: channel.name,
      transportFee,
      oglServiceFee,
      shippingFee: transportFee + oglServiceFee,
      netProfit: result.afterSales?.netProfit ?? result.netProfit,
      profitMargin,
      meetsTarget: profitMargin + 1e-7 >= target,
    };
  };
  const bestAt = (price: number, preferredId?: string | null) => {
    if (!Number.isFinite(price) || price <= 0) return null;
    const choices = ranges.filter((range) => range.contains(price));
    const preferredRange = preferredId && choices.find(({ channel }) => channel.id === preferredId);
    if (preferredRange) return quote(price, preferredRange.channel);
    return choices.map(({ channel }) => quote(price, channel))
      .filter((option): option is PricingOption => option !== null).sort(moreProfitable)[0] ?? null;
  };
  const solve = (channel: ShippingChannel, floorCents?: number) => {
    const floorPrice = (floorCents ?? 0) / 100;
    const solved = reversePriceFromMargin(target, settlement, commission, undefined, [channel], floorPrice);
    if (solved.error || solved.priceRMB <= 0) return null;
    const cents = Math.round(solved.priceRMB * settlementRate / rate * 100);
    if (!Number.isSafeInteger(cents) || cents < (floorCents ?? 1)) return null;
    const price = cents / 100;
    if (!getPriceRange(channel, input.valueLimitCurrency, rate, input.listingFees?.backendPriceRMB)?.contains(price)) return null;
    const result = quote(price, channel);
    return result?.meetsTarget ? result : null;
  };

  const solvedByChannel = new Map<string, PricingOption>();
  for (const { channel } of ranges) {
    const solved = solve(channel);
    if (solved) solvedByChannel.set(channel.id, solved);
  }
  const current = bestAt(input.targetPriceRMB, selectedChannelId);
  const recommended = [...solvedByChannel.values()].sort((a, b) => a.priceRMB - b.priceRMB || moreProfitable(a, b))[0] ?? null;

  // 在可发渠道集合改变的每一分比较利润，保留最便宜可行路径上的运费跃升。
  const changePoints = [...new Set(ranges.flatMap(({ firstCent, lastCent }) =>
    lastCent < Number.MAX_SAFE_INTEGER ? [firstCent, lastCent + 1] : [firstCent]))].sort((a, b) => a - b);
  const boundaries: PricingBoundary[] = [];
  let previous: PricingOption | null = null;
  changePoints.forEach((start, i) => {
    const next = changePoints[i + 1];
    const firstInBand = bestAt(start / 100);
    if (firstInBand && previous && previous.channelId !== firstInBand.channelId) {
      const shippingIncrease = firstInBand.shippingFee - previous.shippingFee;
      if (shippingIncrease >= 0.005) boundaries.push({
        before: previous,
        after: firstInBand,
        priceIncrease: Math.round((firstInBand.priceRMB - previous.priceRMB) * 100) / 100,
        shippingIncrease,
        netProfitChange: firstInBand.netProfit - previous.netProfit,
      });
    }
    // 某一档起点可能不满足 WHD 门槛，但末端仍可发。跨纯货值空档时保留上一可发价。
    if (next !== undefined) {
      const endOfBand = bestAt((next - 1) / 100);
      if (endOfBand || firstInBand) previous = endOfBand;
    }
  });

  const references = [input.targetPriceRMB, recommended?.priceRMB ?? 0].filter((price) => Number.isFinite(price) && price > 0);
  const crosses = ({ before, after }: PricingBoundary) => references.some((price) => price <= before.priceRMB)
    && references.some((price) => price >= after.priceRMB);
  const distance = ({ before, after }: PricingBoundary) =>
    Math.min(...references.map((price) => Math.max(before.priceRMB - price, price - after.priceRMB, 0) / price));
  const boundary = boundaries.sort((a, b) => Number(crosses(b)) - Number(crosses(a))
    || distance(a) - distance(b) || a.netProfitChange - b.netProfitChange || b.shippingIncrease - a.shippingIncrease)[0] ?? null;

  const lower = boundary && solvedByChannel.get(boundary.before.channelId);
  // 保留低档时优先给出最靠近临界点的可发价，另有全局最低达标价可选。
  const keepLowerTier = boundary && (!boundary.before.meetsTarget && lower && lower.priceRMB <= boundary.before.priceRMB
    ? lower
    : boundary.before);
  const higherChannel = boundary && ranges.find(({ channel }) => channel.id === boundary.after.channelId)?.channel;
  const higherTierTarget = higherChannel && boundary
    ? solve(higherChannel, Math.round(boundary.after.priceRMB * 100))
    : null;
  return { ...empty, current, recommended, keepLowerTier, higherTierTarget, boundary };
}
