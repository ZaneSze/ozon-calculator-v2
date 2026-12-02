const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { calculateExchangeRateStressTest, calculateMultiItemProfit, calculatePriceQuote, calculateSettlementScenario, findBreakEvenSettlementRate,
  performFullCalculation, reversePriceFromMargin } = loadTsModule("lib/calculator.ts");
const { calculatePricingRecommendations } = loadTsModule("lib/pricing-recommendations.ts");
const { parseBatchInput } = loadTsModule("lib/batch-parsing.ts");

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `预计 ${expected}，实际 ${actual}`);
const commission = { primaryCategory: "测试", secondaryCategory: "商品", tiers: [
  { min: 0, max: 800, rate: 5 }, { min: 800.01, max: Infinity, rate: 10 },
] };
const channel = { id: "ogl", name: "OGL", logisticsMode: "OGL", minValueRUB: 850, maxValueRUB: 1200,
  minWeight: 1, maxWeight: 800, fixFee: 10, varFeePerGram: 0, billingType: "实际重量",
  batteryAllowed: true, liquidAllowed: true };
const base = {
  targetPriceRMB: 75, exchangeRate: 10, quoteExchangeRate: 10, exchangeRateBuffer: 0,
  purchaseCost: 20, domesticShipping: 2, packagingFee: 2, length: 12, width: 8, height: 4, weight: 500,
  fulfillmentMode: "RFBS", valueLimitCurrency: "RUB", withdrawalFee: 0, paymentFee: 0,
  returnRate: 0, returnHandling: "destroy", listingFees: { backendPriceRMB: 90 },
  afterSales: { mode: "overall", overall: { rate: 10, handling: "estimate" } },
};
const quote = calculatePriceQuote(base, commission, channel);
const missingCost = { ...base, purchaseCost: 0, purchaseCostMissing: true };
assert.match(reversePriceFromMargin(20, missingCost, commission, undefined, [channel]).error, /采购成本/);
assert.match(calculateMultiItemProfit(2, missingCost, channel, commission).error, /采购成本/);
assert.equal(calculatePricingRecommendations(missingCost, commission, [channel], 20).current, null);
assert.equal(reversePriceFromMargin(20, { ...missingCost, purchaseCostMissing: false }, commission, undefined, [channel]).error, undefined);
assert.equal(quote.commissionRate, 10, "档位按后台 ₽900 匹配");
near(quote.costs.commission, 9);
near(quote.costs.oglServiceFee, 1.8);
near(quote.netProfit, 30.2);
near(quote.afterSales.expectedLoss, (24 + 10 + 1.8) * .1);
near(quote.afterSales.netProfit, 30.2 * .9 - 35.8 * .1);
const scenario = calculatePriceQuote({ ...base, targetPriceRMB: 62.5, exchangeRate: 12 }, commission, channel);
near(scenario.costs.oglServiceFee * 12, 18);
near(calculateSettlementScenario(base, commission, channel, 12).profit, scenario.afterSales.netProfit);

const reversed = reversePriceFromMargin(20, base, commission, undefined, [channel]);
const universal = { ...base, afterSales: { mode: "universal", universalRate: 10,
  refused: { handling: "local-resale", rate: 80 } } };
