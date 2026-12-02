const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");

const { DEFAULT_AFTER_SALES, afterSalesLossLine, estimateAfterSales, getAfterSalesIssue } = loadTsModule("lib/after-sales.ts");
const { calculateWhdResale, estimateWhdDisposalRUB, getWhdResaleIssue } = loadTsModule("lib/whd-resale.ts");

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

const whd = {
  salePriceRUB: 1220, commissionRUB: 150, reverseLogisticsRUB: 70, resaleLogisticsRUB: 80,
  pickup: "ozon", storageRUB: 15, unsoldStorageRUB: 5, disposalRUB: 25,
};
assert.equal(getWhdResaleIssue({ resaleRate: 0, reverseLogisticsRUB: 70 }), null, "0% 情景只要求已发生的逆向费");
assert.match(getWhdResaleIssue({ resaleRate: 40, reverseLogisticsRUB: 70 }), /二次成交价/);
assert.equal(estimateWhdDisposalRUB(200), 25);
assert.equal(estimateWhdDisposalRUB(2500), 62.5);
assert.equal(estimateWhdDisposalRUB(9000), 125);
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

console.log("售后上架测算通过：默认与自定义情景、发货前取消、VAT 冲回、WHD 分支与旧配置。");
