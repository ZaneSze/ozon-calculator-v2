const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { parseBatchInput, getBatchProductFields } = loadTsModule("lib/batch-parsing.ts");
const { getBatchTemplateCsv } = loadTsModule("lib/template-export.ts");

function parse(priceHeaders, prices) {
  return parseBatchInput([
    `SKU,一级类目,二级类目,长度,宽度,高度,重量,采购成本,${priceHeaders}`,
    ...prices.map((price, index) => `SKU${index + 1},电子产品,手机配件,12,8,4,150,30,${price}`),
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
  "0,,",
  "1e3,,",
  "100 RUB + 50,,",
  "120,,USD",
  '"1,234.567,89",,',
]);
assert.equal(invalid.errors.length, invalid.rows.length);
assert.match(invalid.errors[0], /多列/);
assert.match(invalid.errors[1], /冲突/);
assert.match(invalid.errors[2], /冲突/);
assert.match(invalid.errors[3], /有效的正数/);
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
assert.equal(parse("目标售价(RMB)", [""]).rows[0].estimateTargetPrice, true);
assert.match(unsupported.rows[0].targetPriceError, /币种无法识别/);
const template = parseBatchInput(getBatchTemplateCsv());
assert.equal(template.errors.length, 0);
assert.equal(template.rows[0].targetPriceRMB, 125);
assert.equal(template.rows[1].targetPrice.currency, "RUB");
assert.equal(template.rows[2].targetPrice.currency, "EUR");

const sheet = [
  "SKU,一级类目,二级类目,长度(mm),宽度(cm),高度(m),重量(kg),采购成本(RMB),头程(RMB),包装(RMB),是否带电,目标售价",
  "A,测试,普通,120,8,0.04,0.15,0,,,,75",
  "B,测试,普通,120,8,0.04,0.15,30,0,0,否,75",
  "C,测试,普通,,8,0.04,0.15,,,5,未知,75",
  "D,测试,普通,120,8,0.04,120g,1ab2,free,₽2,是,75",
].join("\n");
const checked = parseBatchInput(sheet);
const [inherited, explicitZero, incomplete, malformed] = checked.rows;
assert.equal(checked.errors.length, 2);
assert.equal(inherited.length, 12);
assert.equal(inherited.height, 4);
assert.equal(inherited.weight, 150);
assert.equal(inherited.purchaseCost, 0);
assert.equal(inherited.domesticShipping, undefined);
assert.equal(inherited.packagingFee, undefined);
assert.equal(explicitZero.domesticShipping, 0);
assert.equal(explicitZero.packagingFee, 0);
assert.equal(explicitZero.hasBattery, false);
assert.match(incomplete.productInputError, /包装长/);
assert.match(incomplete.productInputError, /采购成本/);
assert.match(incomplete.productInputError, /是否带电/);
assert.match(malformed.productInputError, /重量/);
assert.match(malformed.productInputError, /采购成本/);
assert.match(malformed.productInputError, /国内头程/);
assert.match(malformed.productInputError, /包装费/);
const base = { length: 999, purchaseCost: 99, tertiaryCategory: "前一个 SKU", hasBattery: true,
  domesticShipping: 3, packagingFee: 2, multiItemCount: 4, multiItemParcel: { weight: 999 } };
const merged = { ...base, ...inherited, ...getBatchProductFields(inherited) };
assert.equal(merged.tertiaryCategory, "");
assert.equal(merged.hasBattery, false);
assert.equal(merged.domesticShipping, 3);
assert.equal(merged.packagingFee, 2);
assert.equal(merged.multiItemCount, 1);
assert.equal(merged.multiItemParcel, undefined);
assert.match(parseBatchInput(sheet.replace("采购成本(RMB)", "采购成本(USD)")).rows[0].productInputError, /列单位/);
const cellUnits = parseBatchInput("SKU,一级类目,二级类目,长度cm,宽度,高度,重量,采购成本,目标售价\nA,测试,普通,12cm,80mm,0.04m,0.15kg,￥20,75");
assert.equal(cellUnits.errors.length, 0);
assert.equal(cellUnits.rows[0].weight, 150);
assert.equal(cellUnits.rows[0].width, 8);
assert.equal(cellUnits.rows[0].purchaseCost, 20);

console.log("批量输入验证通过：三币种售价、包装单位换算、逐行商品数据与共享费用、模板回读。");
