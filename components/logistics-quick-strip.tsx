"use client";

import { AlertCircle, CheckCircle2, PanelRightOpen, Star, Timer, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny } from "@/lib/currency";
import { calculateListingElectronicFee, getListingPriceContext } from "@/lib/listing-fees";
import type { CalculationInput, ShippingChannel, UnavailableShippingChannel } from "@/lib/types";

interface LogisticsQuickStripProps {
  availableChannels: ShippingChannel[];
  unavailableChannels: UnavailableShippingChannel[];
  selectedChannel: ShippingChannel | null;
  channelCosts: Map<string, number>;
  channelBillingInfo: Map<string, { isVolumetric: boolean; billingWeight: number }>;
  input: CalculationInput;
  logisticsMode: "thirdParty" | "OGL";
  onModeChange: (mode: "thirdParty" | "OGL") => void;
  onSelectChannel: (channel: ShippingChannel) => void;
  onExpandPanel: () => void;
}

export function LogisticsQuickStrip({
  availableChannels,
  unavailableChannels,
  selectedChannel,
  channelCosts,
  channelBillingInfo,
  input,
  logisticsMode,
  onModeChange,
  onSelectChannel,
  onExpandPanel,
}: LogisticsQuickStripProps) {
  const riskRevenueRMB = getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer);
  const riskRubPerCny = getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer);
  const pricing = getListingPriceContext(riskRevenueRMB, riskRubPerCny, input.listingFees, input.exchangeRate);

  const serviceFeeById = new Map<string, number>();
  const totalFeeById = new Map<string, number>();
  for (const ch of availableChannels) {
    const cost = channelCosts.get(ch.id) ?? Infinity;
    const serviceFee = calculateListingElectronicFee(ch, pricing.backendPriceRUB, riskRubPerCny);
    serviceFeeById.set(ch.id, serviceFee);
    totalFeeById.set(ch.id, Number.isFinite(cost) ? cost + serviceFee : Infinity);
  }

  const topThree = availableChannels.slice(0, 3);
  const selectedInAvailable = selectedChannel
    ? availableChannels.some((ch) => ch.id === selectedChannel.id)
    : false;
  const selectedInTopThree = selectedChannel
    ? topThree.some((ch) => ch.id === selectedChannel.id)
    : false;
  const quickList = selectedChannel && selectedInAvailable && !selectedInTopThree
    ? [selectedChannel, ...availableChannels.filter((ch) => ch.id !== selectedChannel.id).slice(0, 2)]
    : topThree;

  const cheapestId = availableChannels.length > 0
    ? [...availableChannels].sort(
        (a, b) => (totalFeeById.get(a.id) ?? Infinity) - (totalFeeById.get(b.id) ?? Infinity)
      )[0]?.id
    : undefined;
  const fastestId = availableChannels.length > 1
    ? availableChannels.filter((channel) => Number.isFinite(channel.deliveryTime) && channel.deliveryTime > 0)
      .sort((a, b) => a.deliveryTime - b.deliveryTime)[0]?.id
    : undefined;

  return (
    <div className="rounded-xl border-[1.5px] border-primary/30 bg-gradient-to-b from-accent/65 to-card p-3 shadow-panel">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
            <Truck className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>物流渠道速选</span>
          </span>
          <div role="group" aria-label="快捷物流类型" className="seg-tray">
            {([
              { value: "thirdParty", label: "第三方物流" },
              { value: "OGL", label: "官方 OGL" },
            ] as const).map((mode) => (
              <Button
                key={mode.value}
                type="button"
                variant="segmented"
                size="xs"
                data-active={logisticsMode === mode.value}
                aria-pressed={logisticsMode === mode.value}
                onClick={() => onModeChange(mode.value)}
              >
                {mode.label}
              </Button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            可用 {availableChannels.length} / 总计 {availableChannels.length + unavailableChannels.length}
          </span>
        </div>

        <Button
          type="button"
          variant="default"
          size="compact"
          onClick={onExpandPanel}
          className="gap-1.5"
        >
          <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>展开完整物流面板 ({availableChannels.length + unavailableChannels.length})</span>
        </Button>
      </div>

      {quickList.length > 0 ? (
        <div className="grid gap-2 md:grid-cols-3">
          {quickList.map((channel) => {
            const isSelected = selectedChannel?.id === channel.id;
            const serviceFee = serviceFeeById.get(channel.id) ?? 0;
            const totalFee = totalFeeById.get(channel.id) ?? Infinity;
            const billing = channelBillingInfo.get(channel.id);
            const tag = isSelected
              ? "✓ 当前计算"
              : channel.id === cheapestId
                ? "最省钱"
                : channel.id === fastestId
                  ? "最快时效"
                  : "推荐";

            return (
              <div
                key={channel.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectChannel(channel)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectChannel(channel);
                  }
                }}
                aria-pressed={isSelected}
                className={`flex cursor-pointer flex-col justify-between gap-2 rounded-xl border-[1.5px] p-2.5 transition-all ${
                  isSelected
                    ? "border-2 border-primary bg-accent/65 shadow-sm"
                    : "border-border bg-card hover:border-primary/50 hover:shadow-xs"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                    isSelected
                      ? "bg-primary text-primary-foreground"
                      : tag === "最省钱"
                        ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border border-primary/25 bg-accent text-primary"
                  }`}>
                    {isSelected && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                    {tag}
                  </span>
                  <span className="text-base font-extrabold text-primary tabular-nums">{Number.isFinite(totalFee) ? `¥${totalFee.toFixed(2)}` : "费用待估"}</span>
                </div>

                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-foreground">{channel.thirdParty || "Ozon"} · {channel.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <span className="inline-flex items-center gap-0.5">
                      <Timer className="h-3 w-3" aria-hidden="true" />
                      {channel.deliveryTimeMin > 0 && channel.deliveryTimeMax >= channel.deliveryTimeMin
                        ? `${channel.deliveryTimeMin}-${channel.deliveryTimeMax}天`
                        : channel.deliveryTime > 0 ? `${channel.deliveryTime}天` : "时效待估"}
                    </span>
                    {channel.ozonRating > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" />
                        {channel.ozonRating.toFixed(1)}
                      </span>
                    )}
                    <span className={billing?.isVolumetric ? "font-semibold text-amber-700" : ""}>
                      {billing?.isVolumetric ? `计抛 ${billing.billingWeight}g` : `实重 ${billing?.billingWeight ?? input.weight}g`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-dashed border-border pt-1.5">
                  <span className="text-[10.5px] text-muted-foreground">
                    {serviceFee > 0 ? `含服务费 ¥${serviceFee.toFixed(2)}` : (channel.batteryAllowed !== false ? "可带电" : "禁带电")}
                  </span>
                  <span className={`rounded-md px-2 py-0.5 text-[10.5px] font-bold ${
                    isSelected ? "bg-primary/15 text-primary" : "border border-slate-300 bg-secondary text-foreground"
                  }`}>
                    {isSelected ? "已选用" : "切换选用"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" />
            当前筛选范围内暂无可用物流渠道（共 {unavailableChannels.length} 条被拦截）。
          </span>
          <Button type="button" variant="outline" size="xs" onClick={onExpandPanel}>
            展开查看拦截原因 →
          </Button>
        </div>
      )}
    </div>
  );
}
