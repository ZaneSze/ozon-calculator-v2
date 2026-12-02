const assert = require("node:assert/strict");
const XLSX = require("xlsx");
const { loadTsModule } = require("./ts-module-loader");
const { parseOglRows, isOglSheet, mergeShippingImport, calculateOglServiceFee, getLogisticsMode } = loadTsModule("lib/ogl.ts");
const { selectShippingSheetNames, selectShippingSheets } = loadTsModule("lib/shipping-workbook.ts");
const { calculatePriceQuote, performFullCalculation, reversePriceFromMargin, calculateSixTierPricing, calculateMultiItemProfit, calculateProfitCurve, calculateExchangeRateStressTest } = loadTsModule("lib/calculator.ts");
const { parseBillingWeight, calculateShippingCost } = loadTsModule("lib/data-hub-context.tsx");
const { DEFAULT_SHIPPING_DATA } = loadTsModule("lib/default-data.ts");
const { DEFAULT_OGL_DATA } = loadTsModule("lib/ogl-default-data.ts");
const { calculateImportVat } = loadTsModule("lib/import-vat.ts");
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.00001, `预期${expected}，实际${actual}`);
const workbook = XLSX.readFile("public/data/OGL_2026-08-24.xlsx");
const rows = name => XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: false });
const cn = parseOglRows(rows("中国 OGL"), "中国 OGL");
const en = parseOglRows(rows("CHINA OGL"), "CHINA OGL");
assert.equal(cn.length, 12);
assert.equal(en.length, 12);
assert.equal(JSON.stringify(cn.map(({ sourceSheet, ...channel }) => channel)), JSON.stringify(en.map(({ sourceSheet, ...channel }) => channel)));
assert.equal(JSON.stringify(cn), JSON.stringify(DEFAULT_OGL_DATA));
assert.equal(isOglSheet(rows("中国 OGL")), true);
assert.equal(selectShippingSheetNames(["CHINA OGL", "中国 OGL"]).join(), "中国 OGL");
assert.equal(selectShippingSheetNames(["说明", "China RFBS", "中国 OGL", "CHINA OGL"]).join(), "中国 OGL,China RFBS");
assert.equal(selectShippingSheetNames(["Routing", "中国 RFBS", "China RFBS"]).join(), "中国 RFBS");
assert.equal(selectShippingSheets([{ name: "说明", rows: [["费率说明"]] }, { name: "新版运费", rows: rows("中国 OGL") }])[0].name, "新版运费");

// 列重排、说明行、合并单元格、官方CSV和旧Excel格式都经过相同的行解析。
const shuffled = rows("中国 OGL").map(row => [...row].reverse());
assert.equal(parseOglRows(shuffled).length, 12);
const mergedRows = rows("中国 OGL");
mergedRows[4][0] = "";
assert.equal(parseOglRows(mergedRows)[1].serviceLevel, "上门取件");
for (const bookType of ["xlsx", "xls", "csv"]) {
  const single = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(single, workbook.Sheets["中国 OGL"], "中国 OGL");
  const restored = XLSX.read(XLSX.write(single, { type: "buffer", bookType }), { type: "buffer" });
  const parsed = parseOglRows(XLSX.utils.sheet_to_json(restored.Sheets[restored.SheetNames[0]], { header: 1, defval: "", raw: false }));
  assert.equal(parsed.length, 12);
  near(parsed[3].varFeePerGram, 0.0164);
}
const broken = rows("中国 OGL");
broken[3][4] = "待确认";
assert.throws(() => parseOglRows(broken), /数值/);
const wrongUnit = rows("中国 OGL");
wrongUnit[3][5] = "1kg";
assert.throws(() => parseOglRows(wrongUnit), /每1克/);
assert.throws(() => parseOglRows([["OGL"]]), /表头/);

const small = cn[0];
const big = cn[3];
near(calculateShippingCost(small, 80), 4.876);
near(parseBillingWeight(big, 100, 60, 6, 2200).billingWeight, 3000);
near(calculateShippingCost(big, 2200, 100, 60, 6, 2200), 84.02);
near(parseBillingWeight(small, 100, 60, 6, 80).billingWeight, 80);
assert.equal(big.volumetricDivisor, 12000);
near(calculateOglServiceFee(small, 10, 12), 15 / 12);
near(calculateOglServiceFee(small, 100, 12), 2);
near(calculateOglServiceFee(small, 1000, 12), 200 / 12);
near(calculateOglServiceFee(DEFAULT_SHIPPING_DATA[0], 100, 12), 0);

