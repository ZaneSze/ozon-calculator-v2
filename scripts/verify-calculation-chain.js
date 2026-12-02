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
const { calculateWhdResale } = loadTsModule("lib/whd-resale.ts");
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

// 平台真实结算回款、退损资金流拆分、提现基数与含提现费率反推校验。
const tpChannel = { ...channel, id: "tp-1", thirdParty: "CEL", fixFee: 4, varFeePerGram: 0.08 }; // 100g => ¥12
const payoutInput = {
  ...base,
  targetPriceRMB: 200,
  purchaseCost: 50,
  domesticShipping: 5,
  packagingFee: 2,
  returnRate: 10,
  returnHandling: "destroy",
  cpaEnabled: true,
  cpaRate: 5,
  paymentFee: 1,
  starPlanEnabled: true,
  starPlanRate: 1.5,
  withdrawalFee: 2,
  importVat: { enabled: true, regime: "2027", valueBand: "upTo200" },
};
const tpResult = performFullCalculation(payoutInput, commission([10, 12]), tpChannel);
// 200 * 12 = 2400 RUB -> 12% 佣金 = 24
// 物流 = 12，退单运费摊销 = 1.2，国内退损 = (50+5)*0.1 = 5.5
// 进口VAT = 200 * 22 / 122, 广告CPA = 10, 支付 = 2, 星星 = 3
const expectedVat200 = 200 * 22 / 122;
const expectedPlatformDed = 24 + 12 + 1.2 + expectedVat200 + 10 + 2 + 3;
const expectedPayout = 200 - expectedPlatformDed;
const expectedWithdrawal = expectedPayout * 0.02;
near(tpResult.settlement.platformDeductions, expectedPlatformDed, "第三方渠道物流与退单运费应计入平台结算扣费");
near(tpResult.settlement.platformPayout, expectedPayout, "平台结算回款应等于收入减全部平台扣费");
near(tpResult.settlement.platformReturnLoss, 1.2, "弃货销毁模式下退单国际运费摊销应归入平台扣费");
near(tpResult.settlement.domesticReturnLoss, 5.5, "弃货销毁模式下退单采购与头程应归入国内货损");
near(tpResult.settlement.withdrawalFee, expectedWithdrawal, "提现手续费应按平台结算回款×提现费率计算");
near(tpResult.costs.withdrawalFee, expectedWithdrawal, "costs.withdrawalFee 应与 settlement.withdrawalFee 一致");
near(tpResult.settlement.netPayout, expectedPayout - expectedWithdrawal, "提现到手应等于回款减提现费");
near(tpResult.netProfit, tpResult.settlement.netPayout - tpResult.settlement.sellerSelfPaid - tpResult.settlement.domesticReturnLoss, "净利应等于提现到手减去国内自付与国内货损");

// 退回重售 vs 仅计货损退损拆分
const resellQuote = calculatePriceQuote({ ...payoutInput, returnHandling: "resell" }, commission([10, 12]), tpChannel);
near(resellQuote.settlement.platformReturnLoss, 1.2, "退回重售模式保留退单国际运费摊销");
near(resellQuote.settlement.domesticReturnLoss, 0, "退回重售模式不计国内货损");
const productOnlyQuote = calculatePriceQuote({ ...payoutInput, returnHandling: "productOnly" }, commission([10, 12]), tpChannel);
near(productOnlyQuote.settlement.platformReturnLoss, 0, "仅计货损模式不计平台运费摊销");
near(productOnlyQuote.settlement.domesticReturnLoss, 5, "仅计货损模式仅计采购货损");

// OGL 渠道电子服务费应扣减平台回款与提现费基数
const oglChannel = { ...tpChannel, id: "ogl-1", thirdParty: "OGL", name: "OGL-1", logisticsMode: "OGL", serviceLevel: "Express" };
const oglQuote = calculatePriceQuote(payoutInput, commission([10, 12]), oglChannel);
// 200 * 12 = 2400 RUB, 2% = 48 RUB = 4 RMB
near(oglQuote.costs.oglServiceFee, 4, "OGL 电子服务费计算");
near(oglQuote.settlement.platformDeductions, expectedPlatformDed + 4, "OGL 电子服务费应计入平台结算扣费");
near(oglQuote.settlement.withdrawalFee, (expectedPayout - 4) * 0.02, "OGL 电子服务费应先扣除再算提现费");

