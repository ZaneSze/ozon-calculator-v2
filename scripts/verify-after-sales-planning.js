const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");

const { DEFAULT_AFTER_SALES, afterSalesLossLine, estimateAfterSales, fillAfterSalesDetailExample,
  getAfterSalesIssue, getWhdPriceIssue, requiresWhdWarehouse, suggestAfterSalesLossRMB } = loadTsModule("lib/after-sales.ts");
const { calculateWhdResale, DEFAULT_WHD_SETTINGS, estimateWhdDisposalRUB, estimateWhdGeneralLogisticsRUB,
  estimateWhdStorageRUB, getWhdEstimateVolumeLiters, getWhdResaleIssue, matchWhdMarkdownCategory } = loadTsModule("lib/whd-resale.ts");

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${label}: ${actual} != ${expected}`);
}

const costs = {
  rubPerCny: 10,
  itemWeightGrams: 500,
  productAndPacking: 45,
  shipping: 18,
  advertising: { rate: 0, fixed: 2 },
  importTax: { rate: 0, fixed: 20 },
  importVat: { rate: 0, fixed: 15 },
  logisticsService: { rate: 0, fixed: 3 },
};

const overall = estimateAfterSales(DEFAULT_AFTER_SALES, costs, 120, 25);
assert.deepEqual(Array.from(overall.overallScenarios, ({ rate }) => rate), [5, 10, 20]);
near(overall.caseLosses[0].lossPerOrder, 88, "资料不足时用已知商品成本估算每笔售后损失");
near(overall.expectedLoss, 8.8, "默认 10% 售后率");
near(overall.netProfit, 13.7, "总体净利润按发生概率加权");
near(overall.expectedRevenue, 108, "利润率分母保留首次正常签收成交额");
assert.deepEqual(Array.from(estimateAfterSales({ ...DEFAULT_AFTER_SALES, overallScenarioRates: { high: 28 } }, costs, 120, 25)
  .overallScenarios, ({ rate }) => rate), [5, 10, 28]);

const example = fillAfterSalesDetailExample({ mode: "detailed", refused: { rate: 0, handling: "destroy" } });
assert.equal(example.cancelled.rate, 2);
assert.equal(example.refused.rate, 0, "显式 0% 和已选处理方式不被示例覆盖");
assert.equal(example.refused.handling, "destroy");
assert.equal(example.returned.rate, 5);
const signedCosts = { purchase: 39, domesticShipping: 4, packaging: 1, fbpWarehouse: 1,
  internationalShipping: 18, oglServiceFee: 3, importVat: 15, importDuty: 5, cpcCost: 2, commission: 50 };
near(suggestAfterSalesLossRMB(signedCosts, false, 10), overall.caseLosses[0].lossPerOrder, "手填建议与自动无回收情景一致");
near(suggestAfterSalesLossRMB(signedCosts, true, 10), 2, "发货前取消建议只含已估 CPC");

const detailed = { mode: "detailed",
  cancelled: { rate: 5, localCostRMB: 4 },
  refused: { rate: 10, handling: "destroy", importVatRefundPercent: 50 },
  returned: { rate: 7, handling: "manual", manualLossRMB: 40, manualCostIncludesCpc: false },
};
assert.equal(getAfterSalesIssue(detailed), null);
const fine = estimateAfterSales(detailed, costs, 120, 25);
near(fine.caseLosses[0].lossPerOrder, 6, "发货前取消只计已发生费用和 CPC");
near(fine.caseLosses[1].lossPerOrder, 80.5, "预计冲回进口 VAT，不冲回卖家关税");
near(fine.caseLosses[2].lossPerOrder, 42, "手填损失未含 CPC 时加一次");
near(fine.netProfit, 25 * .78 - (.05 * 6 + .1 * 80.5 + .07 * 42), "三类预估互斥加权");
assert.equal(estimateAfterSales({ ...detailed, returned: { ...detailed.returned, manualCostIncludesCpc: undefined } },
  costs, 120, 25).caseLosses[2].lossPerOrder, 40, "旧手填配置继续视为已含 CPC");
assert.match(getAfterSalesIssue({ ...detailed, cancelled: { rate: 85 } }), /小于 100/);
const hundredPercent = { mode: "detailed",
  cancelled: { rate: 39.23, handling: "estimate" },
  refused: { rate: 24.97, handling: "destroy" },
  returned: { rate: 35.80, handling: "destroy" },
};
assert.ok(39.23 + 24.97 + 35.80 < 100, "这个算例须能复现浮点误差");
assert.match(getAfterSalesIssue(hundredPercent), /小于 100/, "数学上合计 100% 时始终阻止定价");
assert.equal(afterSalesLossLine(hundredPercent, costs).successShare, 0, "浮点尾差不能产生签收收入");
const justBelowHundred = { ...hundredPercent, returned: { ...hundredPercent.returned, rate: 35.79 } };
assert.equal(getAfterSalesIssue(justBelowHundred), null, "99.99% 仍为有效输入");
near(estimateAfterSales(justBelowHundred, costs, 120, 25).expectedRevenue, .012, "剩余 0.01% 真正的签收收入正常保留");

const whd = {
  salePriceRUB: 1220, commissionRUB: 150, reverseLogisticsRUB: 70, resaleLogisticsRUB: 80,
  pickup: "ozon", storageRUB: 15, unsoldStorageRUB: 5, disposalRUB: 25,
};
const noResale = { resaleRate: 0, reverseLogisticsRUB: 70 };
assert.equal(matchWhdMarkdownCategory("电子产品", " 智能手机和平板电脑 "), "智能手机和平板电脑");
assert.equal(matchWhdMarkdownCategory("配饰", "珠宝"), undefined, "类目映射有歧义时等用户选择");
assert.equal(matchWhdMarkdownCategory("手机壳", "平板配件"), undefined, "近义词不自动映射");
// 自动预填直接参与报价。每件尺寸或汇率变化时重算，手填（含 0）和旧配置使用原口径。
const defaultWhdCase = { mode: "detailed", returned: { rate: 10, handling: "local-resale", whd: DEFAULT_WHD_SETTINGS } };
assert.match(getAfterSalesIssue(defaultWhdCase, 500), /尺寸/);
assert.equal(getAfterSalesIssue(defaultWhdCase, 500, .384), null);
const autoWhd = estimateAfterSales(defaultWhdCase, { ...costs, itemVolumeLiters: .384 }, 120, 30).whdResales[0];
near(autoWhd.reverseLogisticsRUB, 63, "按单件体积自动带入入仓费");
near(autoWhd.netRecoveryRUB, -88, "0% 再售只计入仓和普通销毁");
near(calculateWhdResale(DEFAULT_WHD_SETTINGS, 11, 500, 1200, 4).netRecoveryRMB,
  -(78 + 25) / 11, "体积与汇率变化后重算");
const sellAuto = { ...whd, autoLogistics: true, reverseLogisticsRUB: undefined, resaleLogisticsRUB: undefined };
near(calculateWhdResale(sellAuto, 10, 500, 1200, .384).netRecoveryRUB, 1000 - 150 - 63 - 63 - 25 - 15, "售出分支各计一段物流");
near(calculateWhdResale({ ...sellAuto, reverseLogisticsRUB: 0, resaleLogisticsRUB: 14 }, 10, 500, 1200, 4).reverseLogisticsRUB,
  0, "手填免费生效");
assert.equal(getWhdResaleIssue({ ...sellAuto, reverseLogisticsRUB: 0, resaleLogisticsRUB: 14 }, 500), null);
assert.match(getWhdResaleIssue({ ...sellAuto, commissionRUB: undefined }, 500, .384), /佣金/);
assert.match(getWhdResaleIssue({ ...sellAuto, autoLogistics: undefined }, 500, .384), /逆向入仓费/);
assert.match(getWhdResaleIssue(noResale), /实重或未售出销毁费/, "无重量和销毁费时禁止以零替代");
assert.equal(calculateWhdResale(noResale, 10), undefined);
assert.equal(getWhdResaleIssue(noResale, 500), null, "可用实重估算销毁费时只需输入逆向费");
assert.equal(getWhdResaleIssue({ ...noResale, disposalRUB: 0 }), null, "用户确认无销毁扣费可显式填零");
assert.match(getWhdResaleIssue({ resaleRate: 40, reverseLogisticsRUB: 70 }, 500), /二次成交价/);
assert.equal(estimateWhdDisposalRUB(200), 25);
assert.equal(estimateWhdDisposalRUB(2500), 62.5);
assert.equal(estimateWhdDisposalRUB(9000), 125);
assert.equal(estimateWhdDisposalRUB(200, true), 75);
assert.equal(estimateWhdDisposalRUB(2500, true), 187.5);
assert.equal(estimateWhdDisposalRUB(9000, true), 375);
assert.equal(estimateWhdGeneralLogisticsRUB(getWhdEstimateVolumeLiters(10, 5, 4)), 56);
assert.equal(estimateWhdGeneralLogisticsRUB(0.20000000000000007), 56, "体积边界允许浮点尾差");
assert.equal(estimateWhdGeneralLogisticsRUB(0.201), 63);
assert.equal(estimateWhdGeneralLogisticsRUB(0.96), 67);
assert.equal(estimateWhdGeneralLogisticsRUB(3.001), 78);
assert.equal(estimateWhdGeneralLogisticsRUB(800), 1891);
assert.equal(estimateWhdGeneralLogisticsRUB(800.001), 2232);
assert.equal(estimateWhdGeneralLogisticsRUB(getWhdEstimateVolumeLiters(10, 0, 4)), undefined);
near(estimateWhdStorageRUB(0.96, 2.5, 10, 15), 12, "按实际体积和超免费期天数计算");
near(estimateWhdStorageRUB(0.96, 2.5, 30, 10), 0, "免费期内不计仓储");
near(estimateWhdStorageRUB(0.96, .14, 90, 120), 4.032, "轮胎仓储按适用费率");
assert.equal(estimateWhdStorageRUB(0.96, 2.5, undefined, 120), undefined, "未查明免费期时不自动生成建议");
assert.equal(estimateWhdStorageRUB(0.96, 2.5, 10, 121), undefined, "不超过 120 天");
for (const [rate, expected] of [[0, -100], [40, 204], [100, 660]]) {
  const result = calculateWhdResale({ ...whd, resaleRate: rate }, 10, 500);
  near(result.netRecoveryRUB, expected, `WHD ${rate}% 再售，逆向入仓只扣一次`);
  near(result.netRecoveryRMB, expected / 10, "按结算汇率折算");
}
near(calculateWhdResale(whd, 10).netRecoveryRUB, 660, "旧版完整 WHD 输入按 100% 再售");
const autoDisposal = calculateWhdResale({ resaleRate: 0, reverseLogisticsRUB: 70, unsoldStorageRUB: 5 }, 10, 500);
near(autoDisposal.netRecoveryRUB, -100, "商品重量触发自动销毁，未售出仍计入费用");

const caseSettings = { mode: "detailed", refused: { rate: 10, handling: "local-resale",
  whd: { ...whd, resaleRate: 0 }, retainShipping: false } };
const quote = estimateAfterSales(caseSettings, costs, 120, 30);
assert.equal(quote.whdResales.length, 1);
near(quote.caseLosses[0].lossPerOrder, 98, "WHD 净支出增加首单售后损失，正向运输仍发生");
near(afterSalesLossLine(caseSettings, costs).loss.fixed, quote.expectedLoss, "正算与反推采用同一条售后费用线");
assert.match(getAfterSalesIssue({ ...caseSettings, refused: { ...caseSettings.refused, whd: noResale } }, 0), /销毁费/);
assert.equal(getAfterSalesIssue({ ...caseSettings, refused: { ...caseSettings.refused, whd: noResale } }, 500), null);
assert.equal(requiresWhdWarehouse(caseSettings), true);
assert.match(getWhdPriceIssue(caseSettings, 499.99), /高于 ₽500/);
assert.match(getWhdPriceIssue(caseSettings, 500), /高于 ₽500/, "边界价不能纳入 WHD 入仓");
assert.equal(getWhdPriceIssue(caseSettings, 500.01), null);
assert.equal(getWhdPriceIssue({ mode: "overall", overall: { ...caseSettings.refused, rate: 0 } }, 450), null, "当前启用比例为零的 WHD 不拦截实际报价");

const bundleCosts = { ...costs, orderItemCount: 3 };
const bundleSettings = { mode: "detailed",
  cancelled: { rate: 5, localCostRMB: 9 },
  refused: { rate: 10, handling: "manual", manualLossRMB: 45, manualCostIncludesCpc: false },
  returned: { rate: 7, handling: "local-resale", recoveryRMB: 30, localCostRMB: 6 },
};
const bundleOutcome = estimateAfterSales(bundleSettings, bundleCosts, 120, 25);
near(bundleOutcome.caseLosses[0].lossPerOrder * 3, 9 + 2 * 3, "整单取消费用只计一次，加上每件分摊 CPC");
near(bundleOutcome.caseLosses[1].lossPerOrder * 3, 45 + 2 * 3, "整单手填损失先分摊到三个商品");
near(bundleOutcome.caseLosses[2].lossPerOrder * 3, 88 * 3 + 6 - 30, "整单额外费用和净回收各只计一次");
const itemizedBundle = estimateAfterSales({ ...caseSettings,
  refused: { ...caseSettings.refused, localCostRMB: 9 },
}, bundleCosts, 120, 30);
near(itemizedBundle.caseLosses[0].lossPerOrder * 3, 98 * 3 + 9, "WHD 拆算各件独立，整单额外费用只计一次");

console.log("售后上架测算通过：默认与自定义情景、发货前取消、VAT 冲回、WHD 分支与旧配置。");