// 分类型覆盖、重复导入和同ID跨类型都不能删除另一类物流。
const all = [...DEFAULT_SHIPPING_DATA, ...cn];
const updated = mergeShippingImport(all, cn.map(ch => ({ ...ch, fixFee: ch.fixFee + 1 })), "overwrite");
assert.equal(updated.filter(ch => getLogisticsMode(ch) === "thirdParty").length, DEFAULT_SHIPPING_DATA.length);
assert.equal(updated.filter(ch => getLogisticsMode(ch) === "OGL").length, 12);
assert.equal(mergeShippingImport(updated, cn, "overwrite").length, all.length);
assert.equal(mergeShippingImport(all, [DEFAULT_SHIPPING_DATA[0]], "overwrite").filter(ch => getLogisticsMode(ch) === "OGL").length, 12);
assert.equal(mergeShippingImport(all, cn, "merge").length, all.length);
assert.throws(() => mergeShippingImport(all, [], "overwrite"), /未识别/);

const commission = { primaryCategory: "测试", secondaryCategory: "测试", tiers: [{ min: 0, max: 1500, rate: 12 }, { min: 1500.01, max: 5000, rate: 15 }, { min: 5000.01, max: Infinity, rate: 18 }] };
const input = { primaryCategory: "测试", secondaryCategory: "测试", length: 10, width: 8, height: 5, weight: 80, purchaseCost: 10, domesticShipping: 2, packagingFee: 1, returnRate: 5, returnHandling: "destroy", targetPriceRMB: 60, exchangeRate: 12, withdrawalFee: 1.5, paymentFee: 1, cpaEnabled: true, cpaRate: 5, cpcEnabled: true, cpcBillingMode: "salesPercent", cpcSalesPercent: 3, fulfillmentMode: "RFBS", taxEnabled: false };
for (const price of [10, 60, 100, 125, 125.01, 500, 1000]) {
  const trial = { ...input, targetPriceRMB: price };
  const result = performFullCalculation(trial, commission, small);
  const baseline = performFullCalculation(trial, commission, { ...small, logisticsMode: "thirdParty" });
  near(result.settlement.platformDeductions - baseline.settlement.platformDeductions, calculateOglServiceFee(small, price, 12));
  near(baseline.netProfit - result.netProfit, calculateOglServiceFee(small, price, 12) - (baseline.costs.withdrawalFee - result.costs.withdrawalFee));
  const sum = Object.entries(result.costs).filter(([key]) => key !== "total").reduce((total, [, cost]) => total + cost, 0);
  near(sum, result.costs.total);
  near(price - result.costs.total, result.netProfit);
  const fixed = result.costs.purchase + result.costs.domesticShipping + result.costs.packaging + result.costs.internationalShipping + result.costs.returnCost;
  const platformFixed = result.costs.internationalShipping + result.settlement.platformReturnLoss;
  near(calculateProfitCurve([price], 12, commission, 1.5, 5, fixed, 1, 3, 0, "RFBS", small, undefined, platformFixed)[0].profit, result.netProfit);
  const stress = calculateExchangeRateStressTest(price, 12, commission, 1.5, 5, fixed, 1, 3, 0, "RFBS", small, undefined, platformFixed);
  const stressed = performFullCalculation({ ...trial, exchangeRate: 12 * 1.05, targetPriceRMB: price / 1.05 }, commission, small);
  near(stress.at5PercentDrop, stressed.netProfit);
  const feeTestChannel = { ...small, minValue: undefined, maxValue: undefined, minValueRUB: undefined, maxValueRUB: undefined };
  near(calculateMultiItemProfit(1, trial, feeTestChannel, commission).totalProfit, result.netProfit);
  const two = calculateMultiItemProfit(2, trial, feeTestChannel, commission);
  const twoBaseline = calculateMultiItemProfit(2, trial, { ...feeTestChannel, logisticsMode: "thirdParty" }, commission);
  const twoTransportPerItem = calculateShippingCost(small, parseBillingWeight(small, trial.length, trial.width, trial.height, trial.weight).billingWeight * 2) / 2;
  const twoQuote = calculatePriceQuote(trial, commission, small, { itemCount: 2, transportPerItem: twoTransportPerItem });
  const twoBaseQuote = calculatePriceQuote(trial, commission, { ...small, logisticsMode: "thirdParty" }, { itemCount: 2, transportPerItem: twoTransportPerItem });
  near(twoBaseline.totalProfit - two.totalProfit, calculateOglServiceFee(small, price * 2, 12) - 2 * (twoBaseQuote.costs.withdrawalFee - twoQuote.costs.withdrawalFee));
}
for (const purchaseCost of [1, 40, 100, 700, 2000]) {
  const trial = { ...input, purchaseCost };
  for (const margin of [0, 10, 20, 30, 45]) {
    const reversed = reversePriceFromMargin(margin, trial, commission, small);
    assert.equal(reversed.error, undefined);
    const recalculated = performFullCalculation({ ...trial, targetPriceRMB: reversed.priceRMB }, commission, small);
    assert.ok(recalculated.profitMargin + 0.00001 >= margin, `反推售价未达到目标利润率${margin}`);
  }
  for (const tier of calculateSixTierPricing(trial, commission, small)) {
    if (!tier.disabled) assert.ok(performFullCalculation({ ...trial, targetPriceRMB: tier.priceRMB }, commission, small).profitMargin + 0.00001 >= tier.profitMargin);
  }
}
// 价格跨过135/635人民币时，必须换用相应评分组的费率。
for (const purchaseCost of [30, 100, 300, 700]) {
  const trial = { ...input, purchaseCost, valueLimitCurrency: "RMB" };
  for (const tier of calculateSixTierPricing(trial, commission, small, cn)) {
    assert.equal(tier.disabled, false, `成本${purchaseCost}的${tier.label}应有可用报价`);
    const matching = cn.find(channel => channel.serviceLevel === small.serviceLevel && trial.weight >= channel.minWeight && trial.weight <= channel.maxWeight && tier.priceRMB >= channel.minValue && tier.priceRMB <= channel.maxValue);
    assert.ok(matching, "跨组报价必须落入可用评分组");
    assert.ok(performFullCalculation({ ...trial, targetPriceRMB: tier.priceRMB }, commission, matching).profitMargin + 0.00001 >= tier.profitMargin);
  }
}
// 1 EUR = 120 RUB，1 CNY = 12 RUB，€200 边界为 ¥2000。
const newVat = { enabled: true, valueBand: "auto", rubPerEur: 120, customsDutyRMB: 100 };
const oldPayment = { ...newVat, paidOn: "2026-12-31" };
const vatAmount = (price, settings, exchangeRate = 12) => calculateImportVat({ importVat: settings, exchangeRate }, price).amount;
near(vatAmount(122, { ...newVat, valueBand: "upTo200" }), 22);
near(vatAmount(122, { ...newVat, valueBand: "upTo200" }) / 122 * 100, 22 / 122 * 100);
near(vatAmount(1000, { ...newVat, valueBand: "over200", customsDutyRMB: 100 }) / 1000 * 100, 24.2);
near(vatAmount(2000, oldPayment), 0);
near(vatAmount(2000, { ...newVat, paidOn: "2027-01-01" }), 2000 * 22 / 122);
near(vatAmount(2000.01, oldPayment), (2000.01 + 100) * 0.22);
near(vatAmount(2000.01, { ...oldPayment, enabled: false }), 0);
near(vatAmount(2000 / 1.25, newVat, 12 * 1.25), 1600 * 22 / 122);
assert.equal(calculateImportVat({ importVat: { enabled: true, valueBand: "auto" }, exchangeRate: 12 }, 122).basis, "missing-rate");

