const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { parseBatchInput } = loadTsModule("lib/batch-parsing.ts");
const { getBatchTemplateCsv } = loadTsModule("lib/template-export.ts");

function parse(priceHeaders, prices) {
  return parseBatchInput([
    `SKU,一级类目,二级类目,重量,${priceHeaders}`,
    ...prices.map((price, index) => `SKU${index + 1},电子产品,手机配件,150,${price}`),
  ].join("\n"));
}

const legacy = parse("前台售价", ['"1 234,56"', "125", '"€1.234,56"']);
assert.equal(legacy.errors.length, 0);
assert.equal(legacy.rows[0].targetPriceRMB, 1234.56);
assert.equal(legacy.rows[1].targetPriceRMB, 125);
assert.equal(legacy.rows[2].targetPrice.amount, 1234.56);
assert.equal(legacy.rows[2].targetPrice.currency, "EUR");

const explicit = parse("目标售价（人民币）,目标售价(RUB),目标售价(欧元)", ["125,,", ',₽1500,', ',,"200,5"']);
assert.equal(explicit.errors.length, 0);
assert.equal(explicit.rows[0].targetPriceRMB, 125);
assert.equal(explicit.rows[1].targetPriceRMB, undefined);
assert.equal(explicit.rows[1].targetPrice.currency, "RUB");
assert.equal(explicit.rows[1].targetPrice.amount, 1500);
assert.equal(explicit.rows[2].targetPrice.currency, "EUR");
assert.equal(explicit.rows[2].targetPrice.amount, 200.5);

const separate = parse("目标售价,币种,竞品售价", ["120,卢布,999", "15,EUR,999", "20,,999"]);
assert.equal(separate.errors.length, 0);
assert.equal(separate.rows[0].targetPrice.currency, "RUB");
assert.equal(separate.rows[1].targetPrice.currency, "EUR");
assert.equal(separate.rows[2].targetPriceRMB, 20);

const invalid = parse("目标售价(RUB),目标售价(EUR),目标售价币种", [
  "120,15,",
  "€120,,",
  "120,,EUR",
  ",,",
  "1e3,,",
  "100 RUB + 50,,",
  "120,,USD",
  '"1,234.567,89",,',
]);
assert.equal(invalid.errors.length, invalid.rows.length);
assert.match(invalid.errors[0], /多列/);
assert.match(invalid.errors[1], /冲突/);
assert.match(invalid.errors[2], /冲突/);
assert.match(invalid.errors[3], /缺少目标售价/);
assert.match(invalid.errors[4], /有效的正数/);
assert.match(invalid.errors[5], /有效的正数/);
assert.match(invalid.errors[6], /币种无法识别/);
assert.match(invalid.errors[7], /有效的正数/);
for (const row of invalid.rows) {
  assert.ok(row.targetPriceError);
  assert.equal(row.targetPrice, undefined);
  assert.equal(row.targetPriceRMB, undefined);
}

const unsupported = parse("目标售价(USD)", ["120"]);
assert.match(unsupported.rows[0].targetPriceError, /币种无法识别/);
const template = parseBatchInput(getBatchTemplateCsv());
assert.equal(template.errors.length, 0);
assert.equal(template.rows[0].targetPriceRMB, 125);
assert.equal(template.rows[1].targetPrice.currency, "RUB");
assert.equal(template.rows[2].targetPrice.currency, "EUR");

console.log("批量售价验证通过：旧表兼容、人民币/卢布/欧元、币种冲突与空值、模板回读。");
