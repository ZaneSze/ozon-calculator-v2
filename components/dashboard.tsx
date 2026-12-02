"use client";

import { useMemo, useState, useEffect, useCallback, type ReactNode } from "react";
import {
  AlertTriangle,
  Lightbulb,
  Package,
  CheckCircle2,
  Circle,
  Ban,
  Clock,
  Ruler,
  Weight,
  Zap,
  Search,
  Filter,
  Truck,
  X,
  Copy,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Slider } from "@/components/ui/slider";
import { CategoryCommission, CalculationResult, CalculationInput, ShippingChannel } from "@/lib/types";
import { calculateShippingCost } from "@/lib/data-hub-context";
import { getCommissionTiersForMode, calculatePriceQuote, calculateSettlementScenario, findBreakEvenSettlementRate, detectShippingDimensionLimits } from "@/lib/calculator";
import { PricingRecommendationPanel } from "@/components/pricing-recommendation-panel";
import type { PricingRecommendations } from "@/lib/pricing-recommendations";
import { PRICING_PREFERENCES, summarizePricingOptions, type PricingPreference } from "@/lib/pricing-option-summary";
import { calculateImportVat, importTaxPendingMessage, IMPORT_VAT_RATE } from "@/lib/import-vat";
import { cnyToRub, getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny, rubToCny } from "@/lib/currency";
import { calculateOzonPricing } from "@/lib/ozon-pricing";
import { isProfitMarginBelowThreshold } from "@/lib/profit-threshold";
import { WeightWithKg } from "@/components/weight-with-kg";
import {
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";

interface DashboardProps {
  result: CalculationResult;
  input: CalculationInput;
  // 🔹 竞品价格对比
  rivalPrice?: number;
  rivalCurrency?: 'RMB' | 'RUB';
  // 🔹 利润预警阈值 (null = 关闭)
  profitWarningThreshold?: number | null;
  shippingChannels: {
    available: ShippingChannel[];
    unavailable: (ShippingChannel & { reason: string })[];
  };
  allShippingChannels: ShippingChannel[];
  selectedChannel: ShippingChannel | null;
  onSelectChannel: (channel: ShippingChannel) => void;
  profitCurve: { priceRMB: number; priceRUB: number; profit: number | null; commissionRate: number | null }[];
  multiItemProfit: {
    profitPerItem: number;
    totalProfit: number;
    profitMargin: number;
    channelName: string;
  } | null;
  sixTierPricing: Array<{
    label: string;
    profitMargin: number;
    priceRMB: number;
    priceRUB: number;
    description: string;
    color: string;
    disabled: boolean;
    channelId?: string;
    netProfit?: number;
    realizedMargin?: number;
    error?: string;
  }>;
  pricingRecommendations: PricingRecommendations | null;
  pricingRecommendationIssue: string | null;
  // 用于汇率抗压滑块计算
  commission?: CategoryCommission;
  onCopyOzonPrice?: (label: string, value: string) => void;
  onApplyPrice?: (priceRMB: number, channelId?: string) => void;
}

function getFinanceTextClass(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "text-slate-700";
  }
  return value >= 0 ? "text-red-700" : "text-emerald-700";
}

function getFinancePanelClass(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "bg-slate-50 border border-slate-200";
  }
  return value >= 0 ? "bg-red-50/80 border border-red-200" : "bg-emerald-50/80 border border-emerald-200";
}

