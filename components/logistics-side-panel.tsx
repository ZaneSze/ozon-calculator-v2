"use client";

import { AlertCircle, Clock, PanelRightClose, Star, Truck, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogisticsCard } from "@/components/logistics-card";
import { WeightWithKg } from "@/components/weight-with-kg";
import { getLogisticsMode, OGL_RATE_DATE, OGL_SOURCE_URL } from "@/lib/ogl";
import type { CalculationInput, ShippingChannel, UnavailableShippingChannel } from "@/lib/types";

interface LogisticsSidePanelProps {
  shippingData: ShippingChannel[];
  availableChannels: ShippingChannel[];
  sortedAvailableChannels: ShippingChannel[];
  unavailableChannels: UnavailableShippingChannel[];
  sortedUnavailableChannels: UnavailableShippingChannel[];
  unavailableReasonSummary: Array<{ reason: string; count: number }>;
  selectedChannel: ShippingChannel | null;
  selectedBillingInfo: {
    mode: string;
    billingWeight: number;
    actualWeight: number;
    volumetricWeight: number;
    isVolumetric: boolean;
    divisor: number;
  } | null;
  channelCosts: Map<string, number>;
  channelBillingInfo: Map<string, {
    mode: string;
    billingWeight: number;
    actualWeight: number;
    volumetricWeight: number;
    isVolumetric: boolean;
    divisor: number;
  }>;
  oglServiceFee: number;
  input: CalculationInput;
  favoriteChannels: string[];
  sortMode: "cost" | "time" | "rating";
  showAllAvailable: boolean;
  showAllUnavailable: boolean;
  hasOfficialOglOrigin: boolean;
  hasImportedOgl: boolean;
  onSortModeChange: (mode: "cost" | "time" | "rating") => void;
  onToggleShowAllAvailable: () => void;
  onToggleShowAllUnavailable: () => void;
  onInputChange: (next: CalculationInput) => void;
  onSelectChannel: (channel: ShippingChannel) => void;
  onResetChannel: () => void;
  onCollapsePanel: () => void;
}

