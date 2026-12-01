import { compareCurrencyAmount } from "./currency";
import type { PricingOption, PricingRecommendations } from "./pricing-recommendations";

export type PricePosition = "below" | "equal" | "above";

interface PricingCard {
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

export function summarizePricingOptions(recommendations: PricingRecommendations, competitorRMB?: number): PricingCard[] {
  const { recommended, keepLowerTier, higherTierTarget, current, pendingTax } = recommendations;
  if (pendingTax) return [];
  const candidates = [
    { option: recommended?.meetsTarget ? recommended : null, title: "最低达标价", preferred: true },
    { option: keepLowerTier, title: keepLowerTier?.meetsTarget ? "保留低运费档" : "低运费档上限", preferred: false },
    { option: higherTierTarget, title: "跳档后达标价", preferred: false },
  ];
  const entries = candidates.flatMap(({ option, title, preferred }) => {
    if (!option) return [];
    return [{ option, title, preferred }];
  }).filter(({ option }, index, values) => values.findIndex((value) => sameOption(option, value.option)) === index);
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

  return entries.map(({ option, title, preferred }) => {
    const difference = competitorCents === undefined ? undefined : Math.round(option.priceRMB * 100) - competitorCents;
    const competitor: PricingCard["competitor"] = difference === undefined ? undefined : {
      position: difference < 0 ? "below" : difference > 0 ? "above" : "equal",
      difference: Math.abs(difference) / 100,
    };
    return {
      option, title, competitor, recommended: preferred, current: sameOption(option, current),
      lowestPrice: lowestPrice(option.priceRMB),
      lowestShipping: lowestShipping(Math.round(option.shippingFee * 100)),
      highestMargin: highestMargin(Math.round(option.profitMargin * 100)),
    };
  });
}
