"use client";

import { Battery, CheckCircle2, Droplets, Ruler, Scale, Star, Timer } from "lucide-react";
import { ShippingChannel, CalculationInput } from "@/lib/types";
import { CalculationTrace } from "./mapping-debug-panel";
import { getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny } from "@/lib/currency";
import { calculateListingElectronicFee, getListingElectronicFeeMode, getListingPriceContext, usesBackendShippingValue } from "@/lib/listing-fees";
import { getShippingEdgeChecks, getShippingValueRange } from "@/lib/shipping-eligibility";
import { WeightWithKg } from "@/components/weight-with-kg";

interface LogisticsCardProps {
  channel: ShippingChannel;
  cost: number;
  billing: {
    mode: string;
    billingWeight: number;
    actualWeight: number;
    volumetricWeight: number;
    isVolumetric: boolean;
    divisor: number;
  } | undefined;
  isSelected: boolean;
  onClick: () => void;
  input: CalculationInput;
}

// 格式化函数
const fDim = (v: number | undefined | null): string => {
  if (v === undefined || v === null || v === Infinity || v >= 999999) return '未设限制';
  return `≤${v}cm`;
};

const fWeightLimit = (min: number | undefined | null, max: number | undefined | null) => {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-0.5">
      {hasRealLimitValue(min) ? <WeightWithKg weightG={min} /> : <span>无下限</span>}
      <span>-</span>
      {hasRealLimitValue(max) ? <WeightWithKg weightG={max} /> : <span>无上限</span>}
    </span>
  );
};

const hasRealLimitValue = (v: number | undefined | null): v is number => {
  return v !== undefined && v !== null && v !== Infinity && v < 999999;
};

const fPrice = (v: number | undefined | null, currency: "RMB" | "RUB"): string => {
  if (!hasRealLimitValue(v)) return "";
  return currency === "RMB" ? v.toFixed(2) : v.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
};

