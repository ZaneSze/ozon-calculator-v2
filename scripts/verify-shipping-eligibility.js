const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");
const { isShippingAttributeAllowed, parseShippingDimensionLimits, parseShippingRateString, parseValueRange } = loadTsModule("lib/logistics-parsing.ts");
const { getShippingValueRange } = loadTsModule("lib/shipping-eligibility.ts");
const { evaluateValueInterceptions, evaluateDimensionInterceptions, evaluateVolumetricWeightInterceptions } = loadTsModule("lib/data-hub-context.tsx");
const { parseAlternativeShippingRows } = loadTsModule("lib/shipping-alternative-parsing.ts");
const { DEFAULT_OGL_DATA } = loadTsModule("lib/ogl-default-data.ts");

// OGL 只有最长边限制时，也要检查实际包裹的最长边。
const oglChannel = DEFAULT_OGL_DATA[0];
assert.equal(evaluateDimensionInterceptions(2, 2, oglChannel.maxLength, oglChannel, {}).length, 0);
assert.equal(evaluateDimensionInterceptions(2, 2, oglChannel.maxLength + 1, oglChannel, {})[0].code, "EDGE_TOO_LONG");
assert.equal(evaluateDimensionInterceptions(2, 2, oglChannel.maxLength + 1, oglChannel, { maxLength: false }).length, 0);
const smallPackage = { ...oglChannel, maxSumDimension: 5.3, maxWeight: 800 };
assert.equal(evaluateDimensionInterceptions(1, 1.2, 3.1, smallPackage, {}).length, 0);
assert.equal(evaluateDimensionInterceptions(1, 1.2, 3.11, smallPackage, {})[0].code, "SUM_DIMENSION_EXCEEDED");
assert.equal(evaluateVolumetricWeightInterceptions(800.0000000000001, smallPackage, {}).length, 0);
assert.equal(evaluateVolumetricWeightInterceptions(800.01, smallPackage, {})[0].code, "VOLUMETRIC_WEIGHT_TOO_HIGH");
assert.deepEqual({ ...parseShippingDimensionLimits("三边和 <= 90 cm, 长边 ≤ 60,5 cm") }, { maxSum: 90, maxLength: 60.5 });
assert.deepEqual({ ...parseShippingDimensionLimits("Sum of sides <= 90 cm, max length <= 60 cm") }, { maxSum: 90, maxLength: 60 });
assert.equal(isShippingAttributeAllowed("不允许"), false);
assert.equal(isShippingAttributeAllowed("not allowed"), false);
assert.equal(isShippingAttributeAllowed("Не Разрешено"), false);
assert.equal(isShippingAttributeAllowed("允许带电池"), true);

// 货值按实际使用的整组币种判断，不能拼接人民币下限与卢布上限。
const rubOnly = { ...oglChannel, minValue: 0, maxValue: 999999, minValueRUB: 1200, maxValueRUB: 1500 };
assert.deepEqual({ ...getShippingValueRange(rubOnly, "RMB") }, { currency: "RUB", min: 1200, max: 1500 });
assert.deepEqual({ ...getShippingValueRange({ ...rubOnly, maxValue: 500 }, "RMB") }, { currency: "RMB", min: undefined, max: 500 });
assert.equal(evaluateValueInterceptions(125, 1500.0000000000002, rubOnly, "RMB").length, 0);
assert.equal(evaluateValueInterceptions(125, 1500.01, rubOnly, "RMB")[0].code, "VALUE_LIMIT");
assert.equal(evaluateValueInterceptions(250000, 2000000.01, { ...rubOnly, maxValueRUB: 2000000 }, "RUB")[0].code, "VALUE_LIMIT");

for (const [fee, fixFee, varFeePerGram] of [
  ["¥2 + ¥50/kg", 2, 0.05],
  ["¥50/公斤", 0, 0.05],
  ["¥2 + ¥50/кг", 2, 0.05],
  ["¥2 + ¥5/100g", 2, 0.05],
  ["¥3.12 + ¥0.0468/1g", 3.12, 0.0468],
]) {
  assert.deepEqual({ ...parseShippingRateString(fee) }, { fixFee, varFeePerGram });
}
for (const fee of ["₽2 + ₽0.1/g", "2 rubles + 0.1/g", "€10/kg", "USD 3/g", "$0.38"]) {
  assert.throws(() => parseShippingRateString(fee), /非人民币/);
}
assert.throws(() => parseShippingRateString("¥40/lb"), /重量单位/);
assert.deepEqual({ ...parseValueRange("¥0,01 - ¥135") }, { min: 0.01, max: 135, hasLimit: true });
assert.deepEqual({ ...parseValueRange("1 500 - 7,000 ₽") }, { min: 1500, max: 7000, hasLimit: true });
assert.deepEqual({ ...parseValueRange("≥ ₽7 001") }, { min: 7001, max: Infinity, hasLimit: true });

const headers = ["Лого", "Метод", "Рейтинг Ozon", "Сроки доставки", "ПВЗ", "Курьер", "Батарейки", "Fix", "Var (kg)", "Валюта"];
const row = ["", "测试渠道", "4", "5-8", "", "", "Разрешено", "2", "50元", "CNY"];
assert.equal(parseAlternativeShippingRows([headers, row])[0].varFeePerGram, 0.05);
assert.throws(() => parseAlternativeShippingRows([headers, [...row.slice(0, -1), "RUB"]]), /非人民币/);
assert.throws(() => parseAlternativeShippingRows([[...headers.slice(0, 8), "Var (RUB/kg)"], row]), /非人民币/);

console.log("物流数据校验通过：最长边、货值区间与币种、浮点边界、运费重量单位及外币保护。");