near(calculatePriceQuote(universal, commission, channel).afterSales.netProfit, quote.afterSales.netProfit);
near(reversePriceFromMargin(20, universal, commission, undefined, [channel]).priceRMB, reversed.priceRMB);
const manualAverage = { ...base, afterSales: { mode: "universal", universalRate: 10, universalLossRMB: 0 } };
near(calculatePriceQuote(manualAverage, commission, channel).afterSales.expectedLoss, 0);
const linkedResale = { ...base, afterSales: { mode: "detailed", refused: { rate: 20, handling: "local-resale", whd: {
  resaleRate: 40, salePriceRUB: 999, markdown: { category: "汽车用品", condition: "良好" },
  reverseLogisticsRUB: 30, resaleLogisticsRUB: 50, commissionRUB: 20, pickup: "ozon",
} } } };
const linkedQuote = calculatePriceQuote(linkedResale, commission, channel);
near(linkedQuote.afterSales.whdResales[0].salePriceRUB, 450);
near(linkedQuote.afterSales.whdResales[0].netRecoveryRUB, .4 * (450 / 1.22 - 125) - .6 * 55);
near(calculatePriceQuote({ ...linkedResale, exchangeRate: 12, targetPriceRMB: 62.5 }, commission, channel).afterSales.whdResales[0].salePriceRUB, 450);
const linkedTarget = reversePriceFromMargin(20, linkedResale, commission, undefined, [channel]);
assert.equal(linkedTarget.error, undefined);
assert.ok(calculatePriceQuote({ ...linkedResale, targetPriceRMB: linkedTarget.priceRMB }, commission, channel).afterSales.profitMargin >= 20);
assert.ok(calculatePriceQuote({ ...linkedResale, targetPriceRMB: linkedTarget.priceRMB - .01 }, commission, channel).afterSales.profitMargin < 20);
const autoWhd = { ...base, afterSales: { mode: "overall", overall: { rate: 10, handling: "local-resale",
  whd: { autoLogistics: true, resaleRate: 0 } } } };
const autoWhdQuote = calculatePriceQuote(autoWhd, commission, channel);
near(autoWhdQuote.afterSales.whdResales[0].reverseLogisticsRUB, 63);
near(autoWhdQuote.afterSales.whdResales[0].netRecoveryRUB, -88);
near(calculatePriceQuote({ ...autoWhd, width: 16 }, commission, channel).afterSales.whdResales[0].reverseLogisticsRUB, 67);
const autoRecommendation = calculatePricingRecommendations(autoWhd, commission, [channel], 20).recommended;
assert.ok(autoRecommendation && autoRecommendation.meetsTarget, "WHD 体积预填参与带渠道的反推与推荐");
assert.ok(calculatePriceQuote({ ...autoWhd, targetPriceRMB: autoRecommendation.priceRMB - .01 }, commission, channel).afterSales.profitMargin < 20);
assert.ok(calculateSettlementScenario(autoWhd, commission, channel, 12).afterSalesIssue === null);
assert.equal(reversed.error, undefined);
assert.ok(reversed.priceRMB < 85, "可发由后台价决定，低于货值下限的买家价仍可用于反推");
assert.ok(calculatePriceQuote({ ...base, targetPriceRMB: reversed.priceRMB }, commission, channel).afterSales.profitMargin >= 20);
assert.ok(calculatePriceQuote({ ...base, targetPriceRMB: reversed.priceRMB - .01 }, commission, channel).afterSales.profitMargin < 20);
assert.equal(calculatePricingRecommendations(base, commission, [channel], 20).recommended.priceRMB, reversed.priceRMB);
const blocked = { ...base, listingFees: { backendPriceRMB: 130 } };
assert.equal(calculatePricingRecommendations(blocked, commission, [channel], 20).recommended, null, "修改买家价不能绕开固定后台货值上限");
assert.ok(calculateMultiItemProfit(2, base, channel, commission).error, "整票超出货值或重量时不给利润");
const eligibleBox = { ...base, multiItemParcel: { length: 16, width: 10, height: 9, weight: 780 } };
const bundle = calculateMultiItemProfit(2, eligibleBox, { ...channel, maxValueRUB: 2000 }, commission);
assert.equal(bundle.estimated, false);
assert.equal(bundle.error, undefined);
near(bundle.totalProfit, 2 * (75 - 24 - 9 - (10 + 3.6) / 2) * .9 - (48 + 10 + 3.6) * .1);
assert.equal(calculateMultiItemProfit(2, base, { ...channel, maxWeight: 1100, maxValueRUB: 2000, maxLength: 10 }, commission).error !== undefined, true);
const dimensionalChannel = { ...channel, maxWeight: 5000, maxValueRUB: 2000, maxLength: 60, volumetricDivisor: 6000 };
assert.ok(calculateMultiItemProfit(2, { ...base, multiItemParcel: { length: 120 } }, dimensionalChannel, commission).error,
  "部分实测的整箱尺寸不能被较小的估算值覆盖");