export function LogisticsCard({ channel, cost, billing, isSelected, onClick, input }: LogisticsCardProps) {
  // 🔴 核心逻辑：直接使用计算引擎的结果，不做本地判定
  const isVolMetric = billing?.isVolumetric ?? false;
  const volWeight = billing?.volumetricWeight || 0;
  
  // 🔴 安全防护：如果抛重异常（超过 50kg），强制关闭标签
  const safetyCheck = volWeight < 50000;  // 50kg 安全阀
  const showVolumetricLabel = isVolMetric && safetyCheck;
  
  const isAvailable = true; // 默认可用，拦截原因在 unavailable 列表展示
  
  // 🔴 关键修复：直接使用 varFeePerGram（每克运费），不转换
  const varFeePerGram = channel.varFeePerGram;
  
  // 从 billing 获取计费数据
  const settlementRate = getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer);
  const pricing = getListingPriceContext(getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer),
    settlementRate, input.listingFees, input.exchangeRate);
  const serviceFee = calculateListingElectronicFee(channel, pricing.backendPriceRUB, settlementRate);
  const feeMode = getListingElectronicFeeMode(channel);
  const showElectronicFee = feeMode === "official" || typeof feeMode === "object";
  const freightData = {
    total: cost + serviceFee,
    billingWeight: billing?.billingWeight || 0,
    formula: billing 
      ? (
        <span className="inline-flex flex-wrap items-center gap-1">
          <span>¥{channel.fixFee.toFixed(2)} + (</span>
          <WeightWithKg weightG={billing.billingWeight} />
          <span>× ¥{varFeePerGram.toFixed(4)}/g){showElectronicFee ? ` + 电子服务费 ¥${serviceFee.toFixed(2)}` : ""}</span>
        </span>
      )
      : '计算中...'
  };

  // 从 channel 提取 limits 数据（兼容新旧数据结构）
  const { currency: valueLimitCurrency, min: minPrice, max: maxPrice } = getShippingValueRange(channel, input.valueLimitCurrency || "RMB");
  const longestEdge = getShippingEdgeChecks(input.length, input.width, input.height, channel)[0]?.limit;
  const limits = {
    minWt: channel.minWeight || 0,
    maxWt: channel.maxWeight || Infinity,
    maxSide: longestEdge ?? Infinity,
    maxSum: channel.maxSumDimension || Infinity,
    minPrice,
    maxPrice,
    allowBattery: channel.batteryAllowed !== false,
    allowLiquid: channel.liquidAllowed !== false,
  };
  const valueSymbol = valueLimitCurrency === "RMB" ? "¥" : "₽";
  const minValueLabel = hasRealLimitValue(limits.minPrice)
    ? `${valueSymbol}${fPrice(limits.minPrice, valueLimitCurrency)}`
    : "无下限";
  const maxValueLabel = hasRealLimitValue(limits.maxPrice)
    ? `${valueSymbol}${fPrice(limits.maxPrice, valueLimitCurrency)}`
    : "无上限";

  return (
    <div 
      onClick={onClick}
      aria-pressed={isSelected}
      className={`relative mb-1.5 cursor-pointer overflow-hidden rounded-xl border-[1.5px] p-2.5 transition-all ${
        !isAvailable 
          ? 'border-border bg-secondary opacity-60'
          : isSelected 
            ? 'border-2 border-primary bg-accent/60 shadow-sm'
            : 'border-border bg-card hover:border-primary/50 hover:shadow-xs'
      }`}
    >
      {isSelected && (
        <div className="absolute inset-y-0 left-0 w-1 bg-primary" aria-hidden="true" />
      )}
      {/* 1. 顶部状态栏：时效 + 计抛强提醒 + Ozon 评级 */}
      <div className="mb-1.5 flex items-center justify-between gap-2 pl-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isSelected && (
            <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
              <CheckCircle2 className="h-3 w-3" />
              当前计算
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            <Timer className="h-3 w-3" />
            {channel.deliveryTimeMin > 0 ? `${channel.deliveryTimeMin}-${channel.deliveryTimeMax} 天` : "时效未提供"}
          </span>
          {showVolumetricLabel && isAvailable && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
              计抛
            </span>
          )}
          {/* Ozon 评级标签 */}
          {channel.ozonRating > 0 && (
            <div className="flex items-center gap-1 rounded border border-yellow-200 bg-yellow-50 px-2 py-0.5 text-[10px] font-semibold text-yellow-700">
              <Star className="h-3 w-3 fill-yellow-400 text-yellow-500" />
              {channel.ozonRating.toFixed(1)}
            </div>
          )}
        </div>
        <div className="text-xs text-muted-foreground font-medium">
          评分组: {channel.serviceTier || '-'}
        </div>
      </div>

      {/* 2. 标题与价格区 */}
      <div className="mb-1.5 flex items-start justify-between gap-3 pl-1">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-bold leading-tight text-foreground">
            {channel.name}
          </h3>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="rounded border border-border bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {channel.serviceLevel || '标准服务'}
            </span>
            <span className="text-[10px] text-muted-foreground">{channel.thirdParty || 'Ozon网络'}</span>
          </div>
        </div>
        <div className={`rounded-md px-2 py-1 text-right ${isSelected ? "bg-card ring-1 ring-border" : ""}`}>
          <div className="text-lg font-bold leading-5 tabular-nums text-primary">
            ¥ {freightData.total.toFixed(2)}
          </div>
          {isSelected && (
            <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold text-primary">
              <CheckCircle2 className="h-3 w-3" />
              已选中
            </div>
          )}
          {/* 原价仅在计抛时显示 */}
          {showVolumetricLabel && (
            <div className="text-[10px] text-muted-foreground line-through">
              按实重合计 ¥{((billing?.actualWeight || 0) * channel.varFeePerGram + channel.fixFee + serviceFee).toFixed(2)}
            </div>
          )}
        </div>
      </div>

      {showElectronicFee && <div className="mb-2 rounded-md bg-secondary px-2 py-1 text-xs text-muted-foreground">
        运输费 ¥{cost.toFixed(2)} + 电子服务费 ¥{serviceFee.toFixed(2)}
      </div>}
      {feeMode === "included" && <div className="mb-2 text-xs text-muted-foreground">运输报价已含电子服务费</div>}
      {/* 3. 特货属性横条 - 醒目对比 */}
      <div className="mb-1.5 grid grid-cols-2 gap-1 pl-1">
        <div className={`flex items-center justify-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
          limits.allowBattery 
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
            : 'bg-red-50 text-red-700 border-red-200'
        }`}>
          <Battery className="h-3 w-3" />
          {limits.allowBattery ? '可带电' : '禁带电'}
        </div>
        <div className={`flex items-center justify-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
          limits.allowLiquid 
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
            : 'bg-red-50 text-red-700 border-red-200'
        }`}>
          <Droplets className="h-3 w-3" />
          {limits.allowLiquid ? '可带液' : '禁带液'}
        </div>
      </div>

      {/* 4. 限制矩阵 */}
      <div className="ml-1 grid grid-cols-2 gap-1 rounded border border-border bg-secondary p-1.5">
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Scale className="h-3 w-3 opacity-70" /> <b className="text-foreground">{fWeightLimit(limits.minWt, limits.maxWt)}</b>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Ruler className="h-3 w-3 opacity-70" /> <b className="text-foreground">边{fDim(limits.maxSide)}</b>
        </div>
        <div className="text-[11px] text-muted-foreground">
          <span className="opacity-70">三边和:</span> <b className="text-foreground">{fDim(limits.maxSum)}</b>
        </div>
        <div className="text-[11px] text-muted-foreground">
          <span className="opacity-70">货值:</span>{" "}
          <b className="text-foreground">
            {minValueLabel}-{maxValueLabel}
          </b>
        </div>
      </div>

      {/* 5. 计费详情 (默认折叠) - 计费重醒目 - 带动画 */}
      <details className="group ml-1 mt-2">
        <summary className="text-[10px] cursor-pointer hover:text-primary list-none flex items-center gap-1 select-none font-medium">
          <span className="transition-transform duration-200 group-open:rotate-180">▼</span> 
          <span>查看计费详情 </span>
          <span className={`font-bold ${billing?.isVolumetric ? "text-[#EF4444]" : "text-foreground"}`}>
            <span className="inline-flex items-center gap-1">
              <span>(计费重:</span>
              <WeightWithKg weightG={freightData.billingWeight} kgClassName={billing?.isVolumetric ? "text-red-500/70" : "text-indigo-500/80"} />
              <span>)</span>
            </span>
          </span>
        </summary>
        <div className="mt-2 text-[11px] bg-amber-50/50 p-3 rounded border-2 border-amber-200 space-y-2">
          {/* 实重 */}
          <div className="flex justify-between">
            <span className="text-muted-foreground">实重:</span>
            <span className="font-medium"><WeightWithKg weightG={billing?.actualWeight || 0} /></span>
          </div>
          {/* 抛重 - 触发时醒目 */}
          <div className="flex justify-between">
            <span className="text-muted-foreground">抛重:</span>
            <span className={`font-bold ${billing?.isVolumetric ? "text-[#F59E0B] bg-amber-100 px-1.5 rounded" : ""}`}>
              <WeightWithKg weightG={billing?.volumetricWeight || 0} kgClassName={billing?.isVolumetric ? "text-amber-700/75" : undefined} />
              {billing?.isVolumetric && " ⚠️"}
            </span>
          </div>
          {/* 计费重 - 最醒目 */}
          <div className="flex justify-between font-bold pt-2 border-t-2 border-amber-300">
            <span>计费重:</span>
            <span className={`text-lg ${billing?.isVolumetric ? "text-red-700 bg-red-100 px-2 rounded" : "text-primary bg-accent px-2 rounded"}`}>
              <WeightWithKg weightG={billing?.billingWeight || 0} kgClassName={billing?.isVolumetric ? "text-red-500/70" : "text-indigo-500/75"} />
            </span>
          </div>
          {/* 计算公式 - 等宽字体 */}
          <div className="pt-2 border-t border-amber-200 text-[10px] font-mono bg-white/50 p-1.5 rounded">
            {freightData.formula}
          </div>
          
          {/* 计算轨迹 (Debug - dev only) */}
          {process.env.NODE_ENV === 'development' && (
          <CalculationTrace 
            channel={{
              name: channel.name,
              minWeight: channel.minWeight,
              maxWeight: channel.maxWeight,
              maxLength: channel.maxLength,
              maxSumDimension: channel.maxSumDimension,
              minValueRUB: channel.minValueRUB,
              maxValueRUB: channel.maxValueRUB,
              volumetricDivisor: channel.volumetricDivisor,
            }}
            input={{
              weight: input.weight,
              length: input.length,
              width: input.width,
              height: input.height,
              priceRUB: usesBackendShippingValue(channel) ? pricing.backendPriceRUB : pricing.salePriceRUB,
            }}
            interceptionReasons={[]}
            isAvailable={true}
          />
          )}
        </div>
      </details>

    </div>
  );
}
