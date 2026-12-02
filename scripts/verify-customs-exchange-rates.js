const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");

const { parseCbrDailyXml, parseCustomsExchangeRates } = loadTsModule("lib/customs-exchange-rates.ts");

const rateRow = (currency, nominal, value) =>
  `<Valute ID="R-test"><CharCode>${currency}</CharCode><Nominal>${nominal}</Nominal><Value>${value}</Value></Valute>`;
const table = (date, rows) =>
  `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="${date}">${rows.join("")}</ValCurs>`;
const yuan = rateRow("CNY", 10, "123,4567");
const euro = rateRow("EUR", 1, "90,0135");
const quote = parseCbrDailyXml(table("02.12.2026", [yuan, euro]));

assert.equal(quote.rubPerCny, 12.34567);
assert.equal(quote.rubPerEur, 90.0135);
assert.equal(quote.effectiveDate, "2026-12-02");
assert.throws(() => parseCbrDailyXml(table("31.02.2026", [yuan, euro])));
assert.throws(() => parseCbrDailyXml(table("02.12.2026", [yuan])));
assert.throws(() => parseCbrDailyXml(table("02.12.2026", [yuan, euro, euro])));
assert.throws(() => parseCbrDailyXml(table("02.12.2026", [rateRow("CNY", 0, "123,4567"), euro])));
assert.equal(parseCustomsExchangeRates({ ...quote, rubPerEur: "90.0135" }), undefined);
assert.equal(parseCustomsExchangeRates({ ...quote, effectiveDate: "2026-02-30" }), undefined);

console.log("俄罗斯央行日汇率验证通过：卢布单位价、生效日期及无效报价。");