// 俄罗斯直购：新规关税用全额，旧规用超额；重量是实际申报重量。
const automatic = { enabled: true, valueBand: "auto", rubPerEur: 120, dutyMode: "auto" };
const taxAt = (price, settings = automatic, weight = 1000, exchangeRate = 12) =>
  calculateImportVat({ importVat: settings, exchangeRate, weight }, price);
near(taxAt(2000).dutyRMB, 0);
near(taxAt(2000).amount, 2000 * 22 / 122);
near(taxAt(2000.1).dutyRMB, 100.005);
near(taxAt(2000.1).amount, (2000.1 + 100.005) * 0.22);
near(taxAt(2000.1, automatic, 30_000).dutyRMB, 300);
near(taxAt(2000, automatic, 35_000).dutyRMB, 0);
near(taxAt(2200, { ...automatic, regime: "legacy" }, 35_000).dutyRMB, 80);
near(taxAt(2200, { ...automatic, clearanceOn: "2026-12-31" }).dutyRMB, 30);
near(taxAt(2200, { ...automatic, clearanceOn: "2027-01-01", effectiveOn: "2027-02-01" }).amount, 0);
near(taxAt(2000, { ...automatic, orderedOn: "2026-12-31", paidOn: "2027-01-01" }).amount, 0);
near(taxAt(2000.1, { ...automatic, paidOn: "2026-12-31" }).amount, (2000.1 + 100.005) * 0.22);
near(taxAt(1500, { ...automatic, customsValueEUR: 250 }).taxableBaseRMB, 2625);
near(taxAt(1500, { ...automatic, customsValueEUR: 250, customsWeightGrams: 20_000 }).dutyRMB, 200);
assert.equal(taxAt(1900, { ...automatic, customsRubPerEur: 100 }).basis, "customs");
near(taxAt(2000.1, { ...automatic, dutyMode: "manual", customsDutyRMB: 0 }).dutyRMB, 0);
assert.equal(taxAt(2000.1, { ...automatic, dutyMode: "manual" }).basis, "missing-duty");
near(taxAt(2000.1).sellerDutyRMB, 0);
near(taxAt(2000.1, { ...automatic, dutyPayer: "seller" }).sellerDutyRMB, 100.005);

