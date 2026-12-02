/**
* Ozon rFBS 跨境精算核心代数模型
* 严格遵循 PRD v2.1 RMB主导模式
* 
* 核心变量定义（RMB主导）：
*   P_rmb = 用户输入的售价 (RMB)
*   P_rub = P_rmb × exchangeRate  (exchangeRate = 1 CNY = X RUB)
*   E = exchangeRate (汇率: 1 CNY = X RUB)
 *   C = 平台佣金率(%)
 *   W = 提现手续费率(%)
 *   Acpa = CPA广告占比(%)
 *   Fcpc = CPC广告单均转化成本(RMB)
 *   Rcost = 单件分摊退货成本(RMB)
 *   Ftotal = 单件总固定成本(RMB)
 *   M = 有效边际贡献率 = (1 - C) * (1 - W) - Acpa - Pfee
 *
 * 终极公式：
 *   正向算利润：净利润(RMB) = P_rmb * M - Ftotal
 *   逆向算售价：P_rmb = (Ftotal + 目标利润) / M
 *               P_rub = P_rmb × E
 *   佣金匹配：必须用 P_rub 去匹配 Ozon 三个阶梯
 */

import { CalculationInput, CalculationResult, CategoryCommission, CommissionTier, FulfillmentMode, ShippingChannel, UnavailableShippingChannel } from "./types";
import { calculateShippingCost, evaluateDimensionInterceptions, evaluateValueInterceptions, evaluateVolumetricWeightInterceptions, evaluateWeightInterceptions, parseBillingWeight } from "./data-hub-context";
import { cnyToRub, compareCurrencyAmount as compareAtBoundary, normalizeRubPerCny, rubToCny } from "./currency";
import { formatWeightWithKg } from "./weight-format";
import { calculateOglServiceFee, getLogisticsMode } from "./ogl";
import { calculateImportVat, compareVatThreshold, importVatBands, importTaxPendingMessage, isImportTaxPending, type ImportVatInput } from "./import-vat";
import { getShippingEdgeChecks, getShippingValueRange } from "./shipping-eligibility";
import { afterSalesLossLine, estimateAfterSales, getAfterSalesIssue, getWhdPriceIssue, requiresWhdWarehouse, WHD_MIN_PRICE_RUB } from "./after-sales";
import { getWhdEstimateVolumeLiters } from "./whd-resale";
import { calculateListingCommission, calculateListingElectronicFee, getListingCommissionBands, getListingElectronicFeeBands, getListingPriceContext, usesBackendShippingValue } from "./listing-fees";

// 佣金按卢布分取整。用真实查档的边界拆分，可覆盖费率反向跳变及费率表的空档。
function commissionPriceBands(commission: CategoryCommission, input: CalculationInput) {
  const rate = input.exchangeRate;
  const fixedBackend = getListingPriceContext(0, rate, input.listingFees, input.quoteExchangeRate).explicitBackendPrice;
  const starts = fixedBackend ? [] : getCommissionTiersForMode(commission, input.fulfillmentMode).flatMap((tier) => [
    (normalizeTierMin(tier) - 0.005) / rate,
    (normalizeTierMax(tier) + 0.005) / rate,
  ]).filter((value) => Number.isFinite(value) && value > 0);
  const boundaries = [0, ...new Set(starts)].sort((a, b) => a - b);
  return boundaries.flatMap((min, index) => {
    const max = boundaries[index + 1] ?? Infinity;
    const sample = Number.isFinite(max) ? (min + max) / 2 : min + 1;
    const price = getListingPriceContext(sample, rate, input.listingFees, input.quoteExchangeRate);
    const tierRate = getCommissionRate(commission, price.backendPriceRUB, input.fulfillmentMode);
    return getListingCommissionBands(tierRate, rate, input.listingFees, input.quoteExchangeRate)
      .map((fee) => ({ min: Math.max(min, fee.min), max: Math.min(max, fee.max), rate: fee.rate, fixed: fee.fixed, tierRate }))
      .filter((band) => band.min <= band.max);
  });
}

function getSettlementValueBounds(channel: ShippingChannel, input: Pick<CalculationInput, "exchangeRate" | "quoteExchangeRate" | "valueLimitCurrency" | "listingFees">) {
  const { currency, min, max } = getShippingValueRange(channel, input.valueLimitCurrency);
  const backend = input.listingFees?.backendPriceRMB;
  if (usesBackendShippingValue(channel) && typeof backend === "number" && Number.isFinite(backend) && backend > 0) {
    const value = currency === "RUB" ? cnyToRub(backend, input.quoteExchangeRate ?? input.exchangeRate) : backend;
    return (min !== undefined && compareVatThreshold(value, min) < 0) || (max !== undefined && compareVatThreshold(value, max) > 0)
      ? { min: Infinity, max: 0 } : { min: 0, max: Infinity };
  }
  const scale = currency === "RUB" ? 1 / input.exchangeRate : normalizeRubPerCny(input.quoteExchangeRate ?? input.exchangeRate) / input.exchangeRate;
  return { min: (min ?? 0) * scale, max: (max ?? Infinity) * scale };
}

export function getPlanningCommission(input: CalculationInput, matched?: CategoryCommission | null): CategoryCommission | undefined {
  const manual = input.listingFees?.manualCommissionPercent;
  if (typeof manual === "number" && Number.isFinite(manual) && manual >= 0 && manual <= 100) {
    return { primaryCategory: input.primaryCategory, secondaryCategory: input.secondaryCategory, tiers: [{ min: 0, max: Infinity, rate: manual }] };
  }
  return matched ?? undefined;
}

function getFbpWarehouseCost(input: CalculationInput) {
  if (input.fulfillmentMode !== "FBP") return 0;
  const fees = input.listingFees;
  const days = Math.ceil(normalizeMoney(fees?.fbpStorageDays ?? 0));
  const cubicMeters = normalizeMoney(input.length) * normalizeMoney(input.width) * normalizeMoney(input.height) / 1e6;
  const estimatedStorage = cubicMeters * (Math.min(30, Math.max(0, days - 90)) * 4
    + Math.min(60, Math.max(0, days - 120)) * 6 + Math.max(0, days - 180) * 8);
  return normalizeMoney(fees?.fbpInboundRMB ?? 0) + normalizeMoney(fees?.fbpHandlingRMB ?? 0)
    + (fees?.fbpStorageRMB === undefined ? estimatedStorage : normalizeMoney(fees.fbpStorageRMB));
}

function getInputCpcShare(input: CalculationInput) {
  return normalizePercent(input.listingFees?.advertisingOrderSharePercent ?? 100) / 100;
}

function getInputCpaShare(input: CalculationInput) {
  return normalizePercent(input.listingFees?.cpaAttributedSharePercent ?? 100) / 100;
}

// 佣金、OGL服务费和进口增值税分段计费，逐段求解以处理跨门槛时的利润跳变。
type ReversePriceResult = { priceRMB: number; commissionRate: number; channelId?: string; netProfit?: number; realizedMargin?: number; error?: string };

function reversePriceByBands(targetMargin: number, input: CalculationInput, commission: CategoryCommission, channel?: ShippingChannel, enforceValueLimits = false, storefrontScale = 100, minimumPriceRMB = 0): ReversePriceResult {
  if (input.purchaseCostMissing) return { priceRMB: 0, commissionRate: 0, error: "请填写采购成本，确认免费时填 0" };
  const itemVolumeLiters = getWhdEstimateVolumeLiters(input.length, input.width, input.height);
  const afterSalesIssue = getAfterSalesIssue(input.afterSales, input.weight, itemVolumeLiters);
  if (afterSalesIssue) return { priceRMB: 0, commissionRate: 0, error: afterSalesIssue };
  const rate = input.exchangeRate;
  if (!Number.isFinite(rate) || rate <= 0) return { priceRMB: 0, commissionRate: 0, error: "反推售价需要有效汇率" };
  const backend = getListingPriceContext(0, rate, input.listingFees, input.quoteExchangeRate);
  const fixedWhdIssue = backend.explicitBackendPrice ? getWhdPriceIssue(input.afterSales, backend.backendPriceRUB) : null;
  if (fixedWhdIssue) return { priceRMB: 0, commissionRate: 0, error: fixedWhdIssue };
  const whdMinimum = !backend.explicitBackendPrice && requiresWhdWarehouse(input.afterSales) ? WHD_MIN_PRICE_RUB / rate : 0;
  const weight = getChargeableWeight(input.length, input.width, input.height, input.weight, channel).chargeable;
  const transport = channel ? calculateShippingCost(channel, weight) : 0;
  const returnSplit = splitReturnCost(input.returnHandling, input.afterSales ? 0 : input.returnRate, input.purchaseCost, input.domesticShipping, transport);
  const variableCpc = input.cpcEnabled && input.cpcBillingMode === "salesPercent" && input.listingFees?.cpcCostPerOrderRMB === undefined
    ? normalizePercent(input.cpcSalesPercent) / 100 * getInputCpcShare(input) : 0;
  const fixedCpc = variableCpc > 0 ? 0 : calculateInputCpcCost(input, 0);
  const sellerFixed = normalizeMoney(input.purchaseCost) + normalizeMoney(input.domesticShipping) + normalizeMoney(input.packagingFee)
    + getFbpWarehouseCost(input) + returnSplit.domesticReturnLoss;
  const wRate = normalizePercent(input.withdrawalFee) / 100;
  const cpaRate = input.cpaEnabled ? normalizePercent(input.cpaRate) / 100 * getInputCpaShare(input) : 0;
  const paymentRate = normalizePercent(input.paymentFee) / 100;
  const programRate = normalizePercent(getInputPlatformProgramRate(input), 200) / 100;
  const serviceBands = getListingElectronicFeeBands(channel, rate, input.listingFees, input.quoteExchangeRate);
  const allVatBands = importVatBands(input);
  const vatBands = allVatBands.filter((band) => !isImportTaxPending(band.basis));
  const pending = allVatBands.find((band) => isImportTaxPending(band.basis));
  if (!vatBands.length) return { priceRMB: 0, commissionRate: 0, error: (pending && importTaxPendingMessage(pending.basis)) ?? "进口税费待估" };
  const value = enforceValueLimits && channel ? getSettlementValueBounds(channel, input) : { min: 0, max: Infinity };
  const taxCostBase = normalizeMoney(input.purchaseCost) + normalizeMoney(input.domesticShipping) + normalizeMoney(input.packagingFee);
  const fixedBusinessTax = input.taxEnabled ? normalizeMoney(input.businessTaxRMB ?? 0) : 0;
  const simulatedVat = input.taxEnabled && input.businessTaxRMB === undefined ? normalizePercent(input.vatRate) / 100 : 0;
  const corporateTax = input.taxEnabled ? normalizePercent(input.corporateTaxRate) / 100 : 0;
  if (!input.afterSales && targetMargin > 0 && corporateTax === 1) return { priceRMB: 0, commissionRate: 0, error: "所得税率为 100%，无法达到正利润率" };
  const preCorporateTarget = targetMargin / (targetMargin > 0 ? 1 - corporateTax : 1) / 100;
  const otherTaxBands = simulatedVat === 0 ? [{ min: 0, max: Infinity, fixed: fixedBusinessTax, percent: 0 }] : [
    { min: 0, max: taxCostBase, fixed: 0, percent: 0 },
    { min: taxCostBase, max: Infinity, fixed: -taxCostBase * simulatedVat, percent: simulatedVat },
  ];
  // 按可输入的前台人民币分取整，避免反推结果换回前台价后跨入另一档。
  const priceScale = storefrontScale * rate / normalizeRubPerCny(input.quoteExchangeRate ?? rate);
  const minimumSettlementPrice = minimumPriceRMB * storefrontScale / priceScale;
  let best = Infinity;
  let bestRate = 0;
  let bestProfit = 0;
  let bestMargin = 0;
  for (const tier of commissionPriceBands(commission, input)) {
    const basePlatformRate = tier.rate + cpaRate + variableCpc + paymentRate + programRate;
    for (const service of serviceBands) {
      for (const vat of vatBands) {
        for (const otherTax of otherTaxBands) {
          const platformRate = basePlatformRate + service.rate + vat.rate + vat.sellerDuty.rate;
          const platformFixed = transport + returnSplit.platformReturnLoss + fixedCpc + tier.fixed + service.fixed + vat.fixed + vat.sellerDuty.fixed;
          const lower = Math.max(tier.min, service.min, value.min, vat.minExclusive, otherTax.min, minimumSettlementPrice, whdMinimum);
          const upper = Math.min(tier.max, service.max, value.max, vat.maxInclusive, otherTax.max);
          if (lower > upper || lower === Infinity) continue;

          const denomPos = (1 - platformRate) * (1 - wRate) - otherTax.percent - preCorporateTarget;
          const numerPos = platformFixed * (1 - wRate) + sellerFixed + otherTax.fixed;
          const reqPos = denomPos > 0 ? numerPos / denomPos : lower;

          const requiredCandidates = [reqPos];
          if (input.afterSales) {
            const { successShare, loss } = afterSalesLossLine(input.afterSales, {
              rubPerCny: rate,
              itemWeightGrams: input.weight,
              itemVolumeLiters,
              productAndPacking: sellerFixed,
              shipping: transport,
              advertising: { rate: variableCpc, fixed: fixedCpc },
              importTax: { rate: vat.rate + vat.sellerDuty.rate, fixed: vat.fixed + vat.sellerDuty.fixed },
              importVat: { rate: vat.rate, fixed: vat.fixed },
              logisticsService: { rate: service.rate, fixed: service.fixed },
            });
            requiredCandidates.length = 0;
            requiredCandidates.push(lower);
            if (1 - platformRate !== 0) requiredCandidates.push(platformFixed / (1 - platformRate));
            // 提现和所得税各有一处折点；找出所有可能达标的分段起点，并逐个回算。
            for (const payoutFactor of new Set([1, 1 - wRate])) {
              const signedRate = (1 - platformRate) * payoutFactor - otherTax.percent;
              const signedCost = platformFixed * payoutFactor + sellerFixed + otherTax.fixed;
              if (signedRate !== 0) requiredCandidates.push(signedCost / signedRate);
              for (const corporateFactor of new Set([1, 1 - corporateTax])) {
                const slope = successShare * (signedRate * corporateFactor - targetMargin / 100) - loss.rate;
                if (slope > 0) requiredCandidates.push((successShare * signedCost * corporateFactor + loss.fixed) / slope);
              }
            }
          } else if (wRate > 0 && targetMargin < 0) {
            const denomZero = (1 - platformRate) - otherTax.percent - preCorporateTarget;
            const numerZero = platformFixed + sellerFixed + otherTax.fixed;
            requiredCandidates.push(denomZero > 0 ? numerZero / denomZero : lower);
          }

          for (const required of requiredCandidates) {
            const units = Math.max(1, Math.ceil(Math.max(lower, required) * priceScale - 1e-9));
            for (const tick of [units, units + 1]) {
              const price = tick / priceScale;
              if (!Number.isFinite(price) || price >= best || compareVatThreshold(price, upper) > 0) continue;
              if (compareVatThreshold(price, vat.minExclusive) <= 0) continue;
              const quote = calculatePriceQuote({ ...input, targetPriceRMB: price }, commission, channel);
              if (isImportTaxPending(quote.importVat.basis) || quote.afterSalesIssue || quote.commissionRate !== tier.tierRate) continue;
              const pricingProfit = quote.afterSales?.netProfit ?? quote.netProfit;
              const pricingRevenue = quote.afterSales?.expectedRevenue ?? price;
              if (pricingProfit + 0.0000001 < pricingRevenue * targetMargin / 100) continue;
              best = price;
              bestRate = quote.commissionRate;
              bestProfit = pricingProfit;
              bestMargin = quote.afterSales?.profitMargin ?? quote.profitMargin;
            }
          }
        }
      }
    }
  }
  return Number.isFinite(best)
    ? { priceRMB: best, commissionRate: bestRate, channelId: channel?.id, netProfit: bestProfit, realizedMargin: bestMargin }
    : { priceRMB: 0, commissionRate: 0, error: pending ? importTaxPendingMessage(pending.basis) ?? "进口税费待估" : "当前成本与费率下无法达到目标利润率" };
}

