const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const {
  calculatePriceQuote,
  calculateSettlementScenario,
  calculateSixTierPricing,
  findBreakEvenSettlementRate,
  performFullCalculation,
  reversePriceFromMargin,
} = loadTsModule("lib/calculator.ts");
const { evaluateValueInterceptions } = loadTsModule("lib/data-hub-context.tsx");
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, `${message}：预期 ${expected}，实际 ${actual}`);

const base = {
  targetPriceRMB: 100,
  length: 10, width: 10, height: 10, weight: 100,
  purchaseCost: 40, domesticShipping: 0, packagingFee: 0,
  returnRate: 0, returnHandling: "destroy",
  exchangeRate: 12, exchangeRateBuffer: 0, valueLimitCurrency: "RMB", fulfillmentMode: "RFBS",
  withdrawalFee: 0, paymentFee: 0, taxEnabled: false,
};
const commission = (rates) => ({
  primaryCategory: "测试",
  secondaryCategory: "测试",
  tiers: rates.length === 1
    ? [{ min: 0, max: Infinity, rate: rates[0] }]
    : [{ min: 0, max: 1500, rate: rates[0] }, { min: 1500.01, max: Infinity, rate: rates[1] }],
});
const noCommission = commission([0]);
const channel = { id: "demo", name: "示例", fixFee: 0, varFeePerGram: 0, minWeight: 0, maxWeight: 2000, batteryAllowed: true, liquidAllowed: true, billingType: "实际重量" };

// 卢布 CPC 必须随回款汇率折算，前台 1200 卢布保持不变。
const cpc = { ...base, cpcEnabled: true, cpcBid: 12, cpcConversionRate: 10 };
near(calculateSettlementScenario(cpc, noCommission, null, 12.6).profit, 1080 / 12.6 - 40, "汇率压力测试应重算卢布 CPC");
near(findBreakEvenSettlementRate(cpc, noCommission, null), 27, "汇率保本线应扣除 120 卢布 CPC");

// 叠加税务模拟时，正算与 20% 目标利润率反推须使用税后口径。
const withTax = { ...base, taxEnabled: true, vatRate: 20, corporateTaxRate: 25 };
near(performFullCalculation(withTax, noCommission).netProfit, 36, "税后净利");
near(calculateSettlementScenario(withTax, noCommission, null, 12).profit, 36, "零压力与税后主结果一致");
const reversedTax = reversePriceFromMargin(20, withTax, noCommission);
assert.equal(reversedTax.error, undefined);
assert.ok(calculatePriceQuote({ ...withTax, targetPriceRMB: reversedTax.priceRMB }, noCommission).profitMargin >= 20);
assert.ok(calculatePriceQuote({ ...withTax, targetPriceRMB: reversedTax.priceRMB - 0.01 }, noCommission).profitMargin < 20);

const excessFees = { ...withTax, cpaEnabled: true, cpaRate: 90, paymentFee: 30 };
const loss = performFullCalculation(excessFees, noCommission);
near(loss.netProfit, -72, "费用超过收入时应完整展示亏损");
near(loss.netProfit, excessFees.targetPriceRMB - loss.costs.total, "净利润等于售价减成本");
near(calculateSettlementScenario(excessFees, noCommission, null, 12).profit, loss.netProfit, "负边际贡献场景与主结果一致");

// 降佣金可能使下一档第一分已满足目标，从当前档迭代会错过。
const inverse = reversePriceFromMargin(0, { ...base, targetPriceRMB: 200, purchaseCost: 100 }, commission([50, 10]));
near(inverse.priceRMB, 125.01, "佣金反向跳档保本");
assert.equal(inverse.commissionRate, 10);

// 缓冲 5%，前台人民币分必须先量化，再验证佣金档位与渠道。
const buffered = { ...base, purchaseCost: 109.89, quoteExchangeRate: 13, exchangeRate: 13 * 1.05 };
const bufferedCommission = commission([0, 30]);
const reversedBuffered = reversePriceFromMargin(0, buffered, bufferedCommission);
assert.equal(reversedBuffered.error, undefined);
const listing = Math.round(reversedBuffered.priceRMB * 1.05 * 100) / 100;
assert.ok(calculatePriceQuote({ ...buffered, targetPriceRMB: listing / 1.05 }, bufferedCommission).netProfit >= 0);
assert.ok(calculatePriceQuote({ ...buffered, targetPriceRMB: (listing - 0.01) / 1.05 }, bufferedCommission).netProfit < 0);
const strictChannel = { ...channel, minValue: 110, maxValue: 115 };
assert.ok(reversePriceFromMargin(0, buffered, bufferedCommission, strictChannel, [strictChannel]).error, "不能靠结算折价穿过物流货值限制");
const rubOnly = { ...channel, minValueRUB: 1000, maxValueRUB: 2000 };
const fallback = reversePriceFromMargin(0, base, noCommission, rubOnly, [rubOnly]);
near(fallback.priceRMB, 83.34, "仅有卢布门槛时按完整的备用币种核验");
assert.equal(evaluateValueInterceptions(1500 / 10.7, (1500 / 10.7) * 10.7, { ...channel, maxValueRUB: 1500 }, "RUB").length, 0);

// 1500.004 RUB 四舍五入为 1500.00 后仍属低档，反推须找到这笔有效报价。
const roundedBoundary = { ...base, exchangeRate: 12.000032, purchaseCost: 125 };
near(reversePriceFromMargin(0, roundedBoundary, commission([0, 100])).priceRMB, 125, "卢布分舍入与反推边界一致");

// 在佣金和 VAT 同时跳档时，六档每个可用方案都回算验证。
for (const purchaseCost of [30, 85, 120, 210]) {
  const input = { ...base, purchaseCost, taxEnabled: true, vatRate: 3, corporateTaxRate: 10,
    importVat: { enabled: true, valueBand: "auto", rubPerEur: 12, customsDutyRMB: 10 }, cpcEnabled: true, cpcBillingMode: "salesPercent", cpcSalesPercent: 5 };
  const schedule = commission([5, 15]);
  const quotes = calculateSixTierPricing(input, schedule, undefined).filter((item) => !item.disabled);
  assert.ok(quotes.length > 0, "每组至少有一个可用区间");
  for (const item of quotes) {
    const result = calculatePriceQuote({ ...input, targetPriceRMB: item.priceRMB }, schedule);
    assert.ok(result.profitMargin >= item.profitMargin - 1e-7, `${item.label}没有达到目标`);
  }
}

console.log("全链路计算回归通过：成本恒等式、税后反推、跳档、缓冲、物流货值、卢布广告及压力测试。");
