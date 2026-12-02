const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");

const { convertCurrency } = loadTsModule("lib/exchange-rates.ts");
const { calculateImportVat, compareVatThreshold } = loadTsModule("lib/import-vat.ts");
const { getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny } = loadTsModule("lib/currency.ts");

// 币种录入按完整精度折成人民币，€200 不应因人民币小数取整落入高税档。
const rates = { rubPerCny: 12, rubPerEur: 91 };
const settings = { enabled: true, valueBand: "auto", rubPerEur: 91, paidOn: "2026-12-31" };
const exchangeInput = { exchangeRate: rates.rubPerCny, importVat: settings };
const atThreshold = convertCurrency(200, "EUR", "CNY", rates);
assert.equal(calculateImportVat(exchangeInput, atThreshold).basis, "before-start");
assert.equal(calculateImportVat(exchangeInput, convertCurrency(18200, "RUB", "CNY", rates)).amount, 0);
assert.equal(calculateImportVat(exchangeInput, convertCurrency(200.01, "EUR", "CNY", rates)).basis, "customs");
assert.equal(calculateImportVat({ ...exchangeInput, importVat: { ...settings, paidOn: "2027-01-01" } }, atThreshold).basis, "gross");

// 7% 缓冲使当前价和 €200 阈值在浮点运算中相差 1 ULP，应视为同一货值。
const riskRate = getRiskAdjustedRubPerCny(5, 7);
const riskPrice = getRiskAdjustedRevenueRMB(2000, 7);
const riskThreshold = 200 * 50 / riskRate;
assert.ok(riskPrice > riskThreshold);
assert.equal(compareVatThreshold(riskPrice, riskThreshold), 0);
const riskInput = { exchangeRate: riskRate, importVat: { ...settings, rubPerEur: 50 } };
assert.equal(calculateImportVat(riskInput, riskPrice).basis, "before-start");
assert.equal(calculateImportVat(riskInput, getRiskAdjustedRevenueRMB(2000.01, 7)).basis, "customs");

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `预期 ${expected}，实际 ${actual}`);
}

// 手填 EUR 已足以判断法定门槛。与手选档冲突时按申报额，低档 VAT 不依赖 EUR 换算。
const declaredLow = calculateImportVat({
  exchangeRate: 12, importVat: { enabled: true, valueBand: "over200", customsValueEUR: 200 },
}, 1220);
assert.equal(declaredLow.basis, "gross");
assert.equal(declaredLow.customsValueRMB, undefined);
assert.equal(declaredLow.goodsValueEUR, 200);
near(declaredLow.amount, 220);
const declaredHighSettings = { enabled: true, valueBand: "upTo200", customsValueEUR: 200.01, dutyMode: "manual", customsDutyRMB: 65 };
const declaredHigh = calculateImportVat({
  exchangeRate: 12, importVat: { ...declaredHighSettings, rubPerEur: 96 },
}, 1220);
assert.equal(declaredHigh.basis, "customs");
near(declaredHigh.amount, (200.01 * 8 + 65) * 0.22);
assert.equal(calculateImportVat({ exchangeRate: 12, importVat: declaredHighSettings }, 1220).basis, "missing-rate");
const manualDutyOnly = calculateImportVat({
  exchangeRate: 12, importVat: { ...declaredHighSettings, enabled: false, dutyEnabled: true, dutyPayer: "seller" },
}, 1220);
assert.equal(manualDutyOnly.basis, "off");
assert.equal(manualDutyOnly.sellerDutyRMB, 65);
assert.equal(manualDutyOnly.amount, 0);

// 全额货值比例与重量下限取高。关税关掉销售成本时仍进入高货值 VAT，手填人民币不随回款压力变动。
const highSettings = { enabled: true, dutyEnabled: false, valueBand: "over200", dutyMode: "manual", customsDutyRMB: 100 };
const atBase = calculateImportVat({ exchangeRate: 10, quoteExchangeRate: 10, importVat: highSettings }, 2500);
const atStress = calculateImportVat({ exchangeRate: 12, quoteExchangeRate: 10, importVat: highSettings }, 25000 / 12);
near(atBase.amount, 572);
near(atStress.amount, (25000 / 12 + 100) * 0.22);
near(atBase.assessedDutyRMB, 100);
near(atStress.assessedDutyRMB, 100);
const byWeight = calculateImportVat({ exchangeRate: 10, weight: 60000, importVat: {
  enabled: true, dutyPayer: "seller", customsValueEUR: 240, rubPerEur: 90,
} }, 2160);
near(byWeight.sellerDutyRMB, 540);
near(byWeight.amount, 594);

console.log("汇率边界验证通过：按完整精度换算、€200 及跨年边界、回款缓冲浮点误差。");