// 平台结算回款 <= 0 时提现费为 0
const negPayoutQuote = calculatePriceQuote({ ...payoutInput, targetPriceRMB: 20 }, commission([10, 12]), tpChannel);
assert.ok(negPayoutQuote.settlement.platformPayout < 0, "平台扣费超售价时平台回款为负");
near(negPayoutQuote.settlement.withdrawalFee, 0, "平台回款为负时提现手续费必须为 0");

// 含提现费率、退货率、物流与进口VAT 的 20% 利润率反推与正算闭环验证
const reversedWithPayout = reversePriceFromMargin(20, payoutInput, commission([10, 12]), tpChannel);
assert.equal(reversedWithPayout.error, undefined);
const forwardAtReversed = calculatePriceQuote({ ...payoutInput, targetPriceRMB: reversedWithPayout.priceRMB }, commission([10, 12]), tpChannel);
assert.ok(forwardAtReversed.profitMargin >= 20 - 1e-6, `含回款基数反推应满足目标利润率，实际 ${forwardAtReversed.profitMargin}`);
const forwardOneCentLower = calculatePriceQuote({ ...payoutInput, targetPriceRMB: reversedWithPayout.priceRMB - 0.01 }, commission([10, 12]), tpChannel);
assert.ok(forwardOneCentLower.profitMargin < 20, "降一分钱后利润率应低于目标值");

// 广告保本 ACOS（含提现费率折抵）测试
const adBudgetCalc = performFullCalculation({ ...payoutInput, cpaEnabled: false, cpcEnabled: false }, commission([10, 12]), tpChannel);
const adSpendAtBreakEven = 200 * adBudgetCalc.adRiskControl.breakEvenACOS / 100;
const quoteAtBreakEvenAd = calculatePriceQuote({
  ...payoutInput,
  cpaEnabled: false,
  cpcEnabled: true,
  cpcBillingMode: "salesPercent",
  cpcSalesPercent: adBudgetCalc.adRiskControl.breakEvenACOS,
}, commission([10, 12]), tpChannel);
near(quoteAtBreakEvenAd.netProfit, 0, `按保本 ACOS 投放广告后税前净利应归零（广告费=${adSpendAtBreakEven.toFixed(4)}）`);

// 总体模式按下单量加权，签收订单本身不重复计旧退损。
const overallSale = calculatePriceQuote({
  ...base, purchaseCost: 80, returnRate: 18,
  afterSales: { mode: "overall", overall: { rate: 5, handling: "manual", manualLossRMB: 35 } },
}, noCommission);
near(overallSale.netProfit, 20, "已签收净利与原退损设定分离");
near(overallSale.afterSales.expectedRevenue, 95, "平均每笔下单的预计成交回款");
near(overallSale.afterSales.netProfit, 17.25, "95 单赚 20，5 单亏 35");

const mixedSale = calculatePriceQuote({
  ...base,
  afterSales: {
    mode: "detailed", overall: { rate: 50, handling: "manual", manualLossRMB: 100 },
    refused: { rate: 3, handling: "manual", manualLossRMB: 20 },
    returned: { rate: 2, handling: "local-resale", recoveryRMB: 20, localCostRMB: 5 },
  },
}, noCommission);
near(mixedSale.afterSales.expectedLoss, .03 * 20 + .02 * 25, "精细模式各按损失加权，忽略总体模式输入");
near(mixedSale.afterSales.netProfit, 60 * .95 - 1.1, "精细售后预计净利");

const importScenario = {
  ...base, targetPriceRMB: 300,
  importVat: { enabled: true, valueBand: "auto", rubPerEur: 12, dutyPayer: "seller" },
  afterSales: { mode: "overall", overall: { rate: 10, handling: "destroy", retainShipping: false, retainServiceFee: false } },
};
const sellerTaxSale = calculatePriceQuote(importScenario, noCommission);
near(sellerTaxSale.afterSales.expectedLoss, (40 + 69.3 + 15) * .1, "正常清关的 VAT 和卖家关税计入售后损失");
const buyerTaxSale = calculatePriceQuote({ ...importScenario, importVat: { ...importScenario.importVat, dutyPayer: "buyer" } }, noCommission);
near(buyerTaxSale.afterSales.expectedLoss, (40 + 69.3) * .1, "买家承担关税不计入卖家售后，VAT 税基不变");

