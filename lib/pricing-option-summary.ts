import { compareCurrencyAmount } from "./currency";
import type { PricingOption, PricingRecommendations } from "./pricing-recommendations";

export type PricePosition = "below" | "equal" | "above";
export type PricingPreference = "balanced" | "price" | "margin";

export const PRICING_PREFERENCES: Record<PricingPreference, { label: string; rule: string }> = {
  balanced: { label: "综合推荐", rule: "在达标方案中，按售价 40%、利润率 40%、物流费 20% 综合评估。" },
  price: { label: "优先价格竞争力", rule: "在达标方案中，把售价最低的排在首位。同价时优先利润率较高的方案。" },
  margin: { label: "优先利润率", rule: "在达标方案中，把利润率最高的排在首位。利润率相同时优先售价较低的方案。" },
};

export interface PricingCard {
  option: PricingOption;
  title: string;
  recommended: boolean;
  current: boolean;
  lowestPrice: boolean;
  lowestShipping: boolean;
  highestMargin: boolean;
  competitor?: { position: PricePosition; difference: number };
}

function sameOption(a: PricingOption, b: PricingOption | null) {
  return b !== null && a.channelId === b.channelId && Math.abs(a.priceRMB - b.priceRMB) < 0.005;
}

export function summarizePricingOptions(recommendations: PricingRecommendations, competitorRMB?: number, preference: PricingPreference = "balanced"): PricingCard[] {
  const { recommended, keepLowerTier, higherTierTarget, current, pendingTax } = recommendations;
  if (pendingTax) return [];
  const candidates = [
    { option: recommended?.meetsTarget ? recommended : null, title: "最低达标价" },
    { option: keepLowerTier, title: keepLowerTier?.meetsTarget ? "保留低运费档" : "低运费档上限" },
    { option: higherTierTarget, title: "跳档后达标价" },
    { option: current, title: "当前售价" },
  ];
  const entries = candidates.flatMap(({ option, title }) => {
    if (!option) return [];
    return [{ option, title }];
  }).filter(({ option }, index, values) => values.findIndex((value) => sameOption(option, value.option)) === index);

  // 达标与未达标分别评价，避免未达标的极端价格改变首选方案。
  const getScore = (group: typeof entries) => {
    const normalized = (key: "priceRMB" | "profitMargin" | "shippingFee", higher: boolean) => {
      const values = group.map(({ option }) => option[key]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      return (option: PricingOption) => compareCurrencyAmount(min, max) === 0 ? 0.5
        : (higher ? option[key] - min : max - option[key]) / (max - min);
    };
    const price = normalized("priceRMB", false);
    const margin = normalized("profitMargin", true);
    const shipping = normalized("shippingFee", false);
    return (option: PricingOption) => price(option) * 0.4 + margin(option) * 0.4 + shipping(option) * 0.2;
  };
  const ranked = [true, false].flatMap((meetsTarget) => {
    const group = entries.filter(({ option }) => option.meetsTarget === meetsTarget);
    const score = getScore(group);
    return group.sort(({ option: a }, { option: b }) => {
      const price = compareCurrencyAmount(a.priceRMB, b.priceRMB);
      const margin = compareCurrencyAmount(b.profitMargin, a.profitMargin);
      if (preference === "price") return price || margin || a.shippingFee - b.shippingFee;
      if (preference === "margin") return margin || price || a.shippingFee - b.shippingFee;
      return compareCurrencyAmount(score(b), score(a)) || price || margin;
    });
  });
  const edge = (getValue: (option: PricingOption) => number, higher: boolean) => {
    const values = entries.map(({ option }) => getValue(option));
    const low = Math.min(...values);
    const high = Math.max(...values);
    return (value: number) => values.length > 1 && compareCurrencyAmount(low, high) !== 0
      && compareCurrencyAmount(value, higher ? high : low) === 0;
  };
  const lowestPrice = edge((option) => option.priceRMB, false);
  const lowestShipping = edge((option) => Math.round(option.shippingFee * 100), false);
  const highestMargin = edge((option) => Math.round(option.profitMargin * 100), true);
  const competitorCents = competitorRMB && Number.isFinite(competitorRMB) && competitorRMB > 0
    ? Math.round(competitorRMB * 100) : undefined;

  return ranked.map(({ option, title }, index) => {
    const difference = competitorCents === undefined ? undefined : Math.round(option.priceRMB * 100) - competitorCents;
    const competitor: PricingCard["competitor"] = difference === undefined ? undefined : {
      position: difference < 0 ? "below" : difference > 0 ? "above" : "equal",
      difference: Math.abs(difference) / 100,
    };
    return {
      option, title, competitor, recommended: index === 0 && option.meetsTarget, current: sameOption(option, current),
      lowestPrice: lowestPrice(option.priceRMB),
      lowestShipping: lowestShipping(Math.round(option.shippingFee * 100)),
      highestMargin: highestMargin(Math.round(option.profitMargin * 100)),
    };
  });
}

export function explainPricingChoice(preference: PricingPreference, options: PricingCard[]): string | undefined {
  const first = options[0];
  if (!first?.recommended) return undefined;
  const reasons = {
    price: "达到目标利润率，且在达标方案中售价最低。",
    margin: "达到目标，且在达标方案中利润率最高。",
    balanced: "达到目标利润率，综合售价、利润率和物流费后得分最高。",
  };
  const reason = options.filter(({ option }) => option.meetsTarget).length === 1
    ? "这是当前候选中唯一达到目标利润率的方案。"
    : reasons[preference];
  if (first.competitor?.position === "above") return `${reason}其售价高于录入竞品 ¥${first.competitor.difference.toFixed(2)}。`;
  return reason;
}
