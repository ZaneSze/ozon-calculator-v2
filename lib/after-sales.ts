import { calculateWhdResale, getWhdResaleIssue, type WhdResaleSettings } from "./whd-resale";
import { compareCurrencyAmount } from "./currency";
import type { CalculationResult } from "./types";

export type AfterSalesHandling = "estimate" | "destroy" | "local-resale" | "manual";

export interface AfterSalesCase {
  rate?: number;
  handling?: AfterSalesHandling;
  localCostRMB?: number;
  recoveryRMB?: number;
  manualLossRMB?: number;
  retainShipping?: boolean;
  retainServiceFee?: boolean;
  importVatRefundPercent?: number;
  manualCostIncludesCpc?: boolean;
  whdMode?: "itemized" | "net";
  whd?: WhdResaleSettings;
}

export interface AfterSalesSettings {
  mode: "universal" | "overall" | "detailed";
  universalRate?: number;
  universalLossRMB?: number;
  overall?: AfterSalesCase;
  overallScenarioRates?: Partial<Record<AfterSalesScenario, number>>;
  cancelled?: AfterSalesCase;
  refused?: AfterSalesCase;
  returned?: AfterSalesCase;
}

export type AfterSalesScenario = "low" | "reference" | "high";
export const AFTER_SALES_SCENARIOS = [
  { id: "low", label: "低", rate: 5 },
  { id: "reference", label: "基准", rate: 10 },
  { id: "high", label: "高", rate: 20 },
] as const;
export const DEFAULT_AFTER_SALES: AfterSalesSettings = { mode: "universal", universalRate: 10 };

// 用于演示互斥事件的录入方式，并使三项合计与总体 10% 基准一致。
export const AFTER_SALES_DETAIL_EXAMPLE = { cancelled: 2, refused: 3, returned: 5 } as const;

export function fillAfterSalesDetailExample(settings: AfterSalesSettings): AfterSalesSettings {
  return {
    ...settings,
    cancelled: { ...settings.cancelled, rate: settings.cancelled?.rate ?? AFTER_SALES_DETAIL_EXAMPLE.cancelled, handling: settings.cancelled?.handling ?? "estimate" },
    refused: { ...settings.refused, rate: settings.refused?.rate ?? AFTER_SALES_DETAIL_EXAMPLE.refused, handling: settings.refused?.handling ?? "estimate" },
    returned: { ...settings.returned, rate: settings.returned?.rate ?? AFTER_SALES_DETAIL_EXAMPLE.returned, handling: settings.returned?.handling ?? "estimate" },
  };
}

interface PriceLine { rate: number; fixed: number }
interface LossInputs {
  rubPerCny: number;
  itemWeightGrams?: number;
  itemVolumeLiters?: number;
  orderItemCount?: number; // 手填售后净损失、额外费用和净回收按原订单填写
  productAndPacking: number;
  shipping: number;
  advertising: PriceLine;
  importTax: PriceLine;
  importVat?: PriceLine;
  logisticsService: PriceLine;
}

const ZERO_LINE = { rate: 0, fixed: 0 };
const numberOrZero = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
const isAmount = (value?: number): value is number => value !== undefined && Number.isFinite(value) && value >= 0;

export function getAfterSalesScenarioRates(settings: AfterSalesSettings) {
  return AFTER_SALES_SCENARIOS.map(({ id, label, rate }) => {
    const input = settings.overallScenarioRates?.[id];
    return { id, label, rate: isAmount(input) && input < 100 ? input : rate };
  });
}

export function isItemizedWhd(value?: AfterSalesCase) {
  return value?.handling === "local-resale" && (value.whdMode === "itemized" || (value.whdMode === undefined && value.recoveryRMB === undefined));
}

type CaseId = "overall" | "cancelled" | "refused" | "returned";
export const WHD_MIN_PRICE_RUB = 500;

function cases(settings: AfterSalesSettings): { id: CaseId; label: string; value?: AfterSalesCase }[] {
  if (settings.mode === "universal") return [{ id: "overall", label: "通用售后", value: {
    rate: settings.universalRate ?? 10,
    handling: settings.universalLossRMB === undefined ? "estimate" : "manual",
    manualLossRMB: settings.universalLossRMB,
  } }];
  return settings.mode === "overall"
    ? [{ id: "overall", label: "总体售后", value: settings.overall }]
    : [{ id: "cancelled", label: "发货前取消", value: { handling: "estimate", ...settings.cancelled } },
      { id: "refused", label: "拒收／未取", value: settings.refused }, { id: "returned", label: "签收后退货", value: settings.returned }];
}