export function Dashboard({
  result,
  input,
  rivalPrice,
  rivalCurrency = 'RMB',
  profitWarningThreshold,
  shippingChannels,
  allShippingChannels,
  selectedChannel,
  onSelectChannel,
  profitCurve,
  multiItemProfit,
  sixTierPricing,
  pricingRecommendations,
  pricingRecommendationIssue,
  commission,
  onCopyOzonPrice,
  onApplyPrice,
}: DashboardProps) {
  const E = input.exchangeRate; // 名义汇率：1 CNY = X RUB
  const effectiveRubPerCny = useMemo(
    () => getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer),
    [input.exchangeRate, input.exchangeRateBuffer]
  );
  const effectiveTargetPriceRMB = useMemo(
    () => getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer),
    [input.exchangeRateBuffer, input.targetPriceRMB]
  );
  const [advisorExpanded, setAdvisorExpanded] = useState(true);
  const [chartsExpanded, setChartsExpanded] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("dashboard-charts-expanded");
      if (saved === "true") setChartsExpanded(true);
    } catch { /* 忽略 */ }
  }, []);

  useEffect(() => {
    localStorage.setItem("dashboard-charts-expanded", String(chartsExpanded));
  }, [chartsExpanded]);
  const [pendingSelectedTier, setPendingSelectedTier] = useState<{ index: number; priceRMB: number } | null>(null);

  // ====== 客户端渲染标记 ======
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);
  
  // 🔹 防御性数值格式化函数
  const safeNumber = (value: number | undefined | null, fallback: string = "—"): string => {
    if (value === undefined || value === null || isNaN(value) || !isFinite(value)) {
      return fallback;
    }
    return value.toFixed(2);
  };
  
  const safePercent = (value: number | undefined | null, fallback: string = "—"): string => {
    if (value === undefined || value === null || isNaN(value) || !isFinite(value)) {
      return fallback;
    }
    return `${value.toFixed(1)}%`;
  };
  
  const safeCurrency = (value: number | undefined | null, currency: string = "¥"): string => {
    if (value === undefined || value === null || isNaN(value) || !isFinite(value)) {
      return "—";
    }
    return `${currency}${value.toFixed(2)}`;
  };
  
  // ====== 汇率抗压滑块状态 ======
  const [customDropPercent, setCustomDropPercent] = useState(0);
  
  const settlementInput = useMemo(() => ({
    ...input,
    targetPriceRMB: effectiveTargetPriceRMB,
    exchangeRate: effectiveRubPerCny,
    quoteExchangeRate: input.exchangeRate,
  }), [effectiveRubPerCny, effectiveTargetPriceRMB, input]);
  const [pricingPreference, setPricingPreference] = useState<PricingPreference>("balanced");
  const [breakdownBasis, setBreakdownBasis] = useState<"sale" | "settlement">("settlement");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ozon-pricing-preference");
      if (saved === "price" || saved === "margin" || saved === "balanced") setPricingPreference(saved);
      if (localStorage.getItem("ozon-cost-breakdown-basis") === "sale") setBreakdownBasis("sale");
    } catch { /* 存储不可用时使用默认推荐策略。 */ }
  }, []);
  const changePricingPreference = (preference: PricingPreference) => {
    setPricingPreference(preference);
    try { localStorage.setItem("ozon-pricing-preference", preference); } catch { /* 仍可在当前页面切换。 */ }
  };
  const changeBreakdownBasis = (basis: "sale" | "settlement") => {
    setBreakdownBasis(basis);
    try { localStorage.setItem("ozon-cost-breakdown-basis", basis); } catch { /* 当前页面仍可切换。 */ }
  };
  const competitorRMB = rivalCurrency === "RUB" ? rubToCny(rivalPrice ?? 0, input.exchangeRate) : rivalPrice;
  const pricingOptions = useMemo(() => pricingRecommendations
    ? summarizePricingOptions(pricingRecommendations, competitorRMB, pricingPreference)
    : [], [pricingRecommendations, competitorRMB, pricingPreference]);
  const preferredPricingOption = pricingOptions.find((entry) => entry.recommended)?.option;
  const saleBreakdown = useMemo(() => breakdownBasis === "sale"
    ? calculatePriceQuote(input, commission, selectedChannel)
    : null, [breakdownBasis, input, commission, selectedChannel]);
  const breakdownAmount = saleBreakdown?.priceRMB ?? effectiveTargetPriceRMB;
  const breakdownCosts = saleBreakdown?.costs ?? result.costs;
  const breakdownTaxes = saleBreakdown?.taxes ?? result.taxes;
  const breakdownProfit = saleBreakdown?.netProfit ?? result.netProfit;
  const breakdownLabel = breakdownBasis === "sale" ? "售价" : "预计回款";
  const importVat = saleBreakdown?.importVat ?? calculateImportVat(settlementInput, effectiveTargetPriceRMB);
  const importVatPercent = breakdownAmount > 0 ? importVat.amount / breakdownAmount * 100 : 0;
  const importVatRate = (IMPORT_VAT_RATE * 100).toFixed(0);

  const calculateExchangeScenario = useCallback((worsenPercent: number) => ({
    worsenPercent,
    ...calculateSettlementScenario(settlementInput, commission, selectedChannel, effectiveRubPerCny * (1 + worsenPercent / 100)),
  }), [commission, effectiveRubPerCny, selectedChannel, settlementInput]);

  // ====== 搜索与筛选状态 ======
  const [searchTerm, setSearchTerm] = useState("");
  const [filterServiceLevel, setFilterServiceLevel] = useState<string>("all");
  const activeCommissionTiers = commission ? getCommissionTiersForMode(commission, input.fulfillmentMode || "RFBS") : [];
  const inactiveCommissionMode = (input.fulfillmentMode || "RFBS") === "RFBS" ? "FBP" : "RFBS";
  const inactiveCommissionTiers = commission ? getCommissionTiersForMode(commission, inactiveCommissionMode) : [];

  // 提取所有唯一的服务等级
  const allServiceLevels = useMemo(() => {
    const levels = new Set<string>();
    allShippingChannels.forEach((ch) => {
      if (ch.serviceLevel) levels.add(ch.serviceLevel);
    });
    return Array.from(levels).sort();
  }, [allShippingChannels]);

  // 成本结构环形图数据
  const costChartData = useMemo(() => {
    const data = [
      { name: "采购+头程+包装", value: result.costs.purchase + result.costs.domesticShipping + result.costs.packaging },
      { name: "跨境运费", value: result.costs.internationalShipping },
      { name: "OGL电子服务费", value: result.costs.oglServiceFee || 0 },
      { name: "进口增值税", value: result.costs.importVat || 0 },
      { name: "卖家承担关税", value: result.costs.importDuty || 0 },
      { name: "平台佣金", value: result.costs.commission },
      { name: "提现手续费", value: result.costs.withdrawalFee },
      { name: "支付手续费", value: result.costs.paymentFee },
      { name: "星星计划", value: result.costs.starPlanFee || 0 },
      { name: "Ozon Premium", value: result.costs.ozonPremiumFee || 0 },
      { name: "广告支出", value: result.costs.cpaCost + result.costs.cpcCost },
      { name: "退货损耗", value: result.costs.returnCost },
      ...(result.taxes?.enabled
        ? [
            { name: "增值税估算", value: result.taxes.vatPayable },
            { name: "企业所得税", value: result.taxes.corporateTax },
          ]
        : []),
    ].filter((d) => d.value > 0);
    
    // 🔹 计算总成本验证
    const chartTotal = data.reduce((sum, item) => sum + item.value, 0);
    const costTotal = result.costs.total;
    
    return data;
  }, [result.costs, result.taxes]);

  const calculateProductShippingCost = useCallback((channel: ShippingChannel) => {
    return calculateShippingCost(channel, input.weight, input.length, input.width, input.height, input.weight);
  }, [input.height, input.length, input.weight, input.width]);

  // 运费对比柱状图数据（前5名最便宜渠道）
  const shippingChartData = useMemo(() => {
    return shippingChannels.available.slice(0, 5).map((ch) => {
      const cost = calculateProductShippingCost(ch);
      return { name: ch.name.length > 10 ? ch.name.slice(0, 10) + "…" : ch.name, cost: parseFloat(cost.toFixed(2)), days: ch.deliveryTime };
    });
  }, [calculateProductShippingCost, shippingChannels.available]);

  // 不可用渠道的ID集合
  const unavailableIds = useMemo(() => {
    return new Set(shippingChannels.unavailable.map((c) => c.id));
  }, [shippingChannels.unavailable]);

  // 不可用原因映射
  const unavailableReasons = useMemo(() => {
    const map = new Map<string, string>();
    shippingChannels.unavailable.forEach((c) => {
      map.set(c.id, c.reason);
    });
    return map;
  }, [shippingChannels.unavailable]);

  // 最快时效渠道
  const fastestChannelId = useMemo(() => {
    if (shippingChannels.available.length === 0) return null;
    return shippingChannels.available.reduce(
      (min, c) => (c.deliveryTime < min.deliveryTime ? c : min),
      shippingChannels.available[0]
    ).id;
  }, [shippingChannels.available]);

  // 最便宜渠道
  const cheapestChannelId = useMemo(() => {
    if (shippingChannels.available.length === 0) return null;
    return shippingChannels.available[0].id;
  }, [shippingChannels.available]);

  // 双重排序逻辑：可用渠道在前（按价格），不可用渠道在后（按名称）
  const sortedChannels = useMemo(() => {
    // 可用渠道：按运费从低到高排序
    const availableSorted = [...shippingChannels.available].sort((a, b) => {
      const costA = calculateProductShippingCost(a);
      const costB = calculateProductShippingCost(b);
      return costA - costB;
    });

    // 不可用渠道：按名称排序
    const unavailableSorted = [...shippingChannels.unavailable].sort((a, b) => 
      a.name.localeCompare(b.name, 'zh-CN')
    );

    return { available: availableSorted, unavailable: unavailableSorted };
  }, [calculateProductShippingCost, shippingChannels.available, shippingChannels.unavailable]);

  // ====== 搜索与筛选逻辑（结合排序） ======
  const filteredChannels = useMemo(() => {
    const matchesSearch = (channel: ShippingChannel) => {
      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase();
      return (
        channel.name?.toLowerCase().includes(term) ||
        channel.thirdParty?.toLowerCase().includes(term) ||
        channel.serviceLevel?.toLowerCase().includes(term) ||
        channel.serviceTier?.toLowerCase().includes(term)
      );
    };

    const matchesFilter = (channel: ShippingChannel) => {
      if (filterServiceLevel === "all") return true;
      return channel.serviceLevel === filterServiceLevel;
    };

    // 过滤可用渠道
    const availableFiltered = sortedChannels.available.filter(
      (ch) => matchesSearch(ch) && matchesFilter(ch)
    );

    // 过滤不可用渠道
    const unavailableFiltered = sortedChannels.unavailable.filter(
      (ch) => matchesSearch(ch) && matchesFilter(ch)
    );

    return { available: availableFiltered, unavailable: unavailableFiltered };
  }, [sortedChannels, searchTerm, filterServiceLevel]);

  // 利润为正/负的颜色
  const isProfit = result.netProfit >= 0;

  // 将 RMB 阶梯定价转为显示
  const formatPrice = (rmb: number) => {
    if (!rmb || rmb === Infinity) return "—";
    return `¥${rmb.toFixed(2)}`;
  };

  const formatPriceWithRUB = (rmb: number) => {
    if (!rmb || rmb === Infinity) return "—";
    const rub = E > 0 ? rmb * E : 0;
    return `¥${rmb.toFixed(2)} (≈${Math.ceil(rub)} ₽)`;
  };

  // 计算利润率：利润率 = (售价 - 总成本) / 售价 × 100%
  const calcProfitMargin = (priceRMB: number) => {
    if (!priceRMB || priceRMB === Infinity || priceRMB === 0) return null;
    const margin = ((priceRMB - result.costs.total) / priceRMB) * 100;
    return margin;
  };

  const advisorActions = useMemo(() => {
    const actions: Array<{
      title: string;
      reason: ReactNode;
      impact: ReactNode;
      tone: "red" | "amber" | "green" | "blue";
    }> = [];

    const targetMargin = profitWarningThreshold ?? 15;
    if (result.netProfit < 0 || isProfitMarginBelowThreshold(result.profitMargin, targetMargin)) {
      const gap = Math.max(0, targetMargin - result.profitMargin);
      const suggestedTier = sixTierPricing.find((tier) => !tier.disabled && tier.profitMargin >= targetMargin);
      actions.push({
        title: suggestedTier ? `售价调至 ¥${suggestedTier.priceRMB.toFixed(2)}` : "提高售价或降低固定成本",
        reason: result.netProfit < 0 ? "当前单件为亏损状态" : `当前利润率低于 ${targetMargin}% 经营阈值`,
        impact: suggestedTier ? `目标 ${suggestedTier.label}，预计利润率 ${suggestedTier.profitMargin}%` : `利润率缺口约 ${gap.toFixed(1)} 个点`,
        tone: result.netProfit < 0 ? "red" : "amber",
      });
    }

    if (shippingChannels.available.length === 0) {
      actions.push({
        title: "先修复物流可发性",
        reason: `当前 ${shippingChannels.unavailable.length} 条渠道均被拦截`,
        impact: "查看顶部诊断，按货值/重量/尺寸/属性逐项排查",
        tone: "red",
      });
    } else if (result.isVolumetric) {
      actions.push({
        title: "优化包装尺寸",
        reason: (
          <span className="inline-flex flex-wrap items-center gap-1">
            <span>计费重</span>
            <WeightWithKg weightG={result.chargeableWeight} kgClassName="text-amber-700/75" />
            <span>高于实重</span>
            <WeightWithKg weightG={input.weight} />
          </span>
        ),
        impact: (
          <span className="inline-flex flex-wrap items-center gap-1">
            <span>抛重约</span>
            <WeightWithKg weightG={result.volumetricWeight} kgClassName="text-amber-700/75" />
            <span>，优先压缩长宽高</span>
          </span>
        ),
        tone: "amber",
      });
    }

    if (result.adRiskControl?.isOverBudget) {
      actions.push({
        title: "降低广告出价或关闭广告",
        reason: `当前 ACOS ${result.adRiskControl.currentACOS.toFixed(1)}% 超过保本 ${result.adRiskControl.breakEvenACOS.toFixed(1)}%`,
        impact: "先恢复单件毛利，再重新测试 CPA/CPC",
        tone: "red",
      });
    }

    const tenPercentWorse = calculateExchangeScenario(10);
    if (tenPercentWorse.profit < 0) {
      actions.push({
        title: "增加汇率安全缓冲",
        reason: "回款汇率恶化 10% 后利润转负",
        impact: `10% 压力利润 ¥${tenPercentWorse.profit.toFixed(2)}`,
        tone: "amber",
      });
    }

    if (selectedChannel && shippingChannels.available.length > 1) {
      const cheaper = shippingChannels.available
        .map((channel) => ({ channel, cost: calculateProductShippingCost(channel) }))
        .filter((item) => item.channel.id !== selectedChannel.id)
        .sort((a, b) => a.cost - b.cost)[0];
      const currentCost = calculateProductShippingCost(selectedChannel);
      if (cheaper && cheaper.cost + 0.5 < currentCost) {
        actions.push({
          title: `换到 ${cheaper.channel.thirdParty || cheaper.channel.name}`,
          reason: "存在更低运费的可用渠道",
          impact: `预计每单节省 ¥${(currentCost - cheaper.cost).toFixed(2)}`,
          tone: "blue",
        });
      }
    }

    if (result.taxes?.enabled) {
      const taxBurden = result.taxes.vatPayable + result.taxes.corporateTax;
      if (taxBurden > 0) {
        actions.push({
          title: "税务成本已含入净利",
          reason: `增值税 ¥${result.taxes.vatPayable.toFixed(2)} + 所得税 ¥${result.taxes.corporateTax.toFixed(2)}`,
          impact: `已扣税 ¥${taxBurden.toFixed(2)}`,
          tone: result.netProfit >= 0 ? "blue" : "red",
        });
      }
    }

    if (actions.length === 0) {
      actions.push({
        title: "当前参数可进入下一步",
        reason: "利润、物流和广告风险未触发严重预警",
        impact: "可继续做竞品价格或批量 SKU 对比",
        tone: "green",
      });
    }

    return actions.slice(0, 4);
  }, [calculateExchangeScenario, calculateProductShippingCost, input.weight, profitWarningThreshold, result, selectedChannel, shippingChannels, sixTierPricing]);

  const verdict = result.netProfit < 0
    ? { label: "不建议上架", className: "bg-red-50 text-red-700 border-red-200" }
    : shippingChannels.available.length === 0
      ? { label: "物流不可发", className: "bg-red-50 text-red-700 border-red-200" }
      : isProfitMarginBelowThreshold(result.profitMargin, profitWarningThreshold ?? 10)
        ? { label: "谨慎测试", className: "bg-amber-50 text-amber-700 border-amber-200" }
        : { label: "可进入测试", className: "bg-emerald-50 text-emerald-700 border-emerald-200" };

  const recommendedTierIndex = useMemo(() => {
    const direct = sixTierPricing.findIndex((tier) => !tier.disabled && (tier.label.includes("常规") || tier.label.includes("推荐")));
    if (direct >= 0) return direct;
    const fallback = sixTierPricing.findIndex((tier) => !tier.disabled && tier.profitMargin >= 20);
    return fallback >= 0 ? fallback : Math.max(0, Math.min(2, sixTierPricing.length - 1));
  }, [sixTierPricing]);

  const selectedTierIndex = useMemo(() => {
    return sixTierPricing.findIndex((tier) => !tier.disabled && Math.abs(tier.priceRMB - input.targetPriceRMB) <= 0.01);
  }, [input.targetPriceRMB, sixTierPricing]);

  useEffect(() => {
    if (!pendingSelectedTier) return;
    const pendingTier = sixTierPricing[pendingSelectedTier.index];
    if (!pendingTier || Math.abs(pendingSelectedTier.priceRMB - input.targetPriceRMB) <= 0.01) {
      setPendingSelectedTier(null);
    }
  }, [input.targetPriceRMB, pendingSelectedTier, sixTierPricing]);

  const displaySelectedTierIndex = pendingSelectedTier?.index ?? selectedTierIndex;

  const applyTierPrice = useCallback((index: number, priceRMB: number, channelId?: string) => {
    setPendingSelectedTier({ index, priceRMB });
    onApplyPrice?.(priceRMB, channelId);
  }, [onApplyPrice]);

  const selectedShippingName = selectedChannel?.thirdParty || selectedChannel?.name || shippingChannels.available[0]?.thirdParty || shippingChannels.available[0]?.name || "暂无可用物流";
  const targetMarginFloor = Math.max(0, profitWarningThreshold ?? 0);
  const targetProfitFloor = effectiveTargetPriceRMB > 0 ? effectiveTargetPriceRMB * (targetMarginFloor / 100) : 0;
  const currentAdCost = result.costs.cpaCost + result.costs.cpcCost;
  const breakEvenAdCost = result.adRiskControl
    ? effectiveTargetPriceRMB * result.adRiskControl.breakEvenACOS / 100
    : Math.max(0, result.netProfit + currentAdCost);
  const breakEvenAcosLimit = effectiveTargetPriceRMB > 0
    ? (result.adRiskControl?.breakEvenACOS ?? (breakEvenAdCost / effectiveTargetPriceRMB) * 100)
    : 0;
  const targetProfitAdRoom = result.netProfit - targetProfitFloor;
  const testAcosLimit = Math.max(0, breakEvenAcosLimit * 0.7);
  const isBelowTargetProfitAfterAds = !result.adRiskControl?.isOverBudget && targetProfitAdRoom < 0;

  const costSegments = useMemo(() => {
    if (breakdownAmount <= 0) return [];
    const baseItems = [
      { label: "采购成本", value: breakdownCosts.purchase + breakdownCosts.domesticShipping + breakdownCosts.packaging, color: "#5B5CF6" },
      { label: "物流运输费", value: breakdownCosts.internationalShipping, color: "#F59E0B" },
      { label: "OGL电子服务费", value: breakdownCosts.oglServiceFee || 0, color: "#2563EB" },
      { label: "进口增值税", value: breakdownCosts.importVat || 0, color: "#7C3E84" },
      { label: "卖家承担关税", value: breakdownCosts.importDuty || 0, color: "#B45309" },
      { label: "其他增值税", value: breakdownTaxes?.vatPayable || 0, color: "#9D174D" },
      { label: "企业所得税", value: breakdownTaxes?.corporateTax || 0, color: "#64748B" },
      { label: "平台佣金", value: breakdownCosts.commission, color: "#10B981" },
      { label: "支付手续费", value: breakdownCosts.paymentFee, color: "#8B5CF6" },
      { label: "星星计划", value: breakdownCosts.starPlanFee || 0, color: "#EC4899" },
      { label: "Ozon Premium", value: breakdownCosts.ozonPremiumFee || 0, color: "#0EA5E9" },
      { label: "提现手续费", value: breakdownCosts.withdrawalFee, color: "#06B6D4" },
      { label: "退损预估", value: breakdownCosts.returnCost, color: "#F97316" },
      { label: "广告费用", value: breakdownCosts.cpaCost + breakdownCosts.cpcCost, color: "#3B82F6" },
    ].filter((item) => item.value > 0);
    const items = baseItems.map((item) => ({ ...item, percent: (item.value / breakdownAmount) * 100 }));
    if (breakdownProfit > 0) {
      items.push({ label: "净利润", value: breakdownProfit, color: "#EF4444", percent: (breakdownProfit / breakdownAmount) * 100 });
    }
    return items;
  }, [breakdownAmount, breakdownCosts, breakdownProfit, breakdownTaxes]);

  const sensitivityData = useMemo(() => {
    return [-15, -10, -5, 0, 5, 10, 15].map((percent) => {
      const scenario = calculateExchangeScenario(percent);
      return {
        label: percent === 0 ? "当前" : `${percent > 0 ? "+" : ""}${percent}%`,
        value: scenario.profit,
        rate: scenario.exchangeRate,
        priceRMB: scenario.priceRMB,
      };
    });
  }, [calculateExchangeScenario]);

  const exchangeRiskRows = useMemo(() => {
    return [5, 10, 15].map((percent) => calculateExchangeScenario(percent));
  }, [calculateExchangeScenario]);

  const manualExchangeScenario = useMemo(() => {
    return calculateExchangeScenario(customDropPercent);
  }, [calculateExchangeScenario, customDropPercent]);

  const breakEvenExchangeRate = useMemo(
    () => findBreakEvenSettlementRate(settlementInput, commission, selectedChannel),
    [commission, selectedChannel, settlementInput]
  );

  const adImpactRows = useMemo(() => [5, 10, 15].map((acos) => {
    const quote = calculatePriceQuote({
      ...settlementInput,
      cpaEnabled: false,
      cpcEnabled: true,
      cpcBillingMode: "salesPercent",
      cpcSalesPercent: acos,
    }, commission, selectedChannel);
    return { acos, adCost: quote.costs.cpcCost, profit: quote.netProfit, margin: quote.profitMargin };
  }), [commission, selectedChannel, settlementInput]);

  return (
    <div className="space-y-3 pr-1">
      <Card className="border-slate-200 shadow-none">
        <CardHeader className="px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base font-black text-slate-800">核心财务指标</CardTitle>
            <span className={`rounded-md border px-2 py-1 text-xs font-black ${verdict.className}`}>{verdict.label}</span>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 px-4 pb-4">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-foreground">{breakdownLabel}构成占比</span>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="构成占比口径">
                <Button type="button" size="xs" variant="segmented" aria-pressed={breakdownBasis === "sale"}
                  data-active={breakdownBasis === "sale"} onClick={() => changeBreakdownBasis("sale")}>售价口径</Button>
                <Button type="button" size="xs" variant="segmented" aria-pressed={breakdownBasis === "settlement"}
                  data-active={breakdownBasis === "settlement"} onClick={() => changeBreakdownBasis("settlement")}>预计回款口径</Button>
                <TooltipProvider delayDuration={150} disableHoverableContent>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button type="button" variant="outline" size="iconXs" className="h-6 w-6 rounded-full"
                        aria-label="构成占比口径说明">?</Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-[min(18rem,calc(100vw-2rem))] space-y-1 text-xs leading-relaxed">
                      <p><strong>售价口径：</strong>以目标售价为分母，成本和净利按当前汇率测算。</p>
                      <p><strong>预计回款口径：</strong>卢布售价保持不变，成本和净利按加入汇率缓冲后的汇率测算，以扣费用前的预计回款为分母。</p>
                      <p>汇率缓冲为 0% 时，两种口径相同。</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            </div>
            <div className="flex h-14 overflow-hidden rounded-lg bg-slate-100">
              {costSegments.map((segment) => (
                <div
                  key={segment.label}
                  className="flex items-center justify-center text-[11px] font-black text-white transition-all duration-150 hover:brightness-110 hover:scale-y-[1.04] hover:shadow-lg relative"
                  style={{ width: `${segment.percent}%`, backgroundColor: segment.color, zIndex: segment.label === "净利润" ? 1 : 0 }}
                  title={`${segment.label} ${segment.percent.toFixed(1)}%`}
                >
                  {segment.percent >= 8 ? `${segment.percent.toFixed(1)}%` : ""}
                </div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {costSegments.map((segment) => (
                <div key={segment.label} className="flex items-center gap-2 text-[11px] text-slate-600">
                  <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: segment.color }} />
                  <span className="truncate">{segment.label}</span>
                  <b className="ml-auto whitespace-nowrap">¥{segment.value.toFixed(2)}<span className="text-[10px] text-slate-400"> ({segment.percent.toFixed(segment.label === "进口增值税" ? 2 : 1)}%)</span></b>
                </div>
              ))}
            </div>
            <div className="mt-4 inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-secondary px-3 py-2 text-xs">
              <span className="text-muted-foreground">{breakdownLabel}：<b className="text-foreground">¥{breakdownAmount.toFixed(2)}</b></span>
              <span className="text-muted-foreground">总成本：<b className="text-foreground">¥{breakdownCosts.total.toFixed(2)}</b></span>
              <span className="text-muted-foreground">净利润：<b className={getFinanceTextClass(breakdownProfit)}>¥{breakdownProfit.toFixed(2)}</b></span>
            </div>
            {!selectedChannel && <p className="mt-1 text-xs text-amber-800">暂无可发物流，当前利润为未计运费的估算。</p>}
            {importTaxPendingMessage(importVat.basis) &&
              <p className="mt-1 text-xs text-amber-800">当前利润暂未扣除进口税费。{importTaxPendingMessage(importVat.basis)}</p>}
            {input.multiItemCount > 1 && (
              <div className="mt-2 rounded-md border bg-secondary px-2 py-1 text-xs">
                {multiItemProfit ? (
                  <>
                    <p>{input.multiItemCount} 件装 · {multiItemProfit.channelName} · 整单净利 <b>¥{multiItemProfit.totalProfit.toFixed(2)}</b> · 单件净利 ¥{multiItemProfit.profitPerItem.toFixed(2)}</p>
                    <p className="text-muted-foreground">按预计回款测算。体积重按单件乘件数估算，请核对打包后的外部尺寸。</p>
                  </>
                ) : <p className="text-amber-800">暂无符合整单货值和重量的渠道，无法估算多件装利润。</p>}
              </div>
            )}
            {breakdownProfit < 0 && (
              <div className="mt-1 text-[11px] text-emerald-600 font-medium">
                ⚠ 当前{breakdownLabel}低于总成本，亏损 ¥{Math.abs(breakdownProfit).toFixed(2)}。色条按总成本缩放。
              </div>
            )}
            {importVat.amount > 0 && (
              <p aria-label="进口增值税占比说明" className="mt-2 rounded-md border border-border bg-secondary p-2 text-xs leading-relaxed text-muted-foreground">
                <strong className="text-foreground">进口 VAT 税率 {importVatRate}%，占{breakdownLabel} {importVatPercent.toFixed(2)}%。</strong>
                {importVat.basis === "gross"
                  ? `含税${breakdownLabel} ¥${breakdownAmount.toFixed(2)} × 22 ÷ 122 = ¥${importVat.amount.toFixed(2)}。`
                  : `税额按（申报货值 + 应付进口关税）× ${importVatRate}% 估算，计税基础 ¥${importVat.taxableBaseRMB.toFixed(2)}，税额 ¥${importVat.amount.toFixed(2)}。`}
              </p>
            )}
            {importVat.dutyRMB > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                估算关税 ¥{importVat.dutyRMB.toFixed(2)}。{input.importVat?.dutyPayer === "seller" ? "卖家承担，计入总成本。" : "买家承担，单列展示。"}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <PricingRecommendationPanel
        recommendations={pricingRecommendations}
        options={pricingOptions}
        preference={pricingPreference}
        onPreferenceChange={changePricingPreference}
        emptyMessage={pricingRecommendationIssue ?? "暂无可比较的报价。"}
        onApply={(price, channelId) => onApplyPrice?.(price, channelId)}
      />

      <Card className="border-slate-200 shadow-none">
        <CardHeader className="px-4 py-3">
          <CardTitle className="text-base font-black text-slate-800">定价建议矩阵 <span className="ml-1 text-xs font-medium text-slate-400">（基于当前成本结构）</span></CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-4">
          <div className="grid gap-2 md:grid-cols-3">
            {sixTierPricing.map((tier, index) => {
              const isRecommended = index === recommendedTierIndex;
              const isSelected = index === displaySelectedTierIndex;
              const ozonTierPricing = calculateOzonPricing(tier.priceRMB, input.exchangeRate, input.pricingSettings);

              return (
                <div
                  key={`${tier.label}-${index}`}
                  role="button"
                  tabIndex={tier.disabled ? -1 : 0}
                  aria-disabled={tier.disabled}
                  aria-pressed={isSelected}
                  onClick={() => !tier.disabled && applyTierPrice(index, tier.priceRMB, tier.channelId)}
                  onKeyDown={(event) => {
                    if (!tier.disabled && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      applyTierPrice(index, tier.priceRMB, tier.channelId);
                    }
                  }}
                  className={`min-h-[148px] rounded-lg border p-2.5 text-left transition-colors ${
                    isSelected
                      ? "border-primary bg-accent ring-1 ring-inset ring-primary/45"
                      : isRecommended
                        ? "border-primary/45 bg-card hover:bg-accent"
                        : "border-border bg-card hover:border-primary/40"
                  } ${tier.disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}
                >
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div className={`text-sm font-bold ${isSelected || isRecommended ? "text-primary" : tier.color === "red" ? "text-red-700" : "text-foreground"}`}>
                      {tier.label}
                      {isSelected && <span className="ml-1 text-[10px] text-slate-500">（当前）</span>}
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1">
                      {isRecommended && !isSelected && <span className="rounded bg-accent px-2 py-0.5 text-[10px] font-bold text-primary">参考</span>}
                      {isSelected && <span className="rounded bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">当前</span>}
                    </div>
                  </div>
                  {tier.disabled ? (
                    <div className="rounded-lg bg-white/70 px-2 py-2 text-xs font-semibold text-slate-500">{tier.error || "空间不足"}</div>
                  ) : (
                    <>
                      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                        <div className={`text-2xl font-black leading-none tabular-nums ${isSelected ? "text-primary" : "text-foreground"}`}>
                          ¥{tier.priceRMB.toFixed(2)}
                        </div>
                        <div className="rounded-md bg-secondary px-2 py-1 text-right text-xs font-bold text-foreground" title={`目标利润率 ${tier.profitMargin}%`}>
                          利润率 {tier.realizedMargin?.toFixed(1) ?? "—"}%
                        </div>
                      </div>
                      <div className="mt-2 grid gap-1 border-t border-slate-200 pt-2 text-xs">
                        <div className="flex justify-between text-slate-600">
                          <span>利润</span>
                          <b className={getFinanceTextClass(tier.netProfit)}>¥{tier.netProfit?.toFixed(2) ?? "—"}</b>
                        </div>
                        <div className="truncate text-slate-500" title={tier.description}>适合：{tier.description}</div>
                      </div>
                      {ozonTierPricing.isValid && (
                        <div className="mt-2 rounded-md bg-secondary px-2 py-1.5 text-[10px] text-muted-foreground">
                          <div className="grid grid-cols-2 gap-1.5">
                            <div className="rounded-md bg-card px-1.5 py-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-slate-500">最高价格</span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onCopyOzonPrice?.(`${tier.label} 最高价格`, String(ozonTierPricing.highestPriceRMB));
                                  }}
                                  className="rounded p-0.5 text-slate-500 hover:bg-white/70"
                                  title="复制最高价格"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                              </div>
                              <div className="font-bold text-slate-700">¥{ozonTierPricing.highestPriceRMB}</div>
                            </div>
                            <div className="rounded-md bg-card px-1.5 py-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-slate-500">划线价</span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onCopyOzonPrice?.(`${tier.label} 划线价`, String(ozonTierPricing.strikePriceRMB));
                                  }}
                                  className="rounded p-0.5 text-slate-500 hover:bg-white/70"
                                  title="复制划线价"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                              </div>
                              <div className="font-bold text-slate-700">¥{ozonTierPricing.strikePriceRMB}</div>
                            </div>
                          </div>
                          <div className="mt-1 truncate text-[9px] text-slate-500" title={`RUB：最高价格 ₽${ozonTierPricing.highestPriceRUB} / 划线价 ₽${ozonTierPricing.strikePriceRUB}`}>
                            RUB：最高价格 ₽{ozonTierPricing.highestPriceRUB} / 划线价 ₽{ozonTierPricing.strikePriceRUB}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-none">
        <CardHeader className="px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base font-black text-slate-800">利润演练与汇率模拟</CardTitle>
            <button
              type="button"
              onClick={() => setChartsExpanded((value) => !value)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:text-[#5B5CF6]"
            >
              {chartsExpanded ? "收起" : "展开"}
            </button>
          </div>
        </CardHeader>
        {chartsExpanded && (
          <CardContent className="px-4 pb-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700">利润演练曲线</span>
                <span className="text-slate-500">当前售价 ¥{input.targetPriceRMB.toFixed(2)}</span>
              </div>
              {profitCurve.length > 0 ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height={230} minWidth={260}>
                    <LineChart data={profitCurve} margin={{ left: 4, right: 18, top: 16, bottom: 6 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                      <XAxis
                        dataKey="priceRMB"
                        type="number"
                        domain={["dataMin", "dataMax"]}
                        tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
                        tickFormatter={(value) => `¥${Number(value).toFixed(0)}`}
                      />
                      <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis)" }} tickFormatter={(value) => `¥${Number(value).toFixed(0)}`} />
                      <RechartsTooltip
                        formatter={(value) => [`¥${Number(value).toFixed(2)}`, "利润"]}
                        labelFormatter={(label, payload) => {
                          const row = payload?.[0]?.payload as { priceRUB?: number; commissionRate?: number } | undefined;
                          return row
                            ? `售价 ¥${Number(label).toFixed(2)} | ₽${row.priceRUB?.toFixed(0)} | 佣金 ${row.commissionRate?.toFixed(1)}%`
                            : `售价 ¥${Number(label).toFixed(2)}`;
                        }}
                        contentStyle={{ fontSize: 12, backgroundColor: "var(--chart-tooltip)", borderColor: "var(--chart-grid)" }}
                        labelStyle={{ color: "var(--chart-axis)" }}
                      />
                      <ReferenceLine y={0} stroke="var(--chart-reference)" strokeDasharray="3 3" />
                      <ReferenceLine x={input.targetPriceRMB} stroke="var(--chart-line)" strokeDasharray="4 4" label={{ value: "当前", fill: "var(--chart-line)", fontSize: 11 }} />
                      <Line type="monotone" dataKey="profit" stroke="var(--chart-line)" strokeWidth={3} dot={false} activeDot={{ r: 4 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 px-3 py-8 text-center text-sm text-slate-500">暂无利润演练数据</div>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card className="border-slate-200 shadow-none">
          <CardHeader className="px-4 py-3">
            <CardTitle className="text-base font-black text-slate-800">汇率风险测试 <span className="text-xs font-medium text-slate-400">（1 CNY = N RUB）</span></CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 px-4 pb-4 text-sm">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700">利润敏感性分析</span>
                <span className="text-slate-500">基准回款汇率：1 CNY = {effectiveRubPerCny.toFixed(2)} RUB</span>
              </div>
              <div className="h-48">
                <ResponsiveContainer width="100%" height={180} minWidth={200}>
                  <LineChart data={sensitivityData} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--chart-axis)" }} />
                    <YAxis tick={{ fontSize: 10, fill: "var(--chart-axis)" }} tickFormatter={(value) => `¥${value}`} />
                    <RechartsTooltip
                      formatter={(value) => [`¥${Number(value).toFixed(2)}`, "利润"]}
                      labelFormatter={(label, payload) => {
                        const row = payload?.[0]?.payload as { rate?: number; priceRMB?: number } | undefined;
                        return row ? `${label} | 1 CNY = ${row.rate?.toFixed(2)} RUB | 回款 ¥${row.priceRMB?.toFixed(2)}` : String(label);
                      }}
                      contentStyle={{ fontSize: 11, backgroundColor: "var(--chart-tooltip)", borderColor: "var(--chart-grid)" }}
                      labelStyle={{ color: "var(--chart-axis)" }}
                    />
                    <ReferenceLine y={0} stroke="var(--chart-reference)" strokeDasharray="3 3" />
                    <ReferenceLine x="当前" stroke="var(--chart-reference)" strokeDasharray="3 3" />
                    <Line type="monotone" dataKey="value" stroke="var(--chart-line)" strokeWidth={2.5} dot={{ r: 3, fill: "var(--chart-tooltip)", strokeWidth: 2 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            {exchangeRiskRows.map((row) => (
              <div
                key={row.worsenPercent}
                className={`grid grid-cols-[1fr_auto] gap-2 rounded-lg border px-3 py-2 ${
                  row.worsenPercent >= 15 ? "border-red-100 bg-red-50" : row.worsenPercent >= 10 ? "border-orange-100 bg-orange-50" : "border-amber-100 bg-amber-50"
                }`}
              >
                <div>
                  <div className="font-bold text-slate-700">回款汇率恶化 {row.worsenPercent}%</div>
                  <div className="mt-0.5 text-xs text-slate-500">1 CNY = {row.exchangeRate.toFixed(2)} RUB，回款 ¥{row.priceRMB.toFixed(2)}</div>
                </div>
                <span className={`self-center font-black ${getFinanceTextClass(row.profit)}`}>利润 ¥{row.profit.toFixed(2)}</span>
              </div>
            ))}
            <div className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-700">
              {result.netProfit <= 0 ? (
                <span>当前已低于保本口径，需先提高售价或降低固定成本。</span>
              ) : breakEvenExchangeRate ? (
                <span>保本汇率约为 <b>1 CNY = {breakEvenExchangeRate.toFixed(2)} RUB</b>，高于该值后利润转弱。</span>
              ) : (
                <span>当前利润缓冲较高，未在模拟范围内触达保本汇率。</span>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700">手动模拟回款汇率恶化</span>
                <b className="text-[#5B5CF6]">{customDropPercent}%</b>
              </div>
              <div className="mt-3">
                <Slider
                  value={[customDropPercent]}
                  min={0}
                  max={50}
                  step={1}
                  onValueChange={(value) => setCustomDropPercent(value[0] ?? 0)}
                />
              </div>
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
                  模拟汇率 <b className="text-slate-800">1 CNY = {manualExchangeScenario.exchangeRate.toFixed(2)} RUB</b>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
                  模拟净利 <b className={getFinanceTextClass(manualExchangeScenario.profit)}>¥{manualExchangeScenario.profit.toFixed(2)}</b>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-none">
          <CardHeader className="px-4 py-3">
            <CardTitle className="text-base font-black text-slate-800">广告投入影响 <span className="text-xs font-medium text-slate-400">（按当前售价计算）</span></CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-4">
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr className="border-b border-slate-100">
                  <th className="py-2 text-left">ACOS</th>
                  <th className="py-2 text-right">广告花费</th>
                  <th className="py-2 text-right">利润</th>
                  <th className="py-2 text-right">利润率</th>
                </tr>
              </thead>
              <tbody>
                {adImpactRows.map((row) => (
                  <tr key={row.acos} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 font-medium text-slate-600">{row.acos}%</td>
                    <td className="py-2 text-right text-slate-600">¥{row.adCost.toFixed(2)}</td>
                    <td className={`py-2 text-right font-bold ${getFinanceTextClass(row.profit)}`}>¥{row.profit.toFixed(2)}</td>
                    <td className={`py-2 text-right font-bold ${getFinanceTextClass(row.margin)}`}>{row.margin.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              保本广告上限：<b className="text-orange-600">¥{breakEvenAdCost.toFixed(2)}</b>
              <span className="mx-2 text-slate-300">|</span>
              保本 ACOS：<b className="text-orange-600">≤ {breakEvenAcosLimit.toFixed(1)}%</b>
              <span className="mx-2 text-slate-300">|</span>
              建议测试：<b className="text-orange-600">≤ {testAcosLimit.toFixed(1)}%</b>
              <span className={`ml-2 ${targetProfitAdRoom >= 0 ? "text-slate-500" : "font-bold text-amber-700"}`}>
                当前广告后目标剩余 <b className={getFinanceTextClass(targetProfitAdRoom)}>¥{targetProfitAdRoom.toFixed(2)}</b>
              </span>
              {result.adRiskControl?.isOverBudget && (
                <span className="ml-2 font-bold text-red-600">当前广告已超保本，需降广告或提售价。</span>
              )}
              {isBelowTargetProfitAfterAds && (
                <span className="ml-2 font-bold text-amber-700">未超保本，但低于目标利润空间。</span>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-amber-200 bg-gradient-to-r from-amber-50 to-white shadow-none">
        <CardContent className="p-4">
          <div className="grid gap-3 md:grid-cols-[80px_repeat(5,1fr)]">
            <div className="flex items-center gap-2 text-sm font-black text-slate-800">
              <Lightbulb className="h-5 w-5 text-amber-500" />
              下一步运营建议
            </div>
            {[
              { label: "建议售价", value: preferredPricingOption ? `¥${preferredPricingOption.priceRMB.toFixed(2)}` : "—", sub: PRICING_PREFERENCES[pricingPreference].label, tone: "text-orange-600" },
              { label: "推荐物流", value: selectedShippingName, sub: "性价比优先", tone: "text-slate-800" },
              {
                label: "广告上限",
                value: `¥${breakEvenAdCost.toFixed(2)}`,
                sub: `保本 ACOS ${breakEvenAcosLimit.toFixed(1)}%，当前广告后目标剩余 ¥${targetProfitAdRoom.toFixed(2)}`,
                tone: result.adRiskControl?.isOverBudget ? "text-red-600" : "text-orange-600",
              },
              { label: "主要风险", value: shippingChannels.available.length === 0 ? "物流不可发" : result.isVolumetric ? "计抛偏高" : result.profitMargin < 10 ? "利润偏低" : "关注汇率", sub: "建议复核方案", tone: "text-red-600" },
              { label: "优化方向", value: result.netProfit >= 0 ? "降低采购成本" : "提高售价", sub: "提升利润空间", tone: "text-emerald-700" },
            ].map((item) => (
              <div key={item.label} className="border-l border-amber-200 pl-3 first:border-l-0 first:pl-0">
                <div className="text-[11px] font-bold text-slate-500">{item.label}</div>
                <div className={`mt-1 truncate text-base font-black ${item.tone}`}>{item.value}</div>
                <div className="mt-1 text-[11px] text-slate-500">{item.sub}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