// 关税单独开关，VAT 仍以依法应付关税为税基。
const dutyWithoutVat = taxAt(2200, { ...automatic, enabled: false, dutyEnabled: true, dutyPayer: "seller" });
near(dutyWithoutVat.amount, 0);
near(dutyWithoutVat.dutyRMB, 110);
near(dutyWithoutVat.sellerDutyRMB, 110);
const vatWithoutDutyDeduction = taxAt(2200, { ...automatic, dutyEnabled: false, dutyPayer: "seller" });
near(vatWithoutDutyDeduction.amount, (2200 + 110) * 0.22);
near(vatWithoutDutyDeduction.assessedDutyRMB, 110);
near(vatWithoutDutyDeduction.dutyRMB, 0);
near(vatWithoutDutyDeduction.sellerDutyRMB, 0);
near(taxAt(2200, { ...automatic, enabled: false }).dutyRMB, 0); // 兼容旧的组合开关。
near(taxAt(2200, { ...automatic, enabled: false, dutyEnabled: true, regime: "legacy" }, 35_000).dutyRMB, 80);

// 报关参考汇率和回款汇率独立。固定卢布买家售价，风险缓冲不改变 €200 档位。
const customsRates = { ...automatic, customsRubPerCny: 10 };
const normalCustoms = { importVat: customsRates, exchangeRate: 12, quoteExchangeRate: 12, weight: 1000 };
const stressedCustoms = { ...normalCustoms, exchangeRate: 15 };
for (const price of [2399.99, 2400, 2400.01]) {
  const normal = calculateImportVat(normalCustoms, price);
  const stressed = calculateImportVat(stressedCustoms, price / 1.25);
  assert.equal(normal.basis, price <= 2400 ? "gross" : "customs");
  assert.equal(stressed.basis, normal.basis);
  near(stressed.goodsValueEUR, normal.goodsValueEUR);
  near(stressed.amount * 15, normal.amount * 12);
  near(stressed.dutyRMB * 15, normal.dutyRMB * 12);
}
const declared = calculateImportVat({ ...normalCustoms, importVat: { ...customsRates, customsValueEUR: 250 } }, 1000);
assert.equal(declared.valueSource, "declared");
near(declared.goodsValueEUR, 250);
near(declared.dutyRMB, 125);

