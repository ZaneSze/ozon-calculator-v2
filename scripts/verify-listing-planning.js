const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { calculateMultiItemProfit, calculatePriceQuote, calculateSettlementScenario, reversePriceFromMargin } = loadTsModule("lib/calculator.ts");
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

console.log("独立定价验证通过：后台价与汇率、售后反推、多件装整票限制、仓库与广告费用、批量最高价。");