const afterSalesPricing = { ...payoutInput, purchaseCost: 175, afterSales: {
  mode: "detailed",
  refused: { rate: 8, handling: "destroy", localCostRMB: 3 },
  returned: { rate: 4, handling: "local-resale", recoveryRMB: 20, retainShipping: false },
} };
const afterSalesSchedule = commission([10, 12]);
const afterSalesReverse = reversePriceFromMargin(20, afterSalesPricing, afterSalesSchedule, oglChannel);
assert.equal(afterSalesReverse.error, undefined);
const atAfterSalesPrice = calculatePriceQuote({ ...afterSalesPricing, targetPriceRMB: afterSalesReverse.priceRMB }, afterSalesSchedule, oglChannel);
assert.ok(atAfterSalesPrice.afterSales.profitMargin >= 20);
assert.ok(calculatePriceQuote({ ...afterSalesPricing, targetPriceRMB: afterSalesReverse.priceRMB - .01 }, afterSalesSchedule, oglChannel).afterSales.profitMargin < 20);
const invalidAfterSales = { ...base, afterSales: { mode: "detailed",
  refused: { rate: 70, handling: "destroy" }, returned: { rate: 30, handling: "destroy" } } };
assert.match(reversePriceFromMargin(20, invalidAfterSales, noCommission).error, /小于 100%/);

const whd = {
  salePriceRUB: 1220, commissionRUB: 150, reverseLogisticsRUB: 70, resaleLogisticsRUB: 80,
  pickup: "ozon", storageRUB: 15, nonstandard: true, sellerPriceRUB: 10000,
};
const whdQuote = calculateWhdResale(whd, 12);
near(whdQuote.vatRUB, 220, "从含税 WHD 二次成交价中拆出 22% VAT");
near(whdQuote.nonstandardRUB, 280, "非标准处理费适用 280 卢布上限");
near(whdQuote.netRecoveryRUB, 380, "WHD 净回收扣减全部七项费用");
near(whdQuote.netRecoveryRMB, 380 / 12, "WHD 按当前回款汇率折算");
near(calculateWhdResale({ ...whd, sellerPriceRUB: 5000, pickup: "partner", partnerPickupRUB: 20 }, 12).netRecoveryRUB,
  515, "未达上限取后台商品价 3%，合作伙伴按实际扣款");
near(calculateWhdResale({ ...whd, nonstandard: false, salePriceRUB: 122 }, 12).netRecoveryRUB,
  -240, "再售扣款大于收入时保留净支出");

const whdInput = { ...importScenario, afterSales: { mode: "detailed", refused: {
  rate: 10, handling: "local-resale", whdMode: "itemized", whd, retainShipping: false,
} } };
const whdChannel = { ...channel, fixFee: 18 };
const whdWithImport = calculatePriceQuote(whdInput, commission([10]), whdChannel);
near(whdWithImport.afterSales.expectedLoss, (40 + 18 + 69.3 + 15 - 380 / 12) * .1,
  "WHD 一次计首单正向运费和进口税，不计退单原佣金，净回收仅冲减一次");
const whdAt15 = calculatePriceQuote({ ...whdInput, exchangeRate: 15, targetPriceRMB: 240 }, commission([10]), whdChannel);
near(whdAt15.afterSales.whdResales[0].netRecoveryRUB, 380, "风险汇率变化不改变卢布扣款");
near(whdAt15.afterSales.whdResales[0].netRecoveryRMB, 380 / 15, "风险汇率变化只改变人民币回款");
near(calculateSettlementScenario(whdInput, commission([10]), whdChannel, 15).profit, whdAt15.afterSales.netProfit,
  "汇率压力测试使用计入 WHD 的利率口径");

const whdReverse = reversePriceFromMargin(20, whdInput, commission([10]), whdChannel);
assert.equal(whdReverse.error, undefined);
assert.ok(calculatePriceQuote({ ...whdInput, targetPriceRMB: whdReverse.priceRMB }, commission([10]), whdChannel).afterSales.profitMargin >= 20);
assert.ok(calculatePriceQuote({ ...whdInput, targetPriceRMB: whdReverse.priceRMB - .01 }, commission([10]), whdChannel).afterSales.profitMargin < 20);
const incompleteWhd = { ...whdInput, afterSales: { mode: "overall", overall: {
  rate: 10, handling: "local-resale", whd: { ...whd, reverseLogisticsRUB: undefined },
} } };
assert.match(reversePriceFromMargin(20, incompleteWhd, noCommission, whdChannel).error, /逆向入仓费/);
assert.equal(calculatePriceQuote(incompleteWhd, noCommission, whdChannel).afterSales, undefined);

console.log("全链路计算回归通过：成本恒等式、税后反推、跳档、缓冲、卢布广告、压力测试、总体／精细售后及 WHD 二次销售。");