const autoOrder = { ...input, purchaseCost: 1700, targetPriceRMB: 2400, importVat: { ...automatic, dutyPayer: "seller" } };
const buyerOrder = { ...autoOrder, importVat: { ...automatic, dutyPayer: "buyer" } };
const sellerQuote = performFullCalculation(autoOrder, commission, undefined);
const buyerQuote = performFullCalculation(buyerOrder, commission, undefined);
near(sellerQuote.costs.importVat, buyerQuote.costs.importVat);
near(sellerQuote.costs.importDuty, 120);
near(sellerQuote.settlement.platformDeductions - buyerQuote.settlement.platformDeductions, 120);
near(buyerQuote.netProfit - sellerQuote.netProfit, 120 * (1 - 0.015));
const autoReverse = reversePriceFromMargin(20, autoOrder, commission, undefined);
assert.ok(!autoReverse.error && autoReverse.priceRMB > 2000, "应在 VAT 和卖家关税叠加后反推");
assert.ok(performFullCalculation({ ...autoOrder, targetPriceRMB: autoReverse.priceRMB }, commission).profitMargin >= 20);
assert.ok(performFullCalculation({ ...autoOrder, targetPriceRMB: autoReverse.priceRMB - 0.01 }, commission).profitMargin < 20);

for (const channel of [small, { ...small, logisticsMode: "thirdParty" }]) {
  const trial = { ...input, targetPriceRMB: 2100, purchaseCost: 1320, importVat: oldPayment };
  const untaxed = performFullCalculation({ ...trial, importVat: { enabled: false } }, commission, channel);
  const taxed = performFullCalculation(trial, commission, channel);
  near(taxed.settlement.platformDeductions - untaxed.settlement.platformDeductions, 484);
  near(taxed.costs.total - untaxed.costs.total, 484 * (1 - 0.015));
  near(untaxed.netProfit - taxed.netProfit, 484 * (1 - 0.015));
  near(taxed.costs.importVat, 484);
  near(taxed.roi, taxed.netProfit / taxed.costs.total * 100);
  const fixed = taxed.costs.purchase + taxed.costs.domesticShipping + taxed.costs.packaging + taxed.costs.internationalShipping + taxed.costs.returnCost;
  const platformFixed = taxed.costs.internationalShipping + taxed.settlement.platformReturnLoss;
  near(calculateProfitCurve([2100], 12, commission, 1.5, 5, fixed, 1, 3, 0, "RFBS", channel, oldPayment, platformFixed)[0].profit, taxed.netProfit);
  const stress = calculateExchangeRateStressTest(2100, 12, commission, 1.5, 5, fixed, 1, 3, 0, "RFBS", channel, oldPayment, platformFixed);
  near(stress.at5PercentDrop, performFullCalculation({ ...trial, exchangeRate: 12.6, targetPriceRMB: 2000 }, commission, channel).netProfit);
  const bundle = { ...trial, targetPriceRMB: 1100, multiItemParcel: { customsDutyRMB: 100 } };
  const highValueChannel = { ...channel, minValue: undefined, maxValue: undefined, minValueRUB: undefined, maxValueRUB: undefined };
  const twoTaxed = calculateMultiItemProfit(2, bundle, highValueChannel, commission);
  const twoUntaxed = calculateMultiItemProfit(2, { ...bundle, importVat: { enabled: false } }, highValueChannel, commission);
  near(twoUntaxed.totalProfit - twoTaxed.totalProfit, (2200 + 100) * 0.22 * (1 - 0.015));
  const solved = reversePriceFromMargin(20, trial, commission, channel);
  assert.ok(solved.priceRMB > 2000 && !solved.error, "反推售价应跨过 €200 并计税");
  const solvedResult = performFullCalculation({ ...trial, targetPriceRMB: solved.priceRMB }, commission, channel);
  assert.ok(solvedResult.profitMargin >= 20);
  assert.ok(performFullCalculation({ ...trial, targetPriceRMB: solved.priceRMB - 0.01 }, commission, channel).profitMargin < 20);
}
console.log("物流与税费验证通过：OGL导入和计费、进口增值税日期及€200边界、利润与反推售价。");