export function LogisticsSidePanel({
  shippingData,
  availableChannels,
  sortedAvailableChannels,
  unavailableChannels,
  sortedUnavailableChannels,
  unavailableReasonSummary,
  selectedChannel,
  selectedBillingInfo,
  channelCosts,
  channelBillingInfo,
  oglServiceFee,
  input,
  favoriteChannels,
  sortMode,
  showAllAvailable,
  showAllUnavailable,
  hasOfficialOglOrigin,
  hasImportedOgl,
  onSortModeChange,
  onToggleShowAllAvailable,
  onToggleShowAllUnavailable,
  onInputChange,
  onSelectChannel,
  onResetChannel,
  onCollapsePanel,
}: LogisticsSidePanelProps) {
  const logisticsMode = input.logisticsMode || "thirdParty";
  const providers = [...new Set(
    shippingData
      .filter((ch) => getLogisticsMode(ch) === logisticsMode)
      .map((ch) => ch.thirdParty)
      .filter(Boolean)
  )].sort();

  return (
    <div className="flex h-full flex-col gap-2.5">
      <div className="rounded-xl border-[1.5px] border-primary/35 bg-card p-3 shadow-panel">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
            <Truck className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>物流比选面板</span>
          </h3>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full border border-primary/25 bg-accent px-2 py-0.5 text-[10.5px] font-bold text-primary tabular-nums">
              可用 {availableChannels.length} / {availableChannels.length + unavailableChannels.length}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onCollapsePanel}
              className="gap-1"
              title="收起面板，恢复顶部 3 卡速选"
            >
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
              <span>收起</span>
            </Button>
          </div>
        </div>

        <div role="group" aria-label="物流类型" className="seg-tray mb-2 grid w-full grid-cols-2">
          {([
            { value: "thirdParty", label: "第三方物流" },
            { value: "OGL", label: "官方 OGL 物流" },
          ] as const).map((mode) => (
            <Button
              key={mode.value}
              type="button"
              variant="segmented"
              size="compact"
              className="w-full px-2 text-xs"
              data-active={logisticsMode === mode.value}
              aria-pressed={logisticsMode === mode.value}
              onClick={() => {
                onResetChannel();
                onInputChange({ ...input, logisticsMode: mode.value, designatedProviders: [] });
              }}
            >
              {mode.label}
            </Button>
          ))}
        </div>

        {logisticsMode === "OGL" && (
          <div className="mb-2 rounded-lg border border-primary/20 bg-accent p-2 text-xs leading-5 text-foreground">
            <p>费用 = 运输费（固定费 + 每克运费）+ 电子服务费（货值2%，每票15–200卢布）。Big / Premium Big计抛，其余按实重。</p>
            <p>
              {hasOfficialOglOrigin
                ? "当前使用从官网同步的费率。"
                : hasImportedOgl
                  ? "当前使用导入的费率。"
                  : `内置费率生效日：${OGL_RATE_DATE}。`}
              服务可用性以卖家账户为准。
            </p>
            <a href={OGL_SOURCE_URL} target="_blank" rel="noreferrer" className="font-semibold text-primary underline underline-offset-2">
              官方费用规则
            </a>
          </div>
        )}

        {/* 物流商多选筛选 */}
        <div className="flex w-full flex-wrap gap-1">
          <Button
            type="button"
            size="xs"
            variant={(input.designatedProviders || []).length === 0 ? "default" : "outline"}
            onClick={() => onInputChange({ ...input, designatedProviders: [] })}
          >
            全部
          </Button>
          {favoriteChannels.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant={(input.designatedProviders || []).includes("__favorites__") ? "default" : "outline"}
              onClick={() => {
                const current = input.designatedProviders || [];
                const next = current.includes("__favorites__")
                  ? current.filter((p) => p !== "__favorites__")
                  : [...current.filter((p) => p !== "__favorites__"), "__favorites__"];
                onInputChange({ ...input, designatedProviders: next });
              }}
            >
              <Star className="mr-1 h-3 w-3" />
              收藏
            </Button>
          )}
          {providers.map((provider) => {
            const active = (input.designatedProviders || []).includes(provider);
            return (
              <Button
                key={provider}
                type="button"
                size="xs"
                variant={active ? "default" : "outline"}
                onClick={() => {
                  const current = input.designatedProviders || [];
                  const next = active ? current.filter((p) => p !== provider) : [...current, provider];
                  onInputChange({ ...input, designatedProviders: next });
                }}
              >
                {provider}
              </Button>
            );
          })}
        </div>

        {/* 排序与货值口径 */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="seg-tray">
            {[
              { key: "cost" as const, label: "费用", icon: WalletCards },
              { key: "time" as const, label: "时效", icon: Clock },
              { key: "rating" as const, label: "评分", icon: Star },
            ].map(({ key, label, icon: Icon }) => (
              <Button
                key={key}
                type="button"
                size="xs"
                variant="segmented"
                data-active={sortMode === key}
                onClick={() => onSortModeChange(key)}
                className="gap-1"
              >
                <Icon className="h-3 w-3" />
                {label}
              </Button>
            ))}
          </div>
          <div className="seg-tray">
            {[
              { key: "RMB" as const, label: "¥货值" },
              { key: "RUB" as const, label: "₽货值" },
            ].map(({ key, label }) => (
              <Button
                key={key}
                type="button"
                size="xs"
                variant="segmented"
                data-active={input.valueLimitCurrency === key}
                onClick={() => onInputChange({ ...input, valueLimitCurrency: key })}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {selectedChannel && (
        <div className="relative overflow-hidden rounded-xl border-2 border-primary/50 bg-accent px-3 py-2 text-xs text-foreground shadow-panel">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-bold">
                <span className="rounded bg-card px-1.5 py-0.5 text-[10px] font-bold text-primary">当前计算物流</span>
                <span className="truncate">{selectedChannel.thirdParty || "Ozon"} / {selectedChannel.name}</span>
              </div>
              <div className="mt-1 truncate text-muted-foreground tabular-nums">
                物流总费 ¥{((channelCosts.get(selectedChannel.id) ?? 0) + oglServiceFee).toFixed(2)}
                <span className="mx-1">·</span>
                {selectedBillingInfo?.isVolumetric ? (
                  <span className="inline-flex items-center gap-1">
                    <span>计抛</span>
                    <WeightWithKg weightG={selectedBillingInfo.billingWeight} kgClassName="text-muted-foreground" />
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <span>实重</span>
                    <WeightWithKg weightG={selectedBillingInfo?.billingWeight || input.weight} kgClassName="text-muted-foreground" />
                  </span>
                )}
              </div>
            </div>
            <div className="shrink-0 rounded-md bg-primary px-2 py-1 text-[10px] font-bold text-primary-foreground">
              已选中
            </div>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 scrollbar-thin">
        {sortedAvailableChannels.slice(0, showAllAvailable ? undefined : 10).map((channel) => (
          <LogisticsCard
            key={channel.id}
            channel={channel}
            cost={channelCosts.get(channel.id) ?? 0}
            billing={channelBillingInfo.get(channel.id)}
            isSelected={selectedChannel?.id === channel.id}
            onClick={() => onSelectChannel(channel)}
            input={input}
          />
        ))}

        {availableChannels.length > 10 && (
          <Button type="button" variant="outline" size="compact" onClick={onToggleShowAllAvailable} className="w-full">
            {showAllAvailable ? "收起渠道" : `查看全部 ${availableChannels.length} 条可用渠道`}
          </Button>
        )}

        {unavailableChannels.length > 0 && (
          <div className="mt-2 rounded-xl border border-dashed border-border bg-secondary p-2.5">
            <div className="mb-2 flex flex-col gap-1.5 text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>不可用渠道 ({unavailableChannels.length})</span>
              </div>
              {!showAllUnavailable && unavailableReasonSummary.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {unavailableReasonSummary.map((item) => (
                    <span key={item.reason} className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                      {item.reason} {item.count}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {showAllUnavailable && (
              <div className="mb-2 space-y-2">
                {sortedUnavailableChannels.map((channel) => (
                  <div key={channel.id} className="rounded-lg border border-border bg-card p-2">
                    <div className="mb-1.5 truncate text-xs font-semibold text-foreground">
                      {channel.thirdParty} - {channel.name}
                    </div>
                    <div className="flex items-start gap-1.5 rounded border border-red-200 bg-red-50 p-1.5 text-[11px] text-red-700">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{channel.reason}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Button type="button" variant="outline" size="compact" onClick={onToggleShowAllUnavailable} className="w-full">
              {showAllUnavailable ? "收起不可用渠道" : `查看全部 ${unavailableChannels.length} 条不可用渠道`}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
