const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { calculatePricingRecommendations } = loadTsModule("lib/pricing-recommendations.ts");
const { summarizePricingOptions, explainPricingChoice } = loadTsModule("lib/pricing-option-summary.ts");
const { calculatePriceQuote } = loadTsModule("lib/calculator.ts");

const near = (actual, expected, description) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, `${description}：预期 ${expected}，实际 ${actual}`);
const input = {
  targetPriceRMB: 100.01, purchaseCost: 40, domesticShipping: 0, packagingFee: 0,
  length: 15, width: 10, height: 5, weight: 200, returnRate: 0, returnHandling: "destroy",
  exchangeRate: 12, exchangeRateBuffer: 0, valueLimitCurrency: "RMB", fulfillmentMode: "RFBS",
  paymentFee: 0, withdrawalFee: 0, taxEnabled: false,
};
const commission = { primaryCategory: "测试", secondaryCategory: "测试", tiers: [{ min: 0, max: Infinity, rate: 0 }] };
const base = {
  logisticsMode: "thirdParty", maxWeight: 1000, minWeight: 0,
  maxLength: 20, maxWidth: 20, maxHeight: 20, varFeePerGram: 0, billingType: "实际重量",
};
const small = { ...base, id: "low", name: "低货值档", fixFee: 10, maxValue: 100 };
const large = { ...base, id: "high", name: "高货值档", fixFee: 30, minValue: 100.01 };

const cliff = calculatePricingRecommendations(input, commission, [small, large], 50, large.id);
near(cliff.current.priceRMB, 100.01, "当前价");
near(cliff.boundary.before.priceRMB, 100, "低档最后一分");
near(cliff.boundary.after.priceRMB, 100.01, "高档最初一分");
near(cliff.boundary.shippingIncrease, 20, "提价一分，运费增加二十元");
near(cliff.boundary.netProfitChange, -19.99, "跳档后单件净利倒挂");
near(cliff.recommended.priceRMB, 100, "跨渠道最便宜达标价");
near(cliff.keepLowerTier.priceRMB, 100, "可在旧档满足目标");
near(cliff.higherTierTarget.priceRMB, 140, "若保留高档，重回目标所需最低价");

const higherMargin = calculatePricingRecommendations(input, commission, [small, large], 55, large.id);
assert.equal(higherMargin.keepLowerTier.meetsTarget, false);
assert.equal(higherMargin.higherTierTarget.meetsTarget, true);
near(higherMargin.recommended.priceRMB, 155.56, "目标更高必须采用高档");

const unreachable = calculatePricingRecommendations(input, commission, [small, large], 100);
assert.equal(unreachable.recommended, null);
assert.ok(unreachable.boundary);
assert.equal(unreachable.keepLowerTier.meetsTarget, false);

// 可重叠的费用渠道关闭时，上档补足目标只能从跳变之后寻找，而不能采用重叠范围内更早的价格。
const overlapping = calculatePricingRecommendations(input, commission, [small, { ...large, minValue: 70 }], 10);
near(overlapping.boundary.after.priceRMB, 100.01, "重叠时只在低运费渠道真正失效时提醒");
near(overlapping.higherTierTarget.priceRMB, 100.01, "高档达标方案不得落回临界点之前");
const hiddenJump = { ...large, id: "parallel", name: "平价替代", minValue: 90, fixFee: 10 };
assert.equal(calculatePricingRecommendations(input, commission, [small, large, hiddenJump], 50).boundary, null, "有完全等价可发替代时不制造跳档警告");