assert.match(calculateMultiItemProfit(2, { ...base, length: 0, width: 0, height: 0 }, dimensionalChannel, commission).error,
  /包装尺寸/, "缺少尺寸不能返回计抛渠道的低估价");

const fbp = calculatePriceQuote({ ...base, fulfillmentMode: "FBP", length: 100, width: 100, height: 100,
  listingFees: { fbpStorageDays: 100, fbpInboundRMB: 2, fbpHandlingRMB: 3, manualCommissionPercent: 0,
    cpcCostPerOrderRMB: 2, cpaAttributedSharePercent: 50 },
  cpcEnabled: true, cpaEnabled: true, cpaRate: 8, taxEnabled: true, businessTaxRMB: 3 }, commission);
near(fbp.costs.fbpWarehouse, 45);
near(fbp.costs.commission, 0);
near(fbp.costs.cpaCost, 3);
near(fbp.costs.cpcCost, 2);
near(fbp.taxes.vatPayable, 3);
assert.equal(parseBatchInput("SKU,一级类目,二级类目,重量(g),目标售价(RMB),后台最高价格(RMB)\nA,测试,商品,500,75,90").rows[0].listingFees.backendPriceRMB, 90);
assert.match(parseBatchInput("SKU,一级类目,二级类目,重量(g),目标售价(RMB),后台最高价格(RMB)\nA,测试,商品,500,75,-10").rows[0].backendPriceError, /人民币正数/);

// 手填 ¥8 CPC 和 ¥35 退损都按每笔下单，二件装不能各扣两次。
const manualParcel = {
  ...eligibleBox, cpcEnabled: true, listingFees: { ...base.listingFees, cpcCostPerOrderRMB: 8 },
  afterSales: { mode: "overall", overall: { rate: 10, handling: "manual", manualLossRMB: 35 } },
};
const bundleChannel = { ...channel, maxValueRUB: 2000 };
near(calculateMultiItemProfit(2, manualParcel, bundleChannel, commission).totalProfit,
  (150 - 48 - 18 - 13.6 - 8) * .9 - 35 * .1);
const clickParcel = { ...manualParcel, afterSales: undefined, cpcBillingMode: "bidCvr", cpcBid: 2, cpcConversionRate: 5,
  listingFees: base.listingFees };
near(calculateMultiItemProfit(2, clickParcel, bundleChannel, commission).totalProfit, 150 - 48 - 18 - 13.6 - 4);

const withWhd = { ...base, purchaseCost: 1, domesticShipping: 0, packagingFee: 0, listingFees: undefined,
  afterSales: { mode: "overall", overall: { rate: 10, handling: "local-resale", whdMode: "net", recoveryRMB: 0 } } };
assert.match(calculatePriceQuote({ ...withWhd, targetPriceRMB: 50 }, commission).afterSalesIssue, /高于 ₽500/);
assert.equal(calculatePriceQuote({ ...withWhd, targetPriceRMB: 50.01 }, commission).afterSalesIssue, null);
near(reversePriceFromMargin(20, withWhd, commission, undefined).priceRMB, 50.01);
assert.match(reversePriceFromMargin(20, { ...withWhd, listingFees: { backendPriceRMB: 50 } }, commission, undefined).error, /高于 ₽500/);

const unknownDuty = { ...base, listingFees: undefined, afterSales: undefined, targetPriceRMB: 75, purchaseCost: 3,
  domesticShipping: 0, packagingFee: 0, importVat: { enabled: true, dutyMode: "manual", rubPerEur: 1 } };
const openChannel = { ...channel, logisticsMode: "thirdParty", minValueRUB: undefined, fixFee: 0 };
const knownLowTier = calculatePricingRecommendations(unknownDuty, commission, [openChannel], 20);
assert.equal(knownLowTier.current, null, "手动关税缺失的高价不展示无税结果");
assert.equal(knownLowTier.pendingTax, true);
assert.ok(knownLowTier.recommended?.priceRMB < 20, "低货值已知税档仍可推荐");
assert.equal(calculateSettlementScenario(unknownDuty, commission, openChannel, 11).pendingTax, true);
assert.equal(findBreakEvenSettlementRate(unknownDuty, commission, openChannel), null);
assert.equal(performFullCalculation(unknownDuty, commission, openChannel).adRiskControl, undefined);