export function requiresWhdWarehouse(settings?: AfterSalesSettings) {
  return Boolean(settings && cases(settings).some(({ id, value }) =>
    id !== "cancelled" && value?.handling === "local-resale" && numberOrZero(value.rate) > 0));
}

export function getWhdPriceIssue(settings: AfterSalesSettings | undefined, backendPriceRUB: number): string | null {
  if (!requiresWhdWarehouse(settings)) return null;
  if (!Number.isFinite(backendPriceRUB) || compareCurrencyAmount(backendPriceRUB, WHD_MIN_PRICE_RUB) <= 0) {
    return `WHD 要求每件商品的后台价格按下单汇率折算后高于 ₽${WHD_MIN_PRICE_RUB}。请调整后台价或选择其他售后方式。`;
  }
  return null;
}

function getCaseIssue(id: CaseId, label: string, value?: AfterSalesCase, itemWeightGrams?: number, itemVolumeLiters?: number): string | null {
  if (!value?.handling) return `请选择${label}的测算方式。`;
  if (!["estimate", "destroy", "local-resale", "manual"].includes(value.handling)) return `${label}的测算方式无效。`;
  if (id === "cancelled" && value.handling !== "estimate" && value.handling !== "manual") return "发货前取消应估算已发生费用或手填净损失。";
  if (value.handling === "manual") {
    return isAmount(value.manualLossRMB) ? null : `请填写${label}每单净损失，无损失时填 0。`;
  }
  if (value.localCostRMB !== undefined && !isAmount(value.localCostRMB)) return `${label}的额外费用不能为负。`;
  if (id !== "cancelled" && value.importVatRefundPercent !== undefined
    && (!isAmount(value.importVatRefundPercent) || value.importVatRefundPercent > 100)) return `${label}的进口 VAT 冲回比例须介于 0% 和 100%。`;
  if (isItemizedWhd(value)) {
    const issue = getWhdResaleIssue(value.whd, itemWeightGrams, itemVolumeLiters);
    if (issue) return `${label}的 WHD 二次销售：${issue}。`;
  } else if (value.handling === "local-resale" && !Number.isFinite(value.recoveryRMB)) {
    return `请填写${label}的 WHD 净回收额，无回收时填 0。`;
  }
  return null;
}

export function getAfterSalesIssue(settings?: AfterSalesSettings, itemWeightGrams?: number, itemVolumeLiters?: number): string | null {
  if (!settings) return null;
  if (!["universal", "overall", "detailed"].includes(settings.mode)) return "售后测算模式无效。";
  const selected = cases(settings);
  if (selected.some(({ value }) => value?.rate !== undefined && !isAmount(value.rate))
    || compareCurrencyAmount(selected.reduce((sum, { value }) => sum + numberOrZero(value?.rate), 0), 100) >= 0) {
    return "售后比例合计须小于 100%，才有可用于定价的签收订单。";
  }
  for (const { id, label, value } of selected) {
    if (!value || !numberOrZero(value.rate)) continue;
    const issue = getCaseIssue(id, label, value, itemWeightGrams, itemVolumeLiters);
    if (issue) return issue;
  }
  return null;
}

