const assert = require("node:assert/strict");
const { loadTsModule } = require("./ts-module-loader");

const {
  calculateListingCommission,
  calculateListingElectronicFee,
  getListingCommissionBands,
  getListingElectronicFeeBands,
  getListingElectronicFeeMode,
  getListingPriceContext,
  usesBackendShippingValue,
} = loadTsModule("lib/listing-fees.ts");

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `预期 ${expected}，实际 ${actual}`);
const quoteRate = 12;
const settlementRate = 15;
const settings = { backendPriceRMB: 100 };
const context = (price, options = settings) => getListingPriceContext(price, settlementRate, options, quoteRate);
const feeAt = (bands, price) => {
  const band = bands.find(({ max }) => price <= max);
  return price * band.rate + band.fixed;
};

// 汇率缓冲只改变人民币回款，后台卢布价保持为 1200。
assert.equal(context(40).salePriceRUB, 600);
assert.equal(context(40).backendPriceRUB, 1200);
assert.equal(context(40, {}).backendPriceRUB, 600);
assert.equal(context(40, {}).backendPriceRMB, 50);
near(calculateListingCommission(context(40, {}), 20), 8);
near(calculateListingCommission(context(40), 20), 16);
near(calculateListingCommission(context(88), 20), 24);

// 适用积分机制时，佣金基价、买家成交价、忠诚度补贴和修正系数分别参与计算。
const loyalty = { ...settings, commissionRule: "loyalty-points", loyaltyPayoutRMB: 5, commissionModifierPercent: 5 };
const promotionBands = getListingCommissionBands(20, settlementRate, loyalty, quoteRate);
near(promotionBands[0].max, 64.12);
near(calculateListingCommission(context(60, loyalty), 20, loyalty), 0.12);
near(calculateListingCommission(context(70, loyalty), 20, loyalty), 6);
for (const price of [1, 30, 64.11, 64.12, 64.13, 100]) {
  near(calculateListingCommission(context(price, loyalty), 20, loyalty), feeAt(promotionBands, price));
}
near(calculateListingCommission(context(70), 20, { ...settings, loyaltyPayoutRMB: 5 }), 16);

const ogl = { logisticsMode: "OGL" };
const partner = {
  logisticsMode: "thirdParty",
  officialRateOrigin: {
    kind: "thirdParty",
    articleUrl: "https://global-help.ozonru.cn/zh/fulfillment/rfbs/logistic-settings/partner-delivery-ozon/?region=CHN",
    downloadUrl: "https://cdn.ozone.ru/s3/ozon-disk-api/Partner_Delivery/China_scoring_OGL_ENG_CN_24_08_2026_1786692022.xlsx",
  },
};
const unaffiliated = { logisticsMode: "thirdParty", name: "RETS Express" };
assert.equal(getListingElectronicFeeMode(partner), "official");
assert.equal(getListingElectronicFeeMode(unaffiliated), "none");
assert.equal(getListingElectronicFeeMode({ ...partner, officialRateOrigin: { ...partner.officialRateOrigin, articleUrl: "https://example.com/fulfillment/rfbs/logistic-settings/partner-delivery-ozon" } }), "none");
assert.equal(usesBackendShippingValue(partner), true);
assert.equal(usesBackendShippingValue(unaffiliated), false);
assert.equal(usesBackendShippingValue({ ...partner, electronicFee: "included" }), true);

// 后台货值 900 卢布时扣 18 卢布。手填和报价已包含的费用不会重复计入。
near(calculateListingElectronicFee(ogl, 900, 12), 1.5);
near(calculateListingElectronicFee(ogl, 900, 15), 1.2);
near(calculateListingElectronicFee(partner, 900, 15), 1.2);
near(calculateListingElectronicFee({ ...partner, electronicFee: "included" }, 900, 15), 0);
near(calculateListingElectronicFee({ ...partner, electronicFee: { amountRUB: 55 } }, 900, 15), 55 / 15);
near(calculateListingElectronicFee(partner, 2400, 15), 48 / 15);

for (const price of [1, 49.99, 50, 50.01, 100, 666.66, 700, 2000]) {
  for (const options of [{}, settings]) {
    const value = context(price, options).backendPriceRUB;
    const result = calculateListingElectronicFee(ogl, value, settlementRate);
    near(feeAt(getListingElectronicFeeBands(ogl, settlementRate, options, quoteRate), price), result);
  }
}

console.log("上架费用验证通过：后台货值、佣金与积分折扣、汇率、电子费上下限及同一分段算法。");