const forecastAds = performFullCalculation(base, commission, channel).adRiskControl;
const breakEvenAdCost = base.targetPriceRMB * forecastAds.breakEvenACOS / 100;
near(breakEvenAdCost, 23.6);
const atAdCost = (cost) => calculatePriceQuote({ ...base, cpcEnabled: true,
  listingFees: { ...base.listingFees, cpcCostPerOrderRMB: cost } }, commission, channel).afterSales.netProfit;
near(atAdCost(breakEvenAdCost), 0);
assert.ok(atAdCost(breakEvenAdCost + .01) < 0);

const bulky = { ...base, length: 30, width: 30, height: 30 };
const volumeLimited = { ...channel, billingType: "实际重量", volumetricDivisor: 6000 };
assert.ok(reversePriceFromMargin(20, bulky, commission, undefined, [volumeLimited]).error,
  "已配置的体积重限制在实重计费渠道也应与渠道筛选一致");
assert.ok(calculateMultiItemProfit(1, bulky, volumeLimited, commission).error);
const physicallyBlockedPartner = { ...volumeLimited, logisticsMode: "thirdParty" };
assert.ok(reversePriceFromMargin(20, bulky, commission, physicallyBlockedPartner, [physicallyBlockedPartner]).error,
  "六档反推必须对选中的第三方物流复核与其他候选相同的体积重约束");
assert.ok(reversePriceFromMargin(20, base, commission, openChannel, []).error,
  "六档反推不能报出已从筛选范围排除的渠道");
const lowerWhdChannel = { ...openChannel, id: "low", fixFee: 5, maxValueRUB: 750 };
const higherWhdChannel = { ...openChannel, id: "high", fixFee: 35, minValueRUB: 750.01 };
const whdBoundary = calculatePricingRecommendations({ ...withWhd, targetPriceRMB: 65 }, commission,
  [lowerWhdChannel, higherWhdChannel], 20).boundary;
assert.ok(whdBoundary, "WHD 使低价档起点待估时仍须比较该档的可发末端");
near(whdBoundary.before.priceRMB, 75);
near(whdBoundary.after.priceRMB, 75.01);
near(whdBoundary.shippingIncrease, 30);
const batchDuty = parseBatchInput("SKU,一级类目,二级类目,重量(g),目标售价(RMB),手动关税(RMB)\nA,测试,商品,500,75,0\nB,测试,商品,500,75,-1");
assert.equal(batchDuty.rows[0].customsDutyRMB, 0);
assert.match(batchDuty.rows[1].customsDutyError, /非负/);

// VAT 开、关税支出关：手填关税本身不扣，VAT 中 ¥22 仍是人民币固定金额。
const zeroCommission = { ...commission, tiers: [{ min: 0, max: Infinity, rate: 0 }] };
const cnyDutySettings = { enabled: true, dutyEnabled: false, dutyMode: "manual", valueBand: "over200", customsDutyRMB: 100 };
const stressInput = { ...base, targetPriceRMB: 2500, purchaseCost: 1200, domesticShipping: 0, packagingFee: 0,
  listingFees: undefined, afterSales: undefined, importVat: cnyDutySettings };
const expectedRate = (25000 * (1 - .22)) / (1200 + 100 * .22);
near(findBreakEvenSettlementRate(stressInput, zeroCommission, null), expectedRate);
near(calculateExchangeRateStressTest(2500, 10, zeroCommission, 0, 0, 1200, 0, 0, 0,
  "RFBS", undefined, cnyDutySettings, 0).zeroProfitRate, expectedRate);

console.log("独立定价验证通过：后台价与汇率、售后反推、多件装整票限制、仓库与广告费用、批量最高价。");