/** 损失金额随候选售价变化。正算与反推共用同一个分段线性模型。 */
export function afterSalesLossLine(settings: AfterSalesSettings, costs: LossInputs, priceRMB = 0) {
  let afterSalesRate = 0;
  const orderItemCount = Math.max(1, Math.floor(numberOrZero(costs.orderItemCount)));
  const loss: PriceLine = { rate: 0, fixed: 0 };
  const whdResales: (NonNullable<ReturnType<typeof calculateWhdResale>> & { label: string })[] = [];
  const caseLines: { id: CaseId; label: string; share: number; line: PriceLine }[] = [];
  for (const { id, label, value } of cases(settings)) {
    const rate = numberOrZero(value?.rate);
    const share = rate / 100;
    if (!value?.handling || (rate === 0 && (id !== "overall" || getCaseIssue(id, label, value, costs.itemWeightGrams, costs.itemVolumeLiters)))) continue;
    afterSalesRate += rate;
    const localCost = numberOrZero(value.localCostRMB) / orderItemCount;
    let line: PriceLine;
    if (value.handling === "manual") {
      const advertising = value.manualCostIncludesCpc === false ? costs.advertising : ZERO_LINE;
      line = { rate: advertising.rate, fixed: numberOrZero(value.manualLossRMB) / orderItemCount + advertising.fixed };
    } else if (id === "cancelled") {
      // 可继续销售的库存保留货值。这里只计已支出的广告费及手填的不可回收费用。
      line = { rate: costs.advertising.rate, fixed: costs.advertising.fixed + localCost };
    } else {
      const itemizedWhd = isItemizedWhd(value);
      const whd = itemizedWhd ? calculateWhdResale(value.whd, costs.rubPerCny, costs.itemWeightGrams, priceRMB * costs.rubPerCny, costs.itemVolumeLiters) : undefined;
      if (whd && share > 0) whdResales.push({ label, ...whd });
      const recovery = itemizedWhd
        ? whd?.fixedRecoveryRMB ?? 0
        : value.handling === "local-resale" && Number.isFinite(value.recoveryRMB) ? value.recoveryRMB! / orderItemCount : 0;
      const shipping = !itemizedWhd && value.retainShipping === false ? 0 : costs.shipping;
      const service = value.retainServiceFee === false ? ZERO_LINE : costs.logisticsService;
      const vat = costs.importVat ?? ZERO_LINE;
      const refundShare = Math.min(100, numberOrZero(value.importVatRefundPercent)) / 100;
      line = {
        rate: costs.advertising.rate + costs.importTax.rate + service.rate - vat.rate * refundShare - (whd?.recoveryRate ?? 0),
        fixed: costs.productAndPacking + localCost - recovery + shipping
          + costs.advertising.fixed + costs.importTax.fixed + service.fixed - vat.fixed * refundShare,
      };
    }
    loss.rate += share * line.rate;
    loss.fixed += share * line.fixed;
    caseLines.push({ id, label, share, line });
  }
  // 先合计百分点，再求补集，避免多个小数比例依次相减留下虚假成交额。
  const successShare = compareCurrencyAmount(afterSalesRate, 100) < 0 ? (100 - afterSalesRate) / 100 : 0;
  return { successShare, loss, whdResales, caseLines };
}

export function estimateAfterSales(settings: AfterSalesSettings, costs: LossInputs, priceRMB: number, signedProfit: number) {
  const { successShare, loss, whdResales, caseLines } = afterSalesLossLine(settings, costs, priceRMB);
  const expectedLoss = loss.rate * priceRMB + loss.fixed;
  const expectedRevenue = priceRMB * successShare;
  const netProfit = signedProfit * successShare - expectedLoss;
  const caseLosses = caseLines.map(({ id, label, share, line }) => {
    const lossPerOrder = line.rate * priceRMB + line.fixed;
    return { id, label, rate: share * 100, lossPerOrder, expectedLoss: share * lossPerOrder };
  });
  const overallLoss = caseLosses.find(({ id }) => id === "overall")?.lossPerOrder;
  const overallScenarios = overallLoss === undefined ? [] : getAfterSalesScenarioRates(settings).map((scenario) => {
    const rate = scenario.rate / 100;
    const expectedLoss = rate * overallLoss;
    const netProfit = (1 - rate) * signedProfit - expectedLoss;
    const expectedRevenue = (1 - rate) * priceRMB;
    return { ...scenario, expectedLoss, netProfit, profitMargin: expectedRevenue > 0 ? netProfit / expectedRevenue * 100 : 0 };
  });
  return { expectedLoss, expectedRevenue, netProfit, profitMargin: expectedRevenue > 0 ? netProfit / expectedRevenue * 100 : 0, whdResales,
    caseLosses, overallScenarios };
}

export function suggestAfterSalesLossRMB(costs: CalculationResult["costs"], cancelled: boolean, rubPerCny: number) {
  const scenario: AfterSalesCase = { rate: 100, handling: "estimate" };
  const settings: AfterSalesSettings = cancelled ? { mode: "detailed", cancelled: scenario } : { mode: "overall", overall: scenario };
  return afterSalesLossLine(settings, {
    rubPerCny,
    productAndPacking: costs.purchase + costs.domesticShipping + costs.packaging + (costs.fbpWarehouse ?? 0),
    shipping: costs.internationalShipping,
    advertising: { rate: 0, fixed: costs.cpcCost },
    importTax: { rate: 0, fixed: (costs.importVat ?? 0) + (costs.importDuty ?? 0) },
    logisticsService: { rate: 0, fixed: costs.oglServiceFee ?? 0 },
  }).loss.fixed;
}

export type AfterSalesEstimate = ReturnType<typeof estimateAfterSales>;