// OGL 原始卢布货值区间有缺口时，列出相邻可发价并分别计算电子服务费。
const oglLow = { ...base, id: "ogl-low", name: "OGL 低档", logisticsMode: "OGL", fixFee: 10, maxValueRUB: 1499 };
const oglHigh = { ...base, id: "ogl-high", name: "OGL 高档", logisticsMode: "OGL", fixFee: 30, minValueRUB: 1501 };
const buffered = { ...input, targetPriceRMB: 125, exchangeRateBuffer: 10 };
const ogl = calculatePricingRecommendations(buffered, commission, [oglLow, oglHigh], 30);
assert.equal(ogl.current, null, "缺口内没有可用渠道");
near(ogl.boundary.before.priceRMB, 124.91, "低档最后一个人民币分");
near(ogl.boundary.after.priceRMB, 125.09, "高档第一个人民币分");
near(ogl.boundary.priceIncrease, 0.18, "档间存在无渠道可发的货值缺口");
near(ogl.boundary.before.oglServiceFee, 124.91 * 0.02 / 1.1, "OGL 服务费按回款汇率折算");
const verification = calculatePriceQuote({ ...buffered, quoteExchangeRate: 12, exchangeRate: 13.2, targetPriceRMB: ogl.boundary.before.priceRMB / 1.1 }, commission, oglLow);
near(ogl.boundary.before.netProfit, verification.netProfit, "建议面板与现有利润计算复用同一口径");

const pending = calculatePricingRecommendations({ ...input, importVat: { enabled: true, valueBand: "auto" } }, commission, [small, large], 20);
assert.equal(pending.pendingTax, true);
assert.equal(pending.recommended, null);

const cards = summarizePricingOptions(higherMargin, 120);
assert.equal(cards.length, 3, "同一达标推荐去重，并保留当前售价和低运费方案供比较");
assert.equal(cards.filter((entry) => entry.recommended).length, 1, "只标记一个首选方案");
assert.equal(cards[0].option.priceRMB, 155.56, "达到目标的最低报价优先");
assert.equal(cards[0].highestMargin, true);
assert.equal(cards[0].competitor.position, "above");
near(cards[0].competitor.difference, 35.56, "比录入竞品高的金额");
assert.equal(cards[1].option.meetsTarget, false, "便宜但不达标的方案不可标为推荐");
assert.equal(cards[1].lowestPrice, true);
assert.equal(cards[1].lowestShipping, true);
assert.equal(cards[1].competitor.position, "below");
near(cards[1].competitor.difference, 20, "比录入竞品低的金额");
assert.equal(summarizePricingOptions(cliff, 100.004)[0].competitor.position, "equal", "按可见的人民币分比较竞品售价");
assert.ok(summarizePricingOptions(cliff).every((entry) => entry.competitor === undefined), "没有录入竞品时只比较本页方案");
assert.ok(summarizePricingOptions(unreachable).every((entry) => !entry.recommended), "没有方案达标时不强行推荐");
assert.equal(summarizePricingOptions(pending).length, 0, "税费待估时不显示首选价");

const options = {
  ...higherMargin,
  recommended: { ...cliff.recommended, priceRMB: 100, profitMargin: 20, shippingFee: 10, meetsTarget: true },
  keepLowerTier: { ...cliff.keepLowerTier, priceRMB: 120, profitMargin: 42, shippingFee: 10, meetsTarget: true },
  higherTierTarget: { ...higherMargin.recommended, priceRMB: 170, profitMargin: 55, shippingFee: 30, meetsTarget: true },
  current: { ...higherMargin.current, priceRMB: 85, profitMargin: 10, shippingFee: 9, meetsTarget: false },
  targetMargin: 20,
};
const expected = {
  price: [100, 120, 170, 85],
  margin: [170, 120, 100, 85],
  balanced: [120, 100, 170, 85],
};
for (const [mode, prices] of Object.entries(expected)) {
  const ordered = summarizePricingOptions(options, 150, mode);
  assert.deepEqual(Array.from(ordered, (row) => row.option.priceRMB), prices, `${mode} 必须按偏好排序，同时保留目标门槛`);
  assert.equal(ordered.filter((row) => row.recommended).length, 1);
  assert.equal(ordered[3].current, true);
  assert.match(explainPricingChoice(mode, ordered), mode === "price" ? /售价最低/ : mode === "margin" ? /利润率最高/ : /得分最高/);
}
assert.match(explainPricingChoice("margin", summarizePricingOptions(options, 150, "margin")), /高于录入竞品 ¥20.00/);
assert.equal(explainPricingChoice("price", summarizePricingOptions(unreachable)), undefined);

console.log("智能定价回归通过：物流跳档、税费与汇率回算、三种推荐偏好、目标利润率及竞品价格比较。");
