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

console.log("汇率边界验证通过：按完整精度换算、€200 及跨年边界、回款缓冲浮点误差。");
