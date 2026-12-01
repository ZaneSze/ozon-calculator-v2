import type { ValueLimitCurrency } from "./currency";
import { normalizeLimitValue } from "./logistics-parsing";
import type { ShippingChannel } from "./types";

export interface ShippingValueRange {
  currency: ValueLimitCurrency;
  min?: number;
  max?: number;
}

export function getShippingValueRange(channel: ShippingChannel, preferredCurrency: ValueLimitCurrency): ShippingValueRange {
  const byCurrency: Record<ValueLimitCurrency, ShippingValueRange> = {
    RMB: { currency: "RMB", min: normalizeLimitValue(channel.minValue), max: normalizeLimitValue(channel.maxValue) },
    RUB: { currency: "RUB", min: normalizeLimitValue(channel.minValueRUB), max: normalizeLimitValue(channel.maxValueRUB) },
  };
  const preferred = preferredCurrency === "RUB" ? byCurrency.RUB : byCurrency.RMB;
  const fallback = preferredCurrency === "RUB" ? byCurrency.RMB : byCurrency.RUB;
  if (preferred.min !== undefined || preferred.max !== undefined) return preferred;
  return fallback.min !== undefined || fallback.max !== undefined ? fallback : preferred;
}

export function getShippingEdgeChecks(length: number, width: number, height: number, channel: ShippingChannel) {
  const productEdges = [length, width, height]
    .map((edge) => Number.isFinite(edge) ? Math.max(0, edge) : 0)
    .sort((a, b) => b - a);
  const channelEdges = [channel.maxLength, channel.maxWidth, channel.maxHeight]
    .map(normalizeLimitValue)
    .filter((edge): edge is number => edge !== undefined)
    .sort((a, b) => b - a);
  const labels = ["最长边", "中间边", "最短边"];

  // 只有最长边限制时，仍须检查包裹的最长边。三边都有限额时按可旋转方式比较。
  const limits = channelEdges.length === 3 ? channelEdges : channelEdges.slice(0, 1);
  return limits.map((limit, index) => ({ label: labels[index], current: productEdges[index], limit }));
}