function needsImportVatPricing(input: CalculationInput) {
  return importVatBands(input).some((band) => band.rate > 0 || band.sellerDuty.rate > 0 || band.sellerDuty.fixed > 0 || isImportTaxPending(band.basis));
}

function reverseAcrossChannels(targetMargin: number, input: CalculationInput, commission: CategoryCommission, channels: ShippingChannel[], minimumPriceRMB = 0) {
  const afterSalesIssue = getAfterSalesIssue(input.afterSales, input.weight, getWhdEstimateVolumeLiters(input.length, input.width, input.height));
  if (afterSalesIssue) return { priceRMB: 0, commissionRate: 0, error: afterSalesIssue };
  const backend = getListingPriceContext(0, input.exchangeRate, input.listingFees, input.quoteExchangeRate);
  const fixedWhdIssue = backend.explicitBackendPrice ? getWhdPriceIssue(input.afterSales, backend.backendPriceRUB) : null;
  if (fixedWhdIssue) return { priceRMB: 0, commissionRate: 0, error: fixedWhdIssue };
  if (importVatBands(input).every((band) => isImportTaxPending(band.basis))) return reversePriceByBands(targetMargin, input, commission);
  let best: ReversePriceResult = { priceRMB: 0, commissionRate: 0, error: "没有同时满足物流限制和目标利润率的渠道" };
  for (const channel of channels) {
    if (input.hasBattery && !channel.batteryAllowed || input.hasLiquid && !channel.liquidAllowed) continue;
    const weight = getChargeableWeight(input.length, input.width, input.height, input.weight, channel);
    if (evaluateWeightInterceptions(input.weight, channel, {}).length
      || evaluateVolumetricWeightInterceptions(weight.volumetric, channel, {}).length
      || evaluateDimensionInterceptions(input.length, input.width, input.height, channel, {}).length) continue;
    const solved = reversePriceByBands(targetMargin, input, commission, channel, true, 100, minimumPriceRMB);
    if (!solved.error && (best.error || solved.priceRMB < best.priceRMB)) best = solved;
  }
  return best;
}

