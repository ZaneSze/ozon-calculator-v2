import { normalizeRubPerCny } from "./currency";
import {
  calculateElectronicFeeRub,
  ELECTRONIC_FEE_MAX_RUB,
  ELECTRONIC_FEE_MIN_RUB,
  ELECTRONIC_FEE_RATE,
  getLogisticsMode,
} from "./ogl";
import type { ShippingChannel } from "./types";

export interface ListingFeeSettings {
  /** 后台填写的单件最高价格，以报价口径的人民币填写。 */
  backendPriceRMB?: number;
  commissionRule?: "standard" | "loyalty-points";
  loyaltyPayoutRMB?: number;
  commissionModifierPercent?: number;
}

export type ListingElectronicFee = "official" | "included" | "none" | { amountRUB: number };

type FeeBand = { min: number; max: number; rate: number; fixed: number };
export const LISTING_FEE_ALL_PRICES = { min: 0, max: Infinity };

function nonnegative(value?: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** 已知平台积分补贴以报价人民币输入，并随同交易回款折算。 */
export function calculateListingLoyaltyPayout(
  context: Pick<ReturnType<typeof getListingPriceContext>, "quoteRate" | "settlementRate">,
  settings?: ListingFeeSettings,
): number {
  return settings?.commissionRule === "loyalty-points"
    ? nonnegative(settings.loyaltyPayoutRMB) * context.quoteRate / context.settlementRate
    : 0;
}

export function getListingPriceContext(
  priceRMB: number,
  settlementRubPerCny: number,
  settings?: ListingFeeSettings,
  quoteRubPerCny?: number,
) {
  const settlementRate = normalizeRubPerCny(settlementRubPerCny);
  const quoteRate = normalizeRubPerCny(quoteRubPerCny ?? settlementRate);
  const salePriceRUB = nonnegative(priceRMB) * settlementRate;
  const explicitBackendPrice = nonnegative(settings?.backendPriceRMB);
  const backendPriceRMB = explicitBackendPrice || salePriceRUB / quoteRate;
  const backendPriceRUB = explicitBackendPrice ? explicitBackendPrice * quoteRate : salePriceRUB;
  return { salePriceRUB, backendPriceRUB, backendPriceRMB, quoteRate, settlementRate, explicitBackendPrice };
}

/**
 * 佣金线以一个候选商品的人民币结算价为自变量。各断点两侧金额连续。
 * 未填后台最高价格时，使用目标售价代理后台价，以兼容原有报价。
 */
export function getListingCommissionBands(
  baseRatePercent: number,
  settlementRubPerCny: number,
  settings?: ListingFeeSettings,
  quoteRubPerCny?: number,
): FeeBand[] {
  const context = getListingPriceContext(0, settlementRubPerCny, settings, quoteRubPerCny);
  const backendPrice = context.backendPriceRUB / context.settlementRate;
  const adjustsLoyalty = settings?.commissionRule === "loyalty-points";
  const rate = Math.max(0, Math.min(100, nonnegative(baseRatePercent)) - nonnegative(settings?.commissionModifierPercent)) / 100;
  const loyaltyPayout = calculateListingLoyaltyPayout(context, settings);
  if (!backendPrice) return [{ ...LISTING_FEE_ALL_PRICES, rate, fixed: loyaltyPayout }];

  const standardFee = backendPrice * rate;
  // 官方积分促销机制取两项较大值：最高价×(最高费率-修正)×1%，或扣减促销价差后的佣金。
  const floor = adjustsLoyalty ? standardFee * 0.01 : standardFee;
  const adjustableFee = standardFee - backendPrice + loyaltyPayout;
  const threshold = floor - adjustableFee;
  if (threshold <= 0) return [{ ...LISTING_FEE_ALL_PRICES, rate: 1, fixed: adjustableFee }];
  return [
    { min: 0, max: threshold, rate: 0, fixed: floor },
    { min: threshold, max: Infinity, rate: 1, fixed: adjustableFee },
  ];
}

export function calculateListingCommission(
  context: ReturnType<typeof getListingPriceContext>,
  baseRatePercent: number,
  settings?: ListingFeeSettings,
): number {
  if (!(context.salePriceRUB > 0)) return 0;
  const price = context.salePriceRUB / context.settlementRate;
  const band = getListingCommissionBands(
    baseRatePercent, context.settlementRate, { ...settings, backendPriceRMB: context.explicitBackendPrice }, context.quoteRate,
  )
    .find(({ max }) => price <= max);
  return band ? price * band.rate + band.fixed : 0;
}

function isVerifiedOzonPartnerChannel(channel: ShippingChannel): boolean {
  const origin = channel.officialRateOrigin;
  if (origin?.kind !== "thirdParty") return false;
  // 仅使用已记录的 Ozon 商业合作配送费率来源。承运商品牌不能证明渠道接入平台。
  return /^https:\/\/global-help\.ozon(?:ru\.cn|\.com)(?:\/[a-z]{2})?\/fulfillment\/rfbs\/logistic-settings\/partner-delivery-ozon\/?(?:[?#]|$)/i.test(origin.articleUrl)
    && /^https:\/\/cdn\.ozone\.ru\/s3\/ozon-disk-api\/Partner_Delivery\//i.test(origin.downloadUrl);
}

export function usesBackendShippingValue(channel?: ShippingChannel | null): boolean {
  return Boolean(channel && (getLogisticsMode(channel) === "OGL" || isVerifiedOzonPartnerChannel(channel)));
}

export function getListingElectronicFeeMode(channel?: ShippingChannel | null): ListingElectronicFee {
  if (!channel) return "none";
  const fee = channel.electronicFee;
  if (fee === "official" || fee === "included" || fee === "none") return fee;
  if (fee && typeof fee === "object" && Number.isFinite(fee.amountRUB) && fee.amountRUB >= 0) return fee;
  return usesBackendShippingValue(channel) ? "official" : "none";
}

/** 固定限额始终按货件原始卢布货值判断，随后才折算人民币回款。 */
export function calculateListingElectronicFee(
  channel: ShippingChannel | undefined | null,
  backendParcelValueRUB: number,
  settlementRubPerCny: number,
): number {
  if (!Number.isFinite(backendParcelValueRUB) || backendParcelValueRUB <= 0) return 0;
  const mode = getListingElectronicFeeMode(channel);
  const feeRUB = typeof mode === "object" ? nonnegative(mode.amountRUB) : mode === "official" ? calculateElectronicFeeRub(backendParcelValueRUB) : 0;
  return feeRUB / normalizeRubPerCny(settlementRubPerCny);
}

/** 单件反推时，后台固定价为固定收费。使用目标售价估算后台价时，只有上下限形成分段。 */
export function getListingElectronicFeeBands(
  channel: ShippingChannel | undefined | null,
  settlementRubPerCny: number,
  settings?: ListingFeeSettings,
  quoteRubPerCny?: number,
): FeeBand[] {
  const context = getListingPriceContext(0, settlementRubPerCny, settings, quoteRubPerCny);
  const mode = getListingElectronicFeeMode(channel);
  if (mode !== "official" || context.backendPriceRUB > 0) {
    const fixed = typeof mode === "object" ? nonnegative(mode.amountRUB) / context.settlementRate
      : calculateListingElectronicFee(channel, context.backendPriceRUB, context.settlementRate);
    return [{ ...LISTING_FEE_ALL_PRICES, rate: 0, fixed }];
  }
  const minRMB = ELECTRONIC_FEE_MIN_RUB / context.settlementRate;
  const maxRMB = ELECTRONIC_FEE_MAX_RUB / context.settlementRate;
  const lower = minRMB / ELECTRONIC_FEE_RATE;
  const upper = maxRMB / ELECTRONIC_FEE_RATE;
  return [
    { min: 0, max: lower, rate: 0, fixed: minRMB },
    { min: lower, max: upper, rate: ELECTRONIC_FEE_RATE, fixed: 0 },
    { min: upper, max: Infinity, rate: 0, fixed: maxRMB },
  ];
}