function parseFiniteNumber(value: number, fallback: number): number {
  const parsed = parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function hasCommissionTiers(tiers: CommissionTier[] | undefined): tiers is CommissionTier[] {
  return Array.isArray(tiers) && tiers.length > 0;
}

function normalizeTierMin(tier: CommissionTier): number {
  const parsed = parseFloat(String(tier.min));
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeTierMax(tier: CommissionTier): number {
  const rawMax = (tier as { max?: unknown }).max;
  if (rawMax === null || rawMax === undefined) return Infinity;
  const parsed = parseFloat(String(rawMax));
  return Number.isFinite(parsed) ? parsed : Infinity;
}

function normalizePercent(value: number, max: number = 100): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(max, Math.max(0, parsed));
}

function normalizeNonNegativePercent(value: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

function normalizeTargetMarginPercent(value: number, fallback: number = 20): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeMoney(value: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

function normalizeShippingLimit(value: number | undefined): number | undefined {
  return value !== undefined && value !== null && Number.isFinite(value) && value > 0 && value < 999999
    ? value
    : undefined;
}

// 佣金阶梯边界常量（RUB）
const TIER_BOUNDARIES = [
  { min: 0, max: 1500 },
  { min: 1500.01, max: 5000 },
  { min: 5000.01, max: Infinity },
];

/**
 * 根据卢布售价获取对应阶梯的佣金率
 * 注意：佣金匹配始终用 P_rub
 */
export function getCommissionRate(
  commission: CategoryCommission,
  priceRUB: number,
  fulfillmentMode: FulfillmentMode = "RFBS"
): number {
  return normalizePercent(getCommissionTierForPrice(commission, priceRUB, fulfillmentMode).rate);
}

export function getCommissionTiersForMode(
  commission: CategoryCommission,
  fulfillmentMode: FulfillmentMode = "RFBS"
): CommissionTier[] {
  const modeTiers = commission.modeTiers?.[fulfillmentMode];
  if (hasCommissionTiers(modeTiers)) return modeTiers;

  const rfbsTiers = commission.modeTiers?.RFBS;
  if (hasCommissionTiers(rfbsTiers)) return rfbsTiers;

  return hasCommissionTiers(commission.tiers) ? commission.tiers : [];
}

export function normalizeCommissionPriceRUB(priceRUB: number): number {
  if (!Number.isFinite(priceRUB)) return 0;
  const kopecks = priceRUB * 100;
  return Math.round(kopecks + Math.abs(kopecks) * Number.EPSILON * 2) / 100;
}

export function getCommissionTierForPrice(
  commission: CategoryCommission,
  priceRUB: number,
  fulfillmentMode: FulfillmentMode = "RFBS"
): CommissionTier {
  const tiers = getCommissionTiersForMode(commission, fulfillmentMode);
  if (tiers.length === 0) {
    return { min: 0, max: Infinity, rate: 0 };
  }

  const normalizedPriceRUB = normalizeCommissionPriceRUB(priceRUB);

  for (const tier of tiers) {
    if (normalizedPriceRUB >= normalizeTierMin(tier) && normalizedPriceRUB <= normalizeTierMax(tier)) {
      return tier;
    }
  }

  const sortedTiers = [...tiers].sort((a, b) => normalizeTierMin(a) - normalizeTierMin(b));
  return sortedTiers.find((tier) => normalizedPriceRUB <= normalizeTierMax(tier)) || sortedTiers[sortedTiers.length - 1];
}

/**
 * 计算体积重 (g)
 * 公式：长×宽×高 / divisor × 1000 (单位: cm, 结果: g)
 * 
 * @param length 长度 (cm)
 * @param width 宽度 (cm)
 * @param height 高度 (cm)
 * @param divisor 除数（默认12000，常用值：12000, 6000, 5000）
 */
export function calculateVolumetricWeight(
  length: number,
  width: number,
  height: number,
  divisor: number = 12000
): number {
  const safeLength = normalizeMoney(length);
  const safeWidth = normalizeMoney(width);
  const safeHeight = normalizeMoney(height);
  const safeDivisor = normalizeMoney(divisor);
  if (safeLength <= 0 || safeWidth <= 0 || safeHeight <= 0 || safeDivisor <= 0) return 0;
  return ((safeLength * safeWidth * safeHeight) / safeDivisor) * 1000;
}

/**
 * 获取计费重量 (g)
 * 
 * 如果提供了 shippingChannel，则使用 parseBillingWeight 正确计算计费类型（取大/体积重/实际重）
 * 否则回退到简化的取大逻辑（仅支持除数12000）
 * 
 * @param length 长度 (cm)
 * @param width 宽度 (cm)
 * @param height 高度 (cm)
 * @param actualWeight 实际重量 (g)
 * @param shippingChannel 可选的物流渠道（用于获取正确的除数和计费类型）
 */
export function getChargeableWeight(
  length: number,
  width: number,
  height: number,
  actualWeight: number,
  shippingChannel?: ShippingChannel
): { volumetric: number; chargeable: number; isVolumetric: boolean } {
  // 如果提供了物流渠道，使用 parseBillingWeight 获取正确的计费逻辑
  if (shippingChannel) {
    const result = parseBillingWeight(shippingChannel, length, width, height, actualWeight);
    return {
      volumetric: result.volumetricWeight,
      chargeable: result.billingWeight,
      isVolumetric: result.isVolumetric,
    };
  }
  
  // 兼容旧调用方式：使用默认除数12000，简单取大
  const volumetric = calculateVolumetricWeight(length, width, height);
  const safeActualWeight = normalizeMoney(actualWeight);
  const chargeable = Math.max(volumetric, safeActualWeight);
  return {
    volumetric,
    chargeable,
    isVolumetric: volumetric > safeActualWeight,
  };
}

/**
 * 按实际资金流向拆分退损：
 * - platformReturnLoss：退单不可退的国际运费摊销（从 Ozon 平台余额扣除）
 * - domesticReturnLoss：退单损失的国内采购货值与国内头程（由卖家回款覆盖）
 */
export function splitReturnCost(
  returnHandling: "destroy" | "resell" | "productOnly",
  returnRate: number,
  purchaseCost: number,
  domesticShipping: number,
  internationalShipping: number
): { platformReturnLoss: number; domesticReturnLoss: number; total: number } {
  const rate = normalizePercent(returnRate) / 100;
  const safePurchaseCost = normalizeMoney(purchaseCost);
  const safeDomesticShipping = normalizeMoney(domesticShipping);
  const safeInternationalShipping = normalizeMoney(internationalShipping);
  switch (returnHandling) {
    case "destroy": {
      const platformReturnLoss = safeInternationalShipping * rate;
      const domesticReturnLoss = (safePurchaseCost + safeDomesticShipping) * rate;
      return { platformReturnLoss, domesticReturnLoss, total: platformReturnLoss + domesticReturnLoss };
    }
    case "resell": {
      const platformReturnLoss = safeInternationalShipping * rate;
      return { platformReturnLoss, domesticReturnLoss: 0, total: platformReturnLoss };
    }
    case "productOnly": {
      const domesticReturnLoss = safePurchaseCost * rate;
      return { platformReturnLoss: 0, domesticReturnLoss, total: domesticReturnLoss };
    }
    default:
      return { platformReturnLoss: 0, domesticReturnLoss: 0, total: 0 };
  }
}

/**
 * 计算单件分摊退货成本 (RMB)
 */
export function calculateReturnCost(
  returnHandling: "destroy" | "resell" | "productOnly",
  returnRate: number,
  purchaseCost: number,
  domesticShipping: number,
  internationalShipping: number
): number {
  return splitReturnCost(
    returnHandling,
    returnRate,
    purchaseCost,
    domesticShipping,
    internationalShipping
  ).total;
}

/**
 * 计算 CPC 广告单均转化成本 (RMB)
 * bidCvr: F_cpc = 单次竞价(RUB) ÷ 转化率 ÷ RUB_PER_CNY
 * salesPercent: F_cpc = 当前售价(RMB) × 销售额目标百分比
 */
export function calculateCpcCost(
  cpcEnabled: boolean,
  cpcBid: number, // RUB
  cpcConversionRate: number, // 百分比
  exchangeRate: number, // RUB/CNY
  cpcBillingMode: CalculationInput["cpcBillingMode"] = "bidCvr",
  cpcSalesPercent: number = 0,
  priceRMB: number = 0
): number {
  if (!cpcEnabled) return 0;
  if (cpcBillingMode === "salesPercent") {
    const safePriceRMB = normalizeMoney(priceRMB);
    const safeSalesPercent = normalizePercent(cpcSalesPercent);
    if (safeSalesPercent <= 0 || safePriceRMB <= 0) return 0;
    return safePriceRMB * (safeSalesPercent / 100);
  }
  const safeBid = normalizeMoney(cpcBid);
  const safeConversionRate = normalizePercent(cpcConversionRate);
  if (safeBid <= 0 || safeConversionRate <= 0) return 0;
  const cvr = safeConversionRate / 100;
  return rubToCny(safeBid / cvr, exchangeRate);
}

function calculateInputCpcCost(input: CalculationInput, priceRMB: number = input.targetPriceRMB): number {
  if (!input.cpcEnabled) return 0;
  if (input.listingFees?.cpcCostPerOrderRMB !== undefined) return normalizeMoney(input.listingFees.cpcCostPerOrderRMB);
  return getInputCpcShare(input) * calculateCpcCost(
    input.cpcEnabled,
    input.cpcBid,
    input.cpcConversionRate,
    input.exchangeRate,
    input.cpcBillingMode || "bidCvr",
    input.cpcSalesPercent || 0,
    priceRMB
  );
}

export function calculateStarPlanFee(starPlanEnabled: boolean, starPlanRate: number, priceRMB: number): number {
  if (!starPlanEnabled) return 0;
  return normalizeMoney(priceRMB) * (normalizePercent(starPlanRate) / 100);
}

export function calculateOzonPremiumFee(ozonPremiumEnabled: boolean, ozonPremiumRate: number, priceRMB: number): number {
  if (!ozonPremiumEnabled) return 0;
  return normalizeMoney(priceRMB) * (normalizePercent(ozonPremiumRate) / 100);
}

function getInputStarPlanRate(input: CalculationInput): number {
  return input.starPlanEnabled ? normalizePercent(input.starPlanRate ?? 1.5) : 0;
}

function getInputOzonPremiumRate(input: CalculationInput): number {
  return input.ozonPremiumEnabled ? normalizePercent(input.ozonPremiumRate ?? 2.5) : 0;
}

function getInputPlatformProgramRate(input: CalculationInput): number {
  return getInputStarPlanRate(input) + getInputOzonPremiumRate(input);
}

/**
 * 计算 CPA 广告费 (RMB)
 * A_cpa = P_rmb × CPA占比
 * 注意：售价已经是 RMB，不需要再乘汇率
 */
export function calculateCpaCost(
  cpaEnabled: boolean,
  cpaRate: number, // 百分比
  priceRMB: number // RMB
): number {
  if (!cpaEnabled) return 0;
  return priceRMB * (normalizePercent(cpaRate) / 100);
}

/**
 * 计算有效边际贡献率 M
 * M = (1 - C) × (1 - W) - A_cpa - P_fee - 平台项目扣点
 */
export function calculateMarginalContribution(
  commissionRate: number,
  withdrawalFee: number,
  cpaRate: number,
  paymentFee: number = 0,
  starPlanRate: number = 0
): number {
  const C = normalizePercent(commissionRate) / 100;
  const W = normalizePercent(withdrawalFee) / 100;
  const Acpa = normalizePercent(cpaRate) / 100;
  const Pfee = normalizePercent(paymentFee) / 100;
  // 星星计划和 Premium 分别封顶后相加，总扣点仍可超过 100%。
  const platformProgramFee = normalizePercent(starPlanRate, 200) / 100;
  const netBeforeWithdrawal = 1 - C - Acpa - Pfee - platformProgramFee;
  return netBeforeWithdrawal > 0 ? netBeforeWithdrawal * (1 - W) : netBeforeWithdrawal;
}

/**
 * 核心：正向算利润 (RMB主导模式)
 * 净利润 (RMB) = P_rmb × M - F_total
 */
export function calculateNetProfit(
  priceRMB: number,
  marginalContribution: number,
  totalFixedCost: number
): number {
  const safePriceRMB = normalizeMoney(priceRMB);
  const safeMarginalContribution = Number.isFinite(Number(marginalContribution)) ? Number(marginalContribution) : 0;
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  return safePriceRMB * safeMarginalContribution - safeTotalFixedCost;
}

/**
 * 核心：逆向算售价 (RMB主导模式)
 * P_rmb = (F_total + 目标利润) / M
 * 返回 RMB 售价
 */
export function calculateRequiredPriceRMB(
  targetProfitRMB: number,
  marginalContribution: number,
  totalFixedCost: number
): number {
  const safeTargetProfitRMB = normalizeMoney(targetProfitRMB);
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  const safeMarginalContribution = Number.isFinite(Number(marginalContribution)) ? Number(marginalContribution) : 0;
  if (safeMarginalContribution <= 0) return 0;
  return (safeTotalFixedCost + safeTargetProfitRMB) / safeMarginalContribution;
}

/**
 * 高阶逆向推价：根据目标利润率反推售价（含阶梯佣金迭代匹配）
 * 
 * 核心公式：P_rmb = F_total / (M - T_m)
 * 其中：
 *   T_m = 目标利润率（如 0.2 表示 20%）
 *   M = 有效边际贡献率 = (1 - C) * (1 - W) - A_cpa - 支付手续费
 *   F_total = 总固定成本（采购+头程+包装+国际运费+CPC+退货）
 * 
 * 难点：M 和 F_total 都依赖售价（佣金阶梯、CPA 费）
 * 解决：迭代算法，最多迭代 5 次
 * 
 * 返回：{ priceRMB, commissionRate, error }
 */
export function reversePriceFromMargin(
  targetMarginPercent: number,
  input: CalculationInput,
  commission: CategoryCommission,
  shippingChannel: ShippingChannel | undefined,
  shippingChannels?: ShippingChannel[],
  minimumPriceRMB = 0,
): ReversePriceResult {
  if (input.purchaseCostMissing) return { priceRMB: 0, commissionRate: 0, error: "请填写采购成本，确认免费时填 0" };
  const margin = normalizeTargetMarginPercent(targetMarginPercent);
  const activeCommission = getPlanningCommission(input, commission) ?? commission;
  if (shippingChannels) {
    let candidates = shippingChannels;
    if (shippingChannel) {
      candidates = getLogisticsMode(shippingChannel) === "OGL"
        ? shippingChannels.filter((channel) => getLogisticsMode(channel) === "OGL" && channel.serviceLevel === shippingChannel.serviceLevel)
        : shippingChannels.filter((channel) => channel.id === shippingChannel.id);
    }
    return reverseAcrossChannels(margin, input, activeCommission, candidates, minimumPriceRMB);
  }
  return reversePriceByBands(margin, input, activeCommission, shippingChannel, false, 100, minimumPriceRMB);
}

/**
 * 验证逆向售价是否合法（落在对应佣金阶梯区间）
 * 使用 P_rub = P_rmb × E 去匹配阶梯
 */
export function validatePriceForTier(
  priceRMB: number,
  exchangeRate: number,
  commission: CategoryCommission,
  fulfillmentMode: FulfillmentMode = "RFBS"
): { valid: boolean; tier: number; rate: number; priceRUB: number } {
  const priceRUB = cnyToRub(priceRMB, exchangeRate);
  const tiers = getCommissionTiersForMode(commission, fulfillmentMode);
  const matchedTier = getCommissionTierForPrice(commission, priceRUB, fulfillmentMode);
  const tierIndex = tiers.indexOf(matchedTier);
  return { valid: tierIndex >= 0, tier: tierIndex, rate: matchedTier.rate, priceRUB: normalizeCommissionPriceRUB(priceRUB) };
}

/**
 * 六档定价推荐矩阵（固定锚点）- 迭代算法版本
 * 使用迭代法解决佣金阶梯与售价的循环依赖问题
 * 
 * 六个固定锚点：
 * - 引流价 (-5%): 用于破零，亏损引流
 * - 保本价 (0%): 绝对底线
 * - 起量价 (8%): 追求销量
 * - 常规价 (18%): 日常运营
 * - 高毛利 (30%): 核心盈利
 * - 极限价 (45%): 测试溢价空间
 * 
 * 标准公式：P_target = (采购 + 头程 + 包装 + 跨境运费 + 退货损耗 + CPC成本) / ((1 - 佣金%) × (1 - 提现手续费%) - CPA广告% - 目标利润%)
 */
export function calculateSixTierPricing(
  input: CalculationInput,
  commission: CategoryCommission,
  shippingChannel: ShippingChannel | undefined,
  shippingChannels?: ShippingChannel[]
): Array<{
  label: string;
  profitMargin: number;
  priceRMB: number;
  priceRUB: number;
  description: string;
  color: string;
  disabled: boolean;
  channelId?: string;
  netProfit?: number;
  realizedMargin?: number;
  error?: string;
}> {
  // 六个固定利润率锚点
  const anchors = [
    { label: "引流价", profitMargin: -5, description: "仅用于破零", color: "red" },
    { label: "保本价", profitMargin: 0, description: "绝对底线", color: "orange" },
    { label: "起量价", profitMargin: 8, description: "追求销量", color: "amber" },
    { label: "常规价", profitMargin: 18, description: "日常运营", color: "green" },
    { label: "高毛利", profitMargin: 30, description: "核心盈利", color: "blue" },
    { label: "极限价", profitMargin: 45, description: "测试溢价", color: "purple" },
  ];

  return anchors.map((anchor) => {
    const solved = reversePriceFromMargin(anchor.profitMargin, input, commission, shippingChannel, shippingChannels);
    return {
      ...anchor,
      priceRMB: solved.priceRMB,
      priceRUB: cnyToRub(solved.priceRMB, input.exchangeRate),
      disabled: Boolean(solved.error),
      channelId: solved.channelId,
      netProfit: solved.netProfit,
      realizedMargin: solved.realizedMargin,
      error: solved.error,
    };
  });
}

/**
 * 阶梯定价策略推演 (RMB主导模式)
 * 对每个阶梯佣金率分别代入逆向公式：
 *   P_rmb = (F_total + T) / M
 *   P_rub = P_rmb × E
 * 若 P_rub 落回提取该佣金C时的阶梯区间，则为合法解
 * 返回的售价全部为 RMB
 */
export function calculatePricingStrategies(
  commission: CategoryCommission,
  exchangeRate: number,
  withdrawalFee: number,
  cpaRate: number,
  totalFixedCost: number,
  paymentFee: number = 0,
  cpcSalesPercent: number = 0,
  starPlanRate: number = 0,
  fulfillmentMode: FulfillmentMode = "RFBS"
): {
  breakEven: number;
  lowProfit: number;
  mediumProfit: number;
  highProfit: number;
} {
  const strategies = {
    breakEven: 0,
    lowProfit: 0,
    mediumProfit: 0,
    highProfit: 0,
  };

  const targetMargins = [0, 0.1, 0.2, 0.3];

  const labels = ["breakEven", "lowProfit", "mediumProfit", "highProfit"] as const;
  const safeExchangeRate = parseFiniteNumber(exchangeRate, 12) > 0 ? parseFiniteNumber(exchangeRate, 12) : 12;
  const safeWithdrawalFee = normalizeNonNegativePercent(withdrawalFee);
  const safeCpaRate = normalizeNonNegativePercent(cpaRate);
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  const safePaymentFee = normalizeNonNegativePercent(paymentFee);
  const safeCpcSalesPercent = normalizePercent(cpcSalesPercent);

  for (let i = 0; i < targetMargins.length; i++) {
    const targetMargin = targetMargins[i];
    let validPriceRMB = Infinity;

    for (const tier of getCommissionTiersForMode(commission, fulfillmentMode)) {
      const M = calculateMarginalContribution(tier.rate, safeWithdrawalFee, safeCpaRate, safePaymentFee, starPlanRate) - (safeCpcSalesPercent / 100);
      const denominator = M - targetMargin;
      if (denominator <= 0) continue;

      // 按销售利润率反推售价：P_rmb * M - F = P_rmb * 目标利润率。
      const P_rmb = safeTotalFixedCost / denominator;
      // 转换为 P_rub 验证是否在当前阶梯区间
      const matchedTier = getCommissionTierForPrice(commission, cnyToRub(P_rmb, safeExchangeRate), fulfillmentMode);

      if (matchedTier === tier) {
        validPriceRMB = Math.min(validPriceRMB, P_rmb);
      }
    }

    strategies[labels[i]] = validPriceRMB === Infinity ? 0 : Math.ceil(validPriceRMB * 100) / 100;
  }

  return strategies;
}

/**
 * 黑洞预警检测 (RMB主导模式)
 * 检测当前售价是否处于阶梯佣金跃升边缘
 */
export function detectCommissionBlackHole(
  priceRMB: number,
  exchangeRate: number,
  commission: CategoryCommission,
  withdrawalFee: number,
  cpaRate: number,
  totalFixedCost: number,
  cpcCost: number,
  paymentFee: number = 0,
  starPlanRate: number = 0,
  fulfillmentMode: FulfillmentMode = "RFBS"
): string | null {
  const safePriceRMB = normalizeMoney(priceRMB);
  const safeExchangeRate = parseFiniteNumber(exchangeRate, 12) > 0 ? parseFiniteNumber(exchangeRate, 12) : 12;
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  if (safePriceRMB <= 0) return null;

  const priceRUB = cnyToRub(safePriceRMB, safeExchangeRate);
  const currentRate = getCommissionRate(commission, priceRUB, fulfillmentMode);

  for (const tier of getCommissionTiersForMode(commission, fulfillmentMode)) {
    if (tier.rate < currentRate) {
      // 将售价降到该阶梯的最大值（RUB），再转回 RMB
      const lowerPriceRUB = normalizeTierMax(tier);
      if (!Number.isFinite(lowerPriceRUB)) continue;
      const lowerPriceRMB = rubToCny(lowerPriceRUB, safeExchangeRate);
      const M_lower = calculateMarginalContribution(tier.rate, withdrawalFee, cpaRate, paymentFee, starPlanRate);
      const M_current = calculateMarginalContribution(currentRate, withdrawalFee, cpaRate, paymentFee, starPlanRate);

      if (M_lower > 0 && M_current > 0) {
        const profitLower = calculateNetProfit(lowerPriceRMB, M_lower, safeTotalFixedCost);
        const profitCurrent = calculateNetProfit(safePriceRMB, M_current, safeTotalFixedCost);

        if (profitLower > profitCurrent && profitLower > 0) {
          const diff = profitLower - profitCurrent;
          return `若降价至 ${lowerPriceRUB} ₽ (¥${lowerPriceRMB.toFixed(2)}) 触发低佣金档，净利润反而提升 ¥${diff.toFixed(2)}！`;
        }
      }
    }
  }
  return null;
}

/**
 * 汇率抗压测试 (RMB主导模式)
 * 
 * 核心逻辑：
 * - 前台卢布售价 (P_rub) 固定不变
 * - exchangeRate 表示 1 CNY = N RUB
 * - 卢布贬值/回款汇率恶化时，exchangeRate 上升，RMB 回款 = P_rub / 新汇率
 * - 压力利润 = 新 RMB 回款 × 边际贡献率 - 固定成本合计
 */
export function calculateExchangeRateStressTest(
  priceRMB: number,
  exchangeRate: number,
  commission: CategoryCommission,
  withdrawalFee: number,
  cpaRate: number,
  totalFixedCost: number,
  paymentFee: number = 0,
  cpcSalesPercent: number = 0,
  starPlanRate: number = 0,
  fulfillmentMode: FulfillmentMode = "RFBS",
  shippingChannel?: ShippingChannel,
  importVat?: ImportVatInput["importVat"],
  platformFixedCost: number = 0
): {
  at5PercentDrop: number;
  at10PercentDrop: number;
  zeroProfitRate: number;
} {
  const pRMB = normalizeMoney(priceRMB);
  const exRate = parseFiniteNumber(exchangeRate, 12);
  const safeExchangeRate = exRate > 0 ? exRate : 12;
  const wFee = normalizeNonNegativePercent(withdrawalFee);
  const wRate = normalizePercent(wFee) / 100;
  const cRate = normalizeNonNegativePercent(cpaRate);
  const pFee = normalizeNonNegativePercent(paymentFee);
  const cpcRate = normalizePercent(cpcSalesPercent) / 100;
  const fCost = normalizeMoney(totalFixedCost);
  const safePlatformFixed = Math.min(fCost, normalizeMoney(platformFixedCost));
  const sellerFixed = Math.max(0, fCost - safePlatformFixed);
  
  // 🔹 前台卢布售价（固定）
  const priceRUB = cnyToRub(pRMB, safeExchangeRate);
  
  // 当前佣金率
  const currentCommissionRate = getCommissionRate(commission, priceRUB, fulfillmentMode);
  const currentPlatformRate =
    normalizePercent(currentCommissionRate) / 100 +
    normalizePercent(cRate) / 100 +
    cpcRate +
    normalizePercent(pFee) / 100 +
    normalizePercent(starPlanRate, 200) / 100;
  const currentM = calculateMarginalContribution(currentCommissionRate, wFee, cRate, pFee, starPlanRate);

  // 计算回款汇率恶化后的利润（严格对齐 calculatePriceQuote 的平台回款提现口径）
  const calcProfitAtExchangeRate = (newExchangeRate: number) => {
    if (newExchangeRate <= 0) return -Infinity;
    
    const newPriceRMB = rubToCny(priceRUB, newExchangeRate);
    const newPriceRUB = cnyToRub(newPriceRMB, newExchangeRate);
    const newCommissionRate = getCommissionRate(commission, newPriceRUB, fulfillmentMode);
    const platformRate =
      normalizePercent(newCommissionRate) / 100 +
      normalizePercent(cRate) / 100 +
      cpcRate +
      normalizePercent(pFee) / 100 +
      normalizePercent(starPlanRate, 200) / 100;
    const tax = calculateImportVat({ importVat, exchangeRate: newExchangeRate }, newPriceRMB);
    const platformDeductions =
      newPriceRMB * platformRate +
      safePlatformFixed +
      calculateOglServiceFee(shippingChannel, newPriceRMB, newExchangeRate) +
      tax.amount +
      tax.sellerDutyRMB;
    const platformPayout = newPriceRMB - platformDeductions;
    const withdrawal = Math.max(0, platformPayout) * wRate;
    return platformPayout - withdrawal - sellerFixed;
  };

  // 回款汇率恶化 5%（1 CNY = N RUB 中的 N 上升 5%）
  const at5PercentDrop = calcProfitAtExchangeRate(safeExchangeRate * 1.05);
  
  // 回款汇率恶化 10%
  const at10PercentDrop = calcProfitAtExchangeRate(safeExchangeRate * 1.10);

  // 🔹 0 利润极值汇率
  let zeroProfitRate = 0;
  
  // 🔹 计算当前利润
  const currentProfit = calcProfitAtExchangeRate(safeExchangeRate);
  
  if (currentM > 0 && priceRUB > 0 && currentProfit > 0) {
    const serviceFeeRUB = calculateOglServiceFee(shippingChannel, pRMB, safeExchangeRate) * safeExchangeRate;
    const vatBands = importVatBands({ importVat, exchangeRate: safeExchangeRate });
    const vat = vatBands.find((band) => pRMB <= band.maxInclusive) ?? vatBands[0];
    const fixedCustomsRMB = importVat?.dutyMode === "manual" || (importVat?.dutyMode === undefined && importVat?.customsDutyRMB != null)
      ? (vat.basis === "customs" ? vat.assessedDuty.fixed * 0.22 : 0) + vat.sellerDuty.fixed : 0;
    const weightedFixed = (safePlatformFixed + fixedCustomsRMB) * (1 - wRate) + sellerFixed;
    const dutyTaxRUB = (vat.fixed + vat.sellerDuty.fixed - fixedCustomsRMB) * safeExchangeRate;
    const netRateAfterPlatform = 1 - currentPlatformRate - vat.rate - vat.sellerDuty.rate;
    zeroProfitRate = weightedFixed > 0 && netRateAfterPlatform > 0
      ? ((priceRUB * netRateAfterPlatform - serviceFeeRUB - dutyTaxRUB) * (1 - wRate)) / weightedFixed
      : 0;
    
    // 验证该汇率对应的佣金阶梯是否一致
    if (zeroProfitRate > 0) {
      const testPriceRMB = rubToCny(priceRUB, zeroProfitRate);
      const testPriceRUB = cnyToRub(testPriceRMB, zeroProfitRate);
      const testCommissionRate = getCommissionRate(commission, testPriceRUB, fulfillmentMode);
      
      if (testCommissionRate !== currentCommissionRate) {
        let low = safeExchangeRate;
        let high = safeExchangeRate * 2;
        let highProfit = calcProfitAtExchangeRate(high);
        while (isFinite(highProfit) && highProfit > 0 && high < safeExchangeRate * 8) {
          high *= 1.5;
          highProfit = calcProfitAtExchangeRate(high);
        }
        
        for (let i = 0; i < 20; i++) {
          const mid = (low + high) / 2;
          const profit = calcProfitAtExchangeRate(mid);
          
          if (!isFinite(profit)) {
            break;
          }
          
          if (Math.abs(profit) < 0.01) {
            zeroProfitRate = mid;
            break;
          }
          
          if (profit > 0) {
            low = mid;
          } else {
            high = mid;
          }
        }
      }
    }
  }
  
  if (currentProfit <= 0) {
    zeroProfitRate = 0;
  }

  return { 
    at5PercentDrop: isFinite(at5PercentDrop) ? at5PercentDrop : 0,
    at10PercentDrop: isFinite(at10PercentDrop) ? at10PercentDrop : 0,
    zeroProfitRate: isFinite(zeroProfitRate) && zeroProfitRate > 0 ? zeroProfitRate : 0
  };
}

/**
 * 利润演练：计算一个售价区间内的利润曲线数据 (RMB主导模式)
 * priceRange 为 RMB 售价数组
 */
export function calculateProfitCurve(
  priceRangeRMB: number[],
  exchangeRate: number,
  commission: CategoryCommission,
  withdrawalFee: number,
  cpaRate: number,
  totalFixedCost: number,
  paymentFee: number = 0,
  cpcSalesPercent: number = 0,
  starPlanRate: number = 0,
  fulfillmentMode: FulfillmentMode = "RFBS",
  shippingChannel?: ShippingChannel,
  importVat?: ImportVatInput["importVat"],
  platformFixedCost: number = 0
): { priceRMB: number; priceRUB: number; profit: number; commissionRate: number }[] {
  const safeExchangeRate = parseFiniteNumber(exchangeRate, 12) > 0 ? parseFiniteNumber(exchangeRate, 12) : 12;
  const safeWithdrawalFee = normalizeNonNegativePercent(withdrawalFee);
  const wRate = normalizePercent(safeWithdrawalFee) / 100;
  const safeCpaRate = normalizeNonNegativePercent(cpaRate);
  const safePaymentFee = normalizeNonNegativePercent(paymentFee);
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  const safePlatformFixed = Math.min(safeTotalFixedCost, normalizeMoney(platformFixedCost));
  const sellerFixed = Math.max(0, safeTotalFixedCost - safePlatformFixed);
  const cpcRate = normalizePercent(cpcSalesPercent) / 100;
  return priceRangeRMB.map((rawPriceRMB) => {
    const priceRMB = normalizeMoney(rawPriceRMB);
    const priceRUB = cnyToRub(priceRMB, safeExchangeRate);
    const rate = getCommissionRate(commission, priceRUB, fulfillmentMode);
    const platformRate =
      normalizePercent(rate) / 100 +
      normalizePercent(safeCpaRate) / 100 +
      cpcRate +
      normalizePercent(safePaymentFee) / 100 +
      normalizePercent(starPlanRate, 200) / 100;
    const tax = calculateImportVat({ importVat, exchangeRate: safeExchangeRate }, priceRMB);
    const platformDeductions =
      priceRMB * platformRate +
      safePlatformFixed +
      calculateOglServiceFee(shippingChannel, priceRMB, safeExchangeRate) +
      tax.amount +
      tax.sellerDutyRMB;
    const platformPayout = priceRMB - platformDeductions;
    const withdrawal = Math.max(0, platformPayout) * wRate;
    const profit = platformPayout - withdrawal - sellerFixed;
    return { priceRMB, priceRUB, profit, commissionRate: rate };
  });
}

/**
 * 计算多件装分摊运费利润 (RMB主导模式)
 */
export function getMultiItemParcel(input: CalculationInput, count: number) {
  const entered = input.multiItemParcel;
  const measured = (value?: number): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
  const fallback = [input.length, input.width, input.height].sort((a, b) => b - a);
  return {
    length: measured(entered?.length) ? entered.length : fallback[0],
    width: measured(entered?.width) ? entered.width : fallback[1],
    height: measured(entered?.height) ? entered.height : fallback[2] * count,
    weight: measured(entered?.weight) ? entered.weight : input.weight * count,
    estimated: ![entered?.length, entered?.width, entered?.height, entered?.weight].every(measured),
  };
}

export function calculateMultiItemProfit(
  itemCount: number,
  input: CalculationInput,
  shippingChannel: ShippingChannel,
  commission: CategoryCommission
) {
  const normalizedItemCount = Math.max(1, Math.floor(Number.isFinite(itemCount) ? itemCount : 1));
  const parcel = normalizedItemCount > 1 ? getMultiItemParcel(input, normalizedItemCount) : { ...input, estimated: false };
  if (input.purchaseCostMissing) return { error: "请填写采购成本，确认免费时填 0", estimated: parcel.estimated } as const;
  if (!Number.isFinite(input.targetPriceRMB) || input.targetPriceRMB <= 0 || !Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0) {
    return { error: "多件装测算需要有效售价和汇率", estimated: parcel.estimated } as const;
  }
  const pricing = getListingPriceContext(input.targetPriceRMB, input.exchangeRate, input.listingFees, input.quoteExchangeRate);
  const backend = usesBackendShippingValue(shippingChannel);
  const weight = parseBillingWeight(shippingChannel, parcel.length, parcel.width, parcel.height, parcel.weight);
  const needsDimensions = weight.divisor > 0 || [shippingChannel.maxLength, shippingChannel.maxWidth,
    shippingChannel.maxHeight, shippingChannel.maxSumDimension].some((limit) => normalizeShippingLimit(limit) !== undefined);
  if (!Number.isFinite(parcel.weight) || parcel.weight <= 0 || (needsDimensions &&
    [parcel.length, parcel.width, parcel.height].some((edge) => !Number.isFinite(edge) || edge <= 0))) {
    return { error: "请补全商品或整箱实重与渠道所需的包装尺寸", estimated: parcel.estimated } as const;
  }
  const constraints = [
    ...evaluateWeightInterceptions(parcel.weight, shippingChannel, {}),
    ...evaluateDimensionInterceptions(parcel.length, parcel.width, parcel.height, shippingChannel, {}),
    ...evaluateVolumetricWeightInterceptions(weight.volumetricWeight, shippingChannel, {}),
    ...evaluateValueInterceptions(
      (backend ? pricing.backendPriceRMB : pricing.salePriceRUB / pricing.quoteRate) * normalizedItemCount,
      (backend ? pricing.backendPriceRUB : pricing.salePriceRUB) * normalizedItemCount,
      shippingChannel, input.valueLimitCurrency,
    ),
  ];
  if (input.hasBattery && !shippingChannel.batteryAllowed || input.hasLiquid && !shippingChannel.liquidAllowed || constraints.length) {
    return { error: constraints[0]?.details ?? constraints[0]?.message ?? "所选渠道不支持该多件装货物", estimated: parcel.estimated } as const;
  }
  const transportPerItem = calculateShippingCost(shippingChannel, weight.billingWeight) / normalizedItemCount;
  const quote = calculatePriceQuote(input, commission, shippingChannel, { itemCount: normalizedItemCount, transportPerItem, weightGrams: parcel.weight });
  const taxIssue = importTaxPendingMessage(quote.importVat.basis);
  const estimateIssue = quote.afterSalesIssue;
  if (taxIssue || estimateIssue) return { error: taxIssue ?? estimateIssue ?? "测算条件不足", estimated: parcel.estimated } as const;
  const profit = quote.afterSales?.netProfit ?? quote.netProfit;
  return {
    profitPerItem: profit,
    totalProfit: profit * normalizedItemCount,
    profitMargin: quote.afterSales?.profitMargin ?? quote.profitMargin,
    estimated: parcel.estimated,
  };
}

/**
 * 划线原价推导 (RMB主导模式)
 * 划线原价 = 推演售价 P_rmb / (1 - 大促折扣率)
 */
export function calculateOriginalPrice(
  sellingPriceRMB: number,
  promotionDiscount: number
): number {
  const safeSellingPriceRMB = normalizeMoney(sellingPriceRMB);
  if (safeSellingPriceRMB <= 0) return 0;
  const discount = normalizePromotionDiscount(promotionDiscount);
  return safeSellingPriceRMB / (1 - discount / 100);
}

export function normalizePromotionDiscount(promotionDiscount: number): number {
  return normalizePercent(promotionDiscount, 99);
}

/**
 * ROAS 计算 (RMB主导模式)
 * ROAS = 收入(RMB) / 广告支出(RMB)
 */
export function calculateROAS(
  priceRMB: number,
  totalAdCost: number
): number {
  const safePriceRMB = normalizeMoney(priceRMB);
  const safeTotalAdCost = normalizeMoney(totalAdCost);
  if (safeTotalAdCost <= 0) return Infinity;
  return safePriceRMB / safeTotalAdCost;
}

/**
 * 盈亏平衡 ROAS 底线
 */
export function calculateBreakEvenROAS(
  totalCost: number,
  totalAdCost: number
): number {
  const safeTotalCost = normalizeMoney(totalCost);
  const safeTotalAdCost = normalizeMoney(totalAdCost);
  if (safeTotalAdCost <= 0) return 0;
  return safeTotalCost / safeTotalAdCost;
}

/**
 * 计算保本 ACOS (Advertising Cost of Sales)
 * 公式：保本 ACOS = 毛利(扣除广告前) / 销售额
 * 
 * 毛利(扣除广告前) = P_rmb × (1 - C%) × (1 - W%) - F_total_without_ads
 * 其中 F_total_without_ads 不包含广告费
 * 
 * CPA 模式：CPA 费用已经包含在边际贡献率 M 中，需要重新计算
 * CPC 模式：CPC 费用在固定成本中，需要扣除
 */
export function calculateBreakEvenACOS(
  priceRMB: number,
  commissionRate: number,
  withdrawalFee: number,
  cpaEnabled: boolean,
  cpaRate: number,
  totalFixedCostWithoutAds: number,
  paymentFee: number = 0,
  starPlanRate: number = 0
): number {
  const safePriceRMB = normalizeMoney(priceRMB);
  const safeTotalFixedCostWithoutAds = normalizeMoney(totalFixedCostWithoutAds);
  if (safePriceRMB <= 0) return 0;
  
  // 计算不包含 CPA 的边际贡献率
  const M = calculateMarginalContribution(commissionRate, withdrawalFee, 0, paymentFee, starPlanRate);
  
  // 毛利(扣除广告前) = P_rmb × M - F_total_without_ads
  const grossProfitBeforeAds = safePriceRMB * M - safeTotalFixedCostWithoutAds;
  
  // 保本 ACOS = 毛利(扣除广告前) / 销售额
  const breakEvenACOS = (grossProfitBeforeAds / safePriceRMB) * 100;
  
  return Math.max(0, breakEvenACOS);
}

/**
 * CVR 灵敏度分析
 * 计算 CVR 提升 1% 对成本和利润的影响
 * 
 * 返回：{
 *   costReduction: 单均转化成本下降金额 (RMB),
 *   profitIncreasePercent: 净利润提升百分比
 * }
 */
export function calculateCVRsensitivity(
  currentCVR: number, // 当前转化率 (%)
  cpcBid: number, // 单次竞价 (RUB)
  exchangeRate: number, // RUB/CNY
  currentProfit: number, // 当前净利润 (RMB)
  priceRMB: number // 售价 (RMB)
): {
  costReduction: number;
  profitIncreasePercent: number;
  newCost: number;
  currentCost: number;
} {
  const safeCurrentCVR = normalizePercent(currentCVR);
  const safeCpcBid = normalizeMoney(cpcBid);
  const safeCurrentProfit = Number.isFinite(Number(currentProfit)) ? Number(currentProfit) : 0;
  const safePriceRMB = normalizeMoney(priceRMB);
  if (safeCurrentCVR <= 0 || safeCurrentCVR >= 100 || safeCpcBid <= 0 || safePriceRMB <= 0) {
    return {
      costReduction: 0,
      profitIncreasePercent: 0,
      newCost: 0,
      currentCost: 0
    };
  }
  
  // 当前单均转化成本
  const currentCost = rubToCny(safeCpcBid / (safeCurrentCVR / 100), exchangeRate);
  
  // CVR 提升 1% 后的成本
  const newCVR = Math.min(100, safeCurrentCVR + 1);
  const newCost = rubToCny(safeCpcBid / (newCVR / 100), exchangeRate);
  
  // 成本下降
  const costReduction = currentCost - newCost;
  
  // 净利润提升百分比
  const newProfit = safeCurrentProfit + costReduction;
  const profitIncreasePercent = safeCurrentProfit > 0 
    ? ((newProfit - safeCurrentProfit) / Math.abs(safeCurrentProfit)) * 100 
    : 0;
  
  return {
    costReduction,
    profitIncreasePercent,
    newCost,
    currentCost
  };
}

/**
 * 税务沙盘：默认不改变系统原有净利润口径，只在开启时给出税后视图。
 *
 * 这里采用保守估算：
 * - 销项税 = 售价 × 增值税率
 * - 可抵扣进项税 = 采购/头程/包装 × 增值税率
 * - 企业所得税按扣除增值税后的正利润估算
 */
export function calculateTaxSimulation(
  input: CalculationInput,
  preTaxNetProfit: number
): NonNullable<CalculationResult["taxes"]> {
  const enabled = input.taxEnabled === true;
  const normalizedVatRate = normalizePercent(input.vatRate || 0);
  const normalizedCorporateTaxRate = normalizePercent(input.corporateTaxRate || 0);
  const vatRate = normalizedVatRate / 100;
  const corporateTaxRate = normalizedCorporateTaxRate / 100;
  const priceRMB = normalizeMoney(input.targetPriceRMB);
  const safePreTaxNetProfit = Number.isFinite(Number(preTaxNetProfit)) ? Number(preTaxNetProfit) : 0;

  if (!enabled) {
    return {
      enabled: false,
      vatRate: normalizedVatRate,
      corporateTaxRate: normalizedCorporateTaxRate,
      outputVat: 0,
      inputVatCredit: 0,
      vatPayable: 0,
      corporateTax: 0,
      preTaxNetProfit: safePreTaxNetProfit,
      afterTaxNetProfit: safePreTaxNetProfit,
      afterTaxProfitMargin: priceRMB > 0 ? (safePreTaxNetProfit / priceRMB) * 100 : 0,
    };
  }

  const outputVat = input.businessTaxRMB === undefined ? priceRMB * vatRate : normalizeMoney(input.businessTaxRMB);
  const inputVatCredit = input.businessTaxRMB === undefined
    ? (normalizeMoney(input.purchaseCost) + normalizeMoney(input.domesticShipping) + normalizeMoney(input.packagingFee)) * vatRate : 0;
  const vatPayable = Math.max(0, outputVat - inputVatCredit);
  const taxableProfit = Math.max(0, safePreTaxNetProfit - vatPayable);
  const corporateTax = taxableProfit * corporateTaxRate;
  const afterTaxNetProfit = safePreTaxNetProfit - vatPayable - corporateTax;

  return {
    enabled,
    vatRate: normalizedVatRate,
    corporateTaxRate: normalizedCorporateTaxRate,
    outputVat,
    inputVatCredit,
    vatPayable,
    corporateTax,
    preTaxNetProfit: safePreTaxNetProfit,
    afterTaxNetProfit,
    afterTaxProfitMargin: priceRMB > 0 ? (afterTaxNetProfit / priceRMB) * 100 : 0,
  };
}

/**
 * 佣金跳档感应
 * 检测当前售价是否处于佣金阶梯跳档点的 ±2% 范围内
 * 
 * 返回：优化建议或 null
 */
export function detectCommissionTierBoundary(
  priceRUB: number,
  exchangeRate: number,
  commission: CategoryCommission,
  withdrawalFee: number,
  cpaRate: number,
  totalFixedCost: number,
  paymentFee: number = 0,
  starPlanRate: number = 0,
  fulfillmentMode: FulfillmentMode = "RFBS"
): { 
  isNearBoundary: boolean; 
  suggestion?: string;
  lowerPriceRUB?: number;
  lowerPriceRMB?: number;
  profitIncrease?: number;
} {
  const normalizedPriceRUB = normalizeCommissionPriceRUB(priceRUB);
  const safeExchangeRate = parseFiniteNumber(exchangeRate, 12) > 0 ? parseFiniteNumber(exchangeRate, 12) : 12;
  const safeTotalFixedCost = normalizeMoney(totalFixedCost);
  if (normalizedPriceRUB <= 0) return { isNearBoundary: false };

  const tiers = getCommissionTiersForMode(commission, fulfillmentMode);
  const boundaries = tiers
    .map((tier) => normalizeTierMax(tier))
    .filter((max): max is number => Number.isFinite(max))
    .sort((a, b) => a - b);
  
  for (const boundary of boundaries) {
    // 计算 ±2% 范围
    const lowerBound = boundary * 0.98;
    const upperBound = boundary * 1.02;
    
    // 检测是否在边界附近
    if (normalizedPriceRUB >= lowerBound && normalizedPriceRUB <= upperBound) {
      // 当前售价在边界附近，计算降价到边界以下的利润
      const targetPriceRUB = boundary - 1; // 降到边界以下 1 RUB
      const targetPriceRMB = rubToCny(targetPriceRUB, safeExchangeRate);
      
      // 计算降价后的佣金率
      const lowerCommissionRate = getCommissionRate(commission, targetPriceRUB, fulfillmentMode);
      const currentCommissionRate = getCommissionRate(commission, normalizedPriceRUB, fulfillmentMode);
      
      // 如果降价后佣金率更低
      if (lowerCommissionRate < currentCommissionRate) {
        const M_lower = calculateMarginalContribution(lowerCommissionRate, withdrawalFee, cpaRate, paymentFee, starPlanRate);
        const M_current = calculateMarginalContribution(currentCommissionRate, withdrawalFee, cpaRate, paymentFee, starPlanRate);
        
        if (M_lower > 0 && M_current > 0) {
          const profitLower = calculateNetProfit(targetPriceRMB, M_lower, safeTotalFixedCost);
          const currentPriceRMB = rubToCny(normalizedPriceRUB, safeExchangeRate);
          const profitCurrent = calculateNetProfit(currentPriceRMB, M_current, safeTotalFixedCost);
          
          if (profitLower > profitCurrent) {
            return {
              isNearBoundary: true,
              suggestion: `💡 优化建议：微调售价至 ${targetPriceRUB.toFixed(0)} ₽ 可降低佣金比例至 ${lowerCommissionRate}%，利润反而增加 ¥${(profitLower - profitCurrent).toFixed(2)}`,
              lowerPriceRUB: targetPriceRUB,
              lowerPriceRMB: targetPriceRMB,
              profitIncrease: profitLower - profitCurrent
            };
          }
        }
      }
    }
  }
  
  return { isNearBoundary: false };
}

/**
 * 按每克运费估算可节省的运费，固定费不随减重变化。
 * 
 * 返回：优化建议或 null
 */
export function detectShippingWeightBoundary(
  currentChargeableWeight: number,
  shippingChannel: ShippingChannel | undefined
): {
  isNearBoundary: boolean;
  suggestion?: string;
  weightToReduce?: number;
  costSaving?: number;
} {
  if (!shippingChannel) {
    return { isNearBoundary: false };
  }

  const safeChargeableWeight = normalizeMoney(currentChargeableWeight);
  if (safeChargeableWeight <= 0) {
    return { isNearBoundary: false };
  }
  
  const minWeight = normalizeShippingLimit(shippingChannel.minWeight) ?? 0;
  const weightToReduce = Math.floor(Math.min(safeChargeableWeight * 0.1, 50, safeChargeableWeight - minWeight));
  if (weightToReduce > 0) {
    const costSaving = weightToReduce * normalizeMoney(shippingChannel.varFeePerGram);
    
    if (costSaving > 0.5) { // 只有节省超过 0.5 元才提示
      return {
        isNearBoundary: true,
        suggestion: `计费重若减少 ${formatWeightWithKg(weightToReduce)}，按当前渠道每克费率预计节省 ¥${costSaving.toFixed(2)}`,
        weightToReduce,
        costSaving
      };
    }
  }
  
  return { isNearBoundary: false };
}

/**
 * 物流拦截极限检测
 * 检测包裹尺寸是否接近物流渠道的限制
 * 
 * 返回：警告信息数组
 */
export function detectShippingDimensionLimits(
  length: number,
  width: number,
  height: number,
  shippingChannel: ShippingChannel | undefined
): Array<{
  type: 'length' | 'width' | 'height' | 'sum' | 'longEdge';
  current: number;
  limit: number;
  warning: string;
}> {
  const warnings: Array<{
    type: 'length' | 'width' | 'height' | 'sum' | 'longEdge';
    current: number;
    limit: number;
    warning: string;
  }> = [];
  
  if (!shippingChannel) return warnings;
  
  // 包裹可以旋转，尺寸预警必须和物流拦截一样按三边排序后比较。
  const safeLength = normalizeMoney(length);
  const safeWidth = normalizeMoney(width);
  const safeHeight = normalizeMoney(height);
  const checks = getShippingEdgeChecks(safeLength, safeWidth, safeHeight, shippingChannel);
  const outside = checks.find(({ current, limit }) => compareAtBoundary(current, limit) > 0);
  const near = outside ?? checks.find(({ current, limit }) => current >= limit * 0.95);
  if (near) warnings.push({
    type: "longEdge",
    current: near.current,
    limit: near.limit,
    warning: outside
      ? '🚫 ' + near.label + '超出物流限制！当前 ' + near.current + ' cm，最大 ' + near.limit + ' cm'
      : '⚠️ ' + near.label + '接近物流限制 (' + near.current + '/' + near.limit + ' cm)',
  });

  // 检测边长总和
  const sumDimension = safeLength + safeWidth + safeHeight;
  const maxSumDimension = normalizeShippingLimit(shippingChannel.maxSumDimension);
  if (maxSumDimension !== undefined && sumDimension > 0) {
    const exceedsLimit = compareAtBoundary(sumDimension, maxSumDimension) > 0;
    if (sumDimension >= maxSumDimension * 0.95 && !exceedsLimit) {
      warnings.push({
        type: 'sum',
        current: sumDimension,
        limit: maxSumDimension,
        warning: `⚠️ 边长总和接近限制 (${sumDimension}/${maxSumDimension} cm)`
      });
    }
    if (exceedsLimit) {
      warnings.push({
        type: 'sum',
        current: sumDimension,
        limit: maxSumDimension,
        warning: `🚫 边长总和超出限制！当前 ${sumDimension} cm，最大 ${maxSumDimension} cm`
      });
    }
  }
  
  return warnings;
}

/** 按实际费用逐项核算，供主结果、场景和反推回算共用。 */
export function calculatePriceQuote(
  input: CalculationInput,
  commission?: CategoryCommission | null,
  channel?: ShippingChannel | null,
  parcel?: { transportPerItem: number; itemCount: number; weightGrams?: number }
) {
  const activeCommission = getPlanningCommission(input, commission) ?? {
    primaryCategory: input.primaryCategory,
    secondaryCategory: input.secondaryCategory,
    tiers: [
      { min: 0, max: 1500, rate: 12 },
      { min: 1500.01, max: 5000, rate: 15 },
      { min: 5000.01, max: Infinity, rate: 18 },
    ],
  };
  const priceRMB = normalizeMoney(input.targetPriceRMB);
  const rate = normalizeRubPerCny(input.exchangeRate);
  const pricing = getListingPriceContext(priceRMB, rate, input.listingFees, input.quoteExchangeRate);
  const priceRUB = pricing.salePriceRUB;
  const commissionRate = getCommissionRate(activeCommission, pricing.backendPriceRUB, input.fulfillmentMode);
  const purchase = normalizeMoney(input.purchaseCost);
  const domesticShipping = normalizeMoney(input.domesticShipping);
  const packaging = normalizeMoney(input.packagingFee);
  const fbpWarehouse = getFbpWarehouseCost(input);
  const weight = getChargeableWeight(input.length, input.width, input.height, input.weight, channel ?? undefined);
  const internationalShipping = parcel?.transportPerItem ?? (channel ? calculateShippingCost(channel, weight.chargeable) : 0);
  const count = parcel?.itemCount ?? 1;
  const orderPriceRMB = priceRMB * count;
  const oglServiceFee = calculateListingElectronicFee(channel, pricing.backendPriceRUB * count, rate) / count;
  const customs = input.importVat;
  const parcelTax = count > 1 && customs ? {
    ...customs,
    customsValueEUR: customs.customsValueEUR === undefined ? undefined : customs.customsValueEUR * count,
    customsWeightGrams: customs.customsWeightGrams === undefined ? undefined : (input.multiItemParcel?.weight ?? customs.customsWeightGrams * count),
    dutyMode: customs.customsDutyRMB !== undefined ? customs.dutyMode ?? "manual" as const : customs.dutyMode,
    customsDutyRMB: input.multiItemParcel?.customsDutyRMB,
  } : customs;
  const importVat = calculateImportVat({ ...input, importVat: parcelTax, exchangeRate: rate, weight: parcel?.weightGrams ?? normalizeMoney(input.weight) * count }, orderPriceRMB);
  const returnSplit = splitReturnCost(input.returnHandling, input.afterSales ? 0 : input.returnRate, purchase, domesticShipping, internationalShipping);
  const importVatFee = importVat.amount / count;
  const importDutyFee = importVat.sellerDutyRMB / count;
  const commissionFee = calculateListingCommission(pricing, commissionRate, input.listingFees);
  const cpaCost = calculateCpaCost(input.cpaEnabled, input.cpaRate, priceRMB) * getInputCpaShare(input);
  // CPC 点击转化成本或手填金额以每笔订单计。百分比模式先算整单，再统一分摊。
  const cpcCost = calculateInputCpcCost({ ...input, exchangeRate: rate }, orderPriceRMB) / count;
  const paymentFee = priceRMB * normalizePercent(input.paymentFee) / 100;
  const starPlanFee = priceRMB * getInputStarPlanRate(input) / 100;
  const ozonPremiumFee = priceRMB * getInputOzonPremiumRate(input) / 100;
  const platformDeductions =
    commissionFee +
    internationalShipping +
    oglServiceFee +
    returnSplit.platformReturnLoss +
    cpaCost +
    cpcCost +
    paymentFee +
    starPlanFee +
    ozonPremiumFee +
    importVatFee +
    importDutyFee;
  const platformPayout = priceRMB - platformDeductions;
  const withdrawalFee = Math.max(0, platformPayout) * normalizePercent(input.withdrawalFee) / 100;
  const netPayout = platformPayout - withdrawalFee;
  const sellerSelfPaid = purchase + domesticShipping + packaging + fbpWarehouse;
  const costsBeforeTax = {
    purchase,
    domesticShipping,
    packaging,
    fbpWarehouse,
    internationalShipping,
    oglServiceFee,
    importVat: importVatFee,
    importDuty: importDutyFee,
    commission: commissionFee,
    cpaCost,
    cpcCost,
    returnCost: returnSplit.total,
    withdrawalFee,
    paymentFee,
    starPlanFee,
    ozonPremiumFee,
  };
  const costBeforeTax = Object.values(costsBeforeTax).reduce((total, fee) => total + fee, 0);
  const taxes = calculateTaxSimulation(input, priceRMB - costBeforeTax);
  const total = costBeforeTax + taxes.vatPayable + taxes.corporateTax;
  const netProfit = taxes.afterTaxNetProfit;
  // 签收扣款和按下单量加权的售后结果分开列示。
  const itemVolumeLiters = getWhdEstimateVolumeLiters(input.length, input.width, input.height);
  const afterSalesIssue = getAfterSalesIssue(input.afterSales, input.weight, itemVolumeLiters) ?? getWhdPriceIssue(input.afterSales, pricing.backendPriceRUB);
  const afterSales = input.afterSales && !afterSalesIssue ? estimateAfterSales(input.afterSales, {
    rubPerCny: rate,
    itemWeightGrams: input.weight,
    itemVolumeLiters,
    orderItemCount: count,
    productAndPacking: sellerSelfPaid,
    shipping: internationalShipping,
    advertising: { rate: 0, fixed: cpcCost },
    importTax: { rate: 0, fixed: importVatFee + importDutyFee },
    importVat: { rate: 0, fixed: importVatFee },
    logisticsService: { rate: 0, fixed: oglServiceFee },
  }, priceRMB, netProfit) : undefined;
  return {
    costs: { ...costsBeforeTax, total },
    settlement: {
      grossRevenue: priceRMB,
      platformDeductions,
      platformPayout,
      withdrawalFee,
      netPayout,
      sellerSelfPaid,
      platformReturnLoss: returnSplit.platformReturnLoss,
      domesticReturnLoss: returnSplit.domesticReturnLoss,
    },
    netProfit,
    afterSales,
    afterSalesIssue,
    roi: total > 0 ? netProfit / total * 100 : 0,
    profitMargin: taxes.afterTaxProfitMargin,
    taxes,
    importVat,
    commissionRate,
    activeCommission,
    priceRMB,
    priceRUB,
  };
}

/** 卢布前台售价保持不变，按新回款汇率重算所有卢布计费项及税费。 */
export function calculateSettlementScenario(input: CalculationInput, commission: CategoryCommission | undefined, channel: ShippingChannel | null, exchangeRate: number) {
  const priceRUB = cnyToRub(input.targetPriceRMB, input.exchangeRate);
  const quote = calculatePriceQuote({ ...input, quoteExchangeRate: input.quoteExchangeRate ?? input.exchangeRate,
    exchangeRate, targetPriceRMB: rubToCny(priceRUB, exchangeRate) }, commission, channel);
  return { exchangeRate, priceRMB: quote.priceRMB, profit: quote.afterSales?.netProfit ?? quote.netProfit,
    commissionRate: quote.commissionRate, pendingTax: isImportTaxPending(quote.importVat.basis), afterSalesIssue: quote.afterSalesIssue };
}

export function findBreakEvenSettlementRate(input: CalculationInput, commission: CategoryCommission | undefined, channel: ShippingChannel | null): number | null {
  const profitAt = (rate: number) => {
    const scenario = calculateSettlementScenario(input, commission, channel, rate);
    return scenario.pendingTax || scenario.afterSalesIssue ? NaN : scenario.profit;
  };
  if (getAfterSalesIssue(input.afterSales, input.weight, getWhdEstimateVolumeLiters(input.length, input.width, input.height))) return null;
  let lower = normalizeRubPerCny(input.exchangeRate);
  if (!(profitAt(lower) > 0)) return null;
  let upper = lower * 2;
  for (let index = 0; index < 24 && profitAt(upper) > 0; index++) upper *= 2;
  if (!(profitAt(upper) <= 0)) return null;
  for (let index = 0; index < 45; index++) {
    const trial = (lower + upper) / 2;
    const profit = profitAt(trial);
    if (!Number.isFinite(profit)) return null;
    if (profit > 0) lower = trial;
    else upper = trial;
  }
  return upper;
}

function calculateForecastAdBudget(input: CalculationInput, commission: CategoryCommission, channel: ShippingChannel | undefined, currentQuote: ReturnType<typeof calculatePriceQuote>) {
  // 保留按单付费设置，只改变每笔下单分摊的 CPC 金额。
  const profitAt = (cpc: number) => {
    const quote = calculatePriceQuote({
      ...input,
      cpcEnabled: true,
      listingFees: { ...input.listingFees, cpcCostPerOrderRMB: cpc },
    }, commission, channel);
    return quote.afterSales?.netProfit ?? quote.netProfit;
  };
  if (profitAt(0) < 0) return 0;
  let lower = 0;
  let upper = Math.max(1, currentQuote.priceRMB, currentQuote.costs.cpcCost);
  for (let index = 0; index < 40 && profitAt(upper) >= 0; index++) upper *= 2;
  if (profitAt(upper) >= 0) return upper + currentQuote.costs.cpaCost;
  for (let index = 0; index < 40; index++) {
    const mid = (lower + upper) / 2;
    if (profitAt(mid) < 0) upper = mid;
    else lower = mid;
  }
  return lower + currentQuote.costs.cpaCost;
}


/**
 * 主计算函数：综合所有输入，输出完整计算结果 (RMB主导模式)
 */
export function performFullCalculation(
  input: CalculationInput,
  commission: CategoryCommission | undefined,
  shippingChannel: ShippingChannel | undefined
): CalculationResult {
  const warnings: string[] = [];
  const suggestions: string[] = [];

  // 体积重计算（使用渠道的除数和计费类型）
  const { volumetric: volumetricWeight, chargeable: chargeableWeight, isVolumetric } =
    getChargeableWeight(input.length, input.width, input.height, input.weight, shippingChannel);

  if (isVolumetric) {
    warnings.push(`泡货预警：当前将按体积重 (${formatWeightWithKg(chargeableWeight)}) 计费，建议优化包装尺寸。`);
  }
  
  // 物流拦截极限检测
  const dimensionWarnings = detectShippingDimensionLimits(
    input.length,
    input.width,
    input.height,
    shippingChannel
  );
  dimensionWarnings.forEach(dw => warnings.push(dw.warning));

  const quote = calculatePriceQuote(input, commission, shippingChannel);
  const { purchase: purchaseCost, domesticShipping, packaging: packagingFee,
    internationalShipping, oglServiceFee, cpcCost, cpaCost, returnCost } = quote.costs;
  const { activeCommission, priceRMB, priceRUB, commissionRate, importVat, netProfit } = quote;
  const fulfillmentMode = input.fulfillmentMode || "RFBS";
  const cpaRateForM = input.cpaEnabled ? normalizePercent(input.cpaRate) * getInputCpaShare(input) : 0;
  const platformProgramRate = getInputPlatformProgramRate(input);
  const totalAdCost = cpcCost + cpaCost;
  const totalFixedCost = purchaseCost + domesticShipping + packagingFee + quote.costs.fbpWarehouse + internationalShipping
    + oglServiceFee + quote.costs.importVat + quote.costs.importDuty + cpcCost + returnCost;

  const taxPendingMessage = importTaxPendingMessage(importVat.basis);
  if (taxPendingMessage) warnings.push(`进口税费待估：${taxPendingMessage}`);
  if (!getPlanningCommission(input, commission)) warnings.push("佣金类目待确认，当前使用临时测算费率。");
  if (!input.listingFees?.backendPriceRMB && priceRMB > 0) warnings.push("后台最高价未确认，佣金与适用物流按目标售价估算货值。");
  if (input.fulfillmentMode === "FBP" && input.listingFees?.manualCommissionPercent === undefined && !activeCommission.modeTiers?.FBP?.length) warnings.push("缺少专用 FBP 佣金，当前为类目参考报价。");
  if (input.fulfillmentMode === "FBP" && (input.listingFees?.fbpStorageRMB === undefined && input.listingFees?.fbpStorageDays === undefined
    || input.listingFees?.fbpInboundRMB === undefined || input.listingFees?.fbpHandlingRMB === undefined)) warnings.push("有 FBP 仓库费用待确认，请按所选仓库填写。");
  if (shippingChannel && !usesBackendShippingValue(shippingChannel) && shippingChannel.electronicFee === undefined) {
    warnings.push("当前物流渠道电子服务费待确认，可设置已含、适用费率或手填费用。");
  }
  const afterSalesIssue = quote.afterSalesIssue;
  if (afterSalesIssue) warnings.push(afterSalesIssue);
  if (calculateMarginalContribution(commissionRate, input.withdrawalFee, cpaRateForM, input.paymentFee, platformProgramRate) <= 0) {
    warnings.push("严重警告：平台抽成、广告率与手续费已耗尽售价收入。");
  }


  const isOgl = shippingChannel && getLogisticsMode(shippingChannel) === "OGL";
  const vatAffectsPricing = input.taxEnabled || needsImportVatPricing(input);
  const priceFor = (margin: number) => reversePriceByBands(margin, input, activeCommission, shippingChannel, true).priceRMB;
  const pricingStrategies = {
    breakEven: priceFor(0),
    lowProfit: priceFor(10),
    mediumProfit: priceFor(20),
    highProfit: priceFor(30),
  };
  if (isOgl) {
    suggestions.push("OGL 运费与适用的电子服务费分开核算。取消、退货成本使用当前售后测算设置。");
  }

  // 黑洞预警
  const blackHoleWarning = detectCommissionBlackHole(
    priceRMB,
    input.exchangeRate,
    activeCommission,
    input.withdrawalFee,
    cpaRateForM,
    totalFixedCost,
    cpcCost,
    input.paymentFee,
    platformProgramRate,
    fulfillmentMode
  );
  // 旧的跳档提示假设运输费不随价格变化；OGL跨组建议统一由定价矩阵给出。
  if (blackHoleWarning && !isOgl && !vatAffectsPricing && !input.afterSales && !input.listingFees?.backendPriceRMB) {
    suggestions.push(blackHoleWarning);
  }

  // ===== 新增：广告风控计算 =====
  // 达到保本时所得税为零，其他增值税仍需计入；广告费减扣平台回款并按 (1 - 提现费率) 折抵提现费。
  const wRate = normalizePercent(input.withdrawalFee) / 100;
  const platformPayoutBeforeAds = quote.settlement.platformPayout + totalAdCost;
  const nonPlatformRequired = quote.settlement.sellerSelfPaid + quote.settlement.domesticReturnLoss + quote.taxes.vatPayable;
  const signedAdBudget = wRate < 1
    ? Math.max(0, platformPayoutBeforeAds - nonPlatformRequired / (1 - wRate))
    : 0;
  const canEvaluateAds = !afterSalesIssue && !taxPendingMessage && priceRMB > 0;
  const availableAdBudget = canEvaluateAds && quote.afterSales
    ? calculateForecastAdBudget(input, activeCommission, shippingChannel, quote)
    : signedAdBudget;
  const breakEvenACOS = priceRMB > 0 ? availableAdBudget / priceRMB * 100 : 0;
  
  // 计算当前 ACOS
  const currentACOS = priceRMB > 0 ? (totalAdCost / priceRMB) * 100 : 0;
  
  // 检测是否超预算：统一按当前 ACOS 是否超过保本 ACOS 判断，避免 CPA 率在 M 中扣除后再次被 totalAdCost 双扣。
  const isOverBudget = canEvaluateAds && currentACOS > breakEvenACOS + 0.0001 && totalAdCost > 0;

  // ROAS 警告与 ACOS 保本线共用同一口径，避免出现 ACOS 未超保本但 ROAS 单独报亏损。
  const roas = calculateROAS(priceRMB, totalAdCost);
  const breakEvenAdCost = priceRMB * (breakEvenACOS / 100);
  const breakEvenROAS = breakEvenAdCost > 0 ? calculateBreakEvenROAS(priceRMB, breakEvenAdCost) : Infinity;
  if (isOverBudget) {
    const breakEvenRoasText = Number.isFinite(breakEvenROAS) ? breakEvenROAS.toFixed(2) : "无保本空间";
    warnings.push(`当前 ACOS (${currentACOS.toFixed(1)}%) 已超过保本 ACOS (${breakEvenACOS.toFixed(1)}%)，ROAS (${roas.toFixed(2)}) 低于保本线 (${breakEvenRoasText})。`);
  }
  
  // CVR 灵敏度分析（仅当 CPC 启用时）
  const cvr = normalizePercent(input.cpcConversionRate);
  let cvrSensitivity: NonNullable<CalculationResult["adRiskControl"]>["cvrSensitivity"];
  if (canEvaluateAds && input.cpcEnabled && (input.cpcBillingMode || "bidCvr") === "bidCvr"
    && input.listingFees?.cpcCostPerOrderRMB === undefined && cvr > 0 && cvr < 100 && cpcCost > 0) {
    const improved = calculatePriceQuote({ ...input, cpcConversionRate: Math.min(100, cvr + 1) }, activeCommission, shippingChannel);
    const currentProfit = quote.afterSales?.netProfit ?? quote.netProfit;
    const improvedProfit = improved.afterSales?.netProfit ?? improved.netProfit;
    cvrSensitivity = {
      costReduction: cpcCost - improved.costs.cpcCost,
      profitIncreasePercent: currentProfit > 0 ? (improvedProfit - currentProfit) / currentProfit * 100 : 0,
      currentCost: cpcCost,
      newCost: improved.costs.cpcCost,
    };
  }
  
  // ===== 新增：智能提醒计算 =====
  // 佣金跳档感应
  const commissionTierBoundary = isOgl || vatAffectsPricing || input.afterSales || input.listingFees?.backendPriceRMB ? { isNearBoundary: false } : detectCommissionTierBoundary(
    priceRUB,
    input.exchangeRate,
    activeCommission,
    input.withdrawalFee,
    cpaRateForM,
    totalFixedCost,
    input.paymentFee,
    platformProgramRate,
    fulfillmentMode
  );
  
  // 物流阶梯优化
  const shippingWeightBoundary = detectShippingWeightBoundary(
    chargeableWeight,
    shippingChannel
  );
  
  // 添加智能提醒到建议列表
  if (commissionTierBoundary.isNearBoundary && commissionTierBoundary.suggestion) {
    suggestions.push(commissionTierBoundary.suggestion);
  }
  if (shippingWeightBoundary.isNearBoundary && shippingWeightBoundary.suggestion) {
    suggestions.push(shippingWeightBoundary.suggestion);
  }

  // 亏损警告
  if (netProfit < 0) {
    warnings.push(`当前定价亏损 ¥${Math.abs(netProfit).toFixed(2)}，请提高售价或降低成本！`);
  }

  return {
    netProfit: quote.netProfit,
    roi: quote.roi,
    profitMargin: quote.profitMargin,
    commissionRate,
    costs: quote.costs,
    settlement: quote.settlement,
    taxes: quote.taxes,
    importCustoms: importVat,
    afterSales: quote.afterSales,
    afterSalesIssue,
    pricingStrategies,
    recommendedShipping: shippingChannel ?? null,
    shippingAlternatives: [],
    warnings,
    suggestions,
    volumetricWeight,
    chargeableWeight,
    isVolumetric,
    // 广告风控
    adRiskControl: canEvaluateAds ? {
      breakEvenACOS,
      currentACOS,
      isOverBudget,
      cvrSensitivity,
    } : undefined,
    // 智能提醒
    smartAdvisor: {
      commissionTierBoundary,
      shippingWeightBoundary,
    },
  };
}

/**
 * 智能售价建议：当用户未填写售价且无可用渠道时，
 * 分析哪些渠道仅因货值被拦截，推算最低匹配售价
 * 
 * 分类逻辑：
 * - 仅因货值被拦截 → 可通过调价修复
 * - 有其他原因(尺寸/重量/属性) → 调价无法修复
 */
export interface SuggestedPriceResult {
  suggestedPriceRMB: number;       // 建议最低售价(RMB)
  suggestedPriceRUB: number;       // 建议最低售价(RUB)
  channelName: string;             // 对应渠道名
  fixableChannels: Array<{         // 可修复渠道列表
    channelName: string;
    minValueRUB: number;
    minPriceRMB: number;
    suggestedPriceRMB: number;
    profitPriceRMB?: number;
    logisticsPriceRMB: number;
    reason: "profit-target" | "logistics-threshold";
  }>;
  unfixableChannelCount: number;   // 不可修复渠道数量
  cannotFixByPrice: boolean;       // 是否所有渠道都不可通过调价修复
  reason: "profit-target" | "logistics-threshold" | "none";
  targetMargin: number | null;
  profitPriceRMB?: number;
  logisticsPriceRMB: number;
}

export function calculateSuggestedPrice(
  unavailableChannels: UnavailableShippingChannel[],
  exchangeRate: number, // RUB/CNY
  valueLimitCurrency: "RMB" | "RUB" = "RMB",
  input?: CalculationInput,
  commission?: CategoryCommission | null,
  targetMargin = 20
): SuggestedPriceResult {
  const fixableChannels: SuggestedPriceResult["fixableChannels"] = [];
  let unfixableCount = 0;
  const safeTargetMargin = normalizeTargetMarginPercent(targetMargin);

  for (const ch of unavailableChannels) {
    if (!ch.interceptionReasons || ch.interceptionReasons.length === 0) continue;
    
    const hasPriceReason = ch.interceptionReasons.some(r => r.dimension === "货值");
    const hasOtherReason = ch.interceptionReasons.some(r => r.dimension !== "货值");
    
    if (hasPriceReason && !hasOtherReason) {
      const { min: logisticsPriceRMB, max: maxPriceRMB } = getSettlementValueBounds(ch, {
        exchangeRate: normalizeRubPerCny(exchangeRate),
        quoteExchangeRate: input?.quoteExchangeRate,
        valueLimitCurrency,
        listingFees: input?.listingFees,
      });
      if (logisticsPriceRMB > maxPriceRMB) {
        unfixableCount++;
        continue;
      }
      const displayFactor = normalizeRubPerCny(exchangeRate) / normalizeRubPerCny(input?.quoteExchangeRate ?? exchangeRate);

      let profitPriceRMB: number | undefined;
      let reason: "profit-target" | "logistics-threshold" = "logistics-threshold";

      if (input && commission) {
        const trial = { ...input, targetPriceRMB: Math.max(input.targetPriceRMB || 0, logisticsPriceRMB, 100), valueLimitCurrency };
        const reverseResult = reversePriceByBands(safeTargetMargin, trial, commission, ch, true, 1);

        if (reverseResult.error || reverseResult.priceRMB <= 0) {
          unfixableCount++;
          continue;
        }

        profitPriceRMB = reverseResult.priceRMB;
        reason = "profit-target";
      }

      const suggestedPriceRMB = Math.ceil(Math.max(logisticsPriceRMB, profitPriceRMB || 0) * displayFactor - 1e-9) / displayFactor;

      if (compareVatThreshold(suggestedPriceRMB, maxPriceRMB) > 0) {
        unfixableCount++;
        continue;
      }

      if (suggestedPriceRMB > 0) {
        fixableChannels.push({
          channelName: ch.name,
          minValueRUB: cnyToRub(suggestedPriceRMB, exchangeRate),
          minPriceRMB: suggestedPriceRMB,
          suggestedPriceRMB,
          profitPriceRMB,
          logisticsPriceRMB,
          reason,
        });
      }
    } else if (hasOtherReason) {
      // 有非货值拦截 → 不可修复
      unfixableCount++;
    }
  }

  // 按售价升序排列
  fixableChannels.sort((a, b) => a.minPriceRMB - b.minPriceRMB);

  const best = fixableChannels[0];
  return {
    suggestedPriceRMB: best?.suggestedPriceRMB || 0,
    suggestedPriceRUB: best ? cnyToRub(best.suggestedPriceRMB, exchangeRate) : 0,
    channelName: best?.channelName || "",
    fixableChannels,
    unfixableChannelCount: unfixableCount,
    cannotFixByPrice: fixableChannels.length === 0 && unfixableCount > 0,
    reason: best?.reason || "none",
    targetMargin: best?.reason === "profit-target" ? safeTargetMargin : null,
    profitPriceRMB: best?.profitPriceRMB,
    logisticsPriceRMB: best?.logisticsPriceRMB || 0,
  };
}
