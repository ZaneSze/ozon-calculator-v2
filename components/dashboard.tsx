"use client";

import { useMemo, useState, useEffect, useCallback } from "react";
import { Lightbulb, Copy, Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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
import { calculatePriceQuote, calculateSettlementScenario, findBreakEvenSettlementRate, splitReturnCost } from "@/lib/calculator";
import { PricingRecommendationPanel } from "@/components/pricing-recommendation-panel";
import type { PricingRecommendations } from "@/lib/pricing-recommendations";
import { PRICING_PREFERENCES, summarizePricingOptions, type PricingPreference } from "@/lib/pricing-option-summary";
import { calculateImportVat, IMPORT_VAT_RATE } from "@/lib/import-vat";
import { getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny, rubToCny } from "@/lib/currency";
import { calculateOzonPricing } from "@/lib/ozon-pricing";
import { isProfitMarginBelowThreshold } from "@/lib/profit-threshold";
import { getProfitTextClass } from "@/lib/profit-color";
import {
  LineChart,
  Line,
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
  rivalPrice?: number;
  rivalCurrency?: "RMB" | "RUB";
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
    issue: string | null;
    profit: {
      profitPerItem: number;
      totalProfit: number;
      profitMargin: number;
      channelName: string;
      estimated: boolean;
    } | null;
  } | null;
  profitEstimateIssue: string | null;
  signedEstimateIssue: string | null;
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
  commission?: CategoryCommission;
  onCopyOzonPrice?: (label: string, value: string) => void;
  onApplyPrice?: (priceRMB: number, channelId?: string) => void;
  activeSubTab?: "overview" | "charts";
  onExchangeRateBufferChange?: (buffer: number) => void;
}

function getFinanceTextClass(value: number | undefined | null): string {
  return getProfitTextClass(value);
}

const LADDER_HEIGHTS = [82, 96, 112, 130, 148, 166];

export function Dashboard({
  result,
  input,
  rivalPrice,
  rivalCurrency = "RMB",
  profitWarningThreshold,
  shippingChannels,
  selectedChannel,
  profitCurve,
  multiItemProfit,
  profitEstimateIssue,
  signedEstimateIssue,
  sixTierPricing,
  pricingRecommendations,
  pricingRecommendationIssue,
  commission,
  onCopyOzonPrice,
  onApplyPrice,
  activeSubTab = "overview",
  onExchangeRateBufferChange,
}: DashboardProps) {
  const E = input.exchangeRate;
  const effectiveRubPerCny = useMemo(
    () => getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer),
    [input.exchangeRate, input.exchangeRateBuffer]
  );
  const effectiveTargetPriceRMB = useMemo(
    () => getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer),
    [input.exchangeRateBuffer, input.targetPriceRMB]
  );

  const [pendingSelectedTier, setPendingSelectedTier] = useState<{ index: number; priceRMB: number } | null>(null);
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

  const activeSettlement = useMemo(() => {
    if (result.settlement) return result.settlement;
    const returnSplit = splitReturnCost(
      input.returnHandling,
      input.returnRate,
      result.costs.purchase,
      result.costs.domesticShipping,
      result.costs.internationalShipping
    );
    const platformDeductions =
      result.costs.commission +
      result.costs.internationalShipping +
      (result.costs.oglServiceFee || 0) +
      returnSplit.platformReturnLoss +
      result.costs.cpaCost +
      result.costs.cpcCost +
      result.costs.paymentFee +
      result.costs.starPlanFee +
      result.costs.ozonPremiumFee +
      (result.costs.importVat || 0) +
      (result.costs.importDuty || 0);
    const platformPayout = effectiveTargetPriceRMB - platformDeductions;
    const withdrawalFee = result.costs.withdrawalFee;
    return {
      grossRevenue: effectiveTargetPriceRMB,
      platformDeductions,
      platformPayout,
      withdrawalFee,
      netPayout: platformPayout - withdrawalFee,
      sellerSelfPaid: result.costs.purchase + result.costs.domesticShipping + result.costs.packaging,
      platformReturnLoss: returnSplit.platformReturnLoss,
      domesticReturnLoss: returnSplit.domesticReturnLoss,
    };
  }, [effectiveTargetPriceRMB, input.returnHandling, input.returnRate, result]);

  const breakdownAmount = breakdownBasis === "sale" ? activeSettlement.grossRevenue : activeSettlement.platformPayout;
  const breakdownCosts = result.costs;
  const breakdownTaxes = result.taxes;
  const breakdownProfit = result.netProfit;
  const breakdownLabel = breakdownBasis === "sale" ? "售价" : "预计回款";
  const importVat = result.importCustoms ?? calculateImportVat(settlementInput, effectiveTargetPriceRMB);
  const importVatPercent = activeSettlement.grossRevenue > 0 ? importVat.amount / activeSettlement.grossRevenue * 100 : 0;
  const importVatRate = (IMPORT_VAT_RATE * 100).toFixed(0);

  const calculateExchangeScenario = useCallback((worsenPercent: number) => ({
    worsenPercent,
    ...calculateSettlementScenario(settlementInput, commission, selectedChannel, effectiveRubPerCny * (1 + worsenPercent / 100)),
  }), [commission, effectiveRubPerCny, selectedChannel, settlementInput]);

  const calculateProductShippingCost = useCallback((channel: ShippingChannel) => {
    return calculateShippingCost(channel, input.weight, input.length, input.width, input.height, input.weight);
  }, [input.height, input.length, input.weight, input.width]);

  const planningProfit = result.afterSales?.netProfit ?? result.netProfit;
  const planningMargin = result.afterSales?.profitMargin ?? result.profitMargin;
  const verdict = profitEstimateIssue
    ? { label: "部分成本待估", className: "bg-amber-50 text-amber-700 border-amber-200" }
    : planningProfit < 0
    ? { label: "不建议上架", className: "bg-red-50 text-red-700 border-red-200" }
    : shippingChannels.available.length === 0
      ? { label: "物流不可发", className: "bg-red-50 text-red-700 border-red-200" }
      : isProfitMarginBelowThreshold(planningMargin, profitWarningThreshold ?? 10)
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
  const [focusedTierIndex, setFocusedTierIndex] = useState<number | null>(null);

  const activeFocusIndex = useMemo(() => {
    if (focusedTierIndex !== null && sixTierPricing[focusedTierIndex]) return focusedTierIndex;
    if (displaySelectedTierIndex >= 0 && sixTierPricing[displaySelectedTierIndex]) return displaySelectedTierIndex;
    return recommendedTierIndex;
  }, [displaySelectedTierIndex, focusedTierIndex, recommendedTierIndex, sixTierPricing]);

  const focusedTier = sixTierPricing[activeFocusIndex] ?? sixTierPricing[0];
  const focusedOzonPricing = focusedTier && !focusedTier.disabled
    ? calculateOzonPricing(focusedTier.priceRMB, E, input.pricingSettings)
    : null;

  const applyTierPrice = useCallback((index: number, priceRMB: number, channelId?: string) => {
    setFocusedTierIndex(index);
    setPendingSelectedTier({ index, priceRMB });
    onApplyPrice?.(priceRMB, channelId);
  }, [onApplyPrice]);

  const selectedShippingName = selectedChannel?.thirdParty || selectedChannel?.name || shippingChannels.available[0]?.thirdParty || shippingChannels.available[0]?.name || "暂无可用物流";
  const targetMarginFloor = Math.max(0, profitWarningThreshold ?? 0);
  const planningRevenue = result.afterSales?.expectedRevenue ?? effectiveTargetPriceRMB;
  const targetProfitFloor = planningRevenue * (targetMarginFloor / 100);
  const currentAdCost = result.costs.cpaCost + result.costs.cpcCost;
  const breakEvenAdCost = result.adRiskControl
    ? effectiveTargetPriceRMB * result.adRiskControl.breakEvenACOS / 100
    : Math.max(0, planningProfit + currentAdCost);
  const breakEvenAcosLimit = effectiveTargetPriceRMB > 0
    ? (result.adRiskControl?.breakEvenACOS ?? (breakEvenAdCost / effectiveTargetPriceRMB) * 100)
    : 0;
  const targetProfitAdRoom = planningProfit - targetProfitFloor;
  const testAcosLimit = Math.max(0, breakEvenAcosLimit * 0.7);
  const isBelowTargetProfitAfterAds = !result.adRiskControl?.isOverBudget && targetProfitAdRoom < 0;

  const costSegments = useMemo(() => {
    if (breakdownAmount <= 0) return [];
    const baseItems = breakdownBasis === "sale"
      ? [
          { label: "采购与履约成本", value: activeSettlement.sellerSelfPaid, color: "#64748B" },
          { label: "国际物流运费", value: breakdownCosts.internationalShipping, color: "#0EA5E9" },
          { label: "OGL电子服务费", value: breakdownCosts.oglServiceFee || 0, color: "#0284C7" },
          { label: "退单运费摊销（平台扣）", value: activeSettlement.platformReturnLoss, color: "#FB923C" },
          { label: "国内退货货损", value: activeSettlement.domesticReturnLoss, color: "#F97316" },
          { label: "进口增值税", value: breakdownCosts.importVat || 0, color: "#F59E0B" },
          { label: "卖家承担关税", value: breakdownCosts.importDuty || 0, color: "#B45309" },
          { label: "其他增值税", value: breakdownTaxes?.vatPayable || 0, color: "#9D174D" },
          { label: "企业所得税", value: breakdownTaxes?.corporateTax || 0, color: "#475569" },
          { label: "平台佣金", value: breakdownCosts.commission, color: "#6366F1" },
          { label: "支付手续费", value: breakdownCosts.paymentFee, color: "#8B5CF6" },
          { label: "星星计划", value: breakdownCosts.starPlanFee || 0, color: "#EC4899" },
          { label: "Ozon Premium", value: breakdownCosts.ozonPremiumFee || 0, color: "#38BDF8" },
          { label: "提现手续费", value: activeSettlement.withdrawalFee, color: "#06B6D4" },
          { label: "广告费用", value: breakdownCosts.cpaCost + breakdownCosts.cpcCost, color: "#3B82F6" },
        ]
      : [
          { label: "提现手续费", value: activeSettlement.withdrawalFee, color: "#06B6D4" },
          { label: "采购与履约成本", value: activeSettlement.sellerSelfPaid, color: "#64748B" },
          { label: "国内退货货损", value: activeSettlement.domesticReturnLoss, color: "#F97316" },
          { label: "其他增值税", value: breakdownTaxes?.vatPayable || 0, color: "#9D174D" },
          { label: "企业所得税", value: breakdownTaxes?.corporateTax || 0, color: "#475569" },
        ];
    const filtered = baseItems.filter((item) => item.value > 0);
    const items = filtered.map((item) => ({ ...item, percent: (item.value / breakdownAmount) * 100 }));
    if (breakdownProfit > 0) {
      items.push({ label: "净利润", value: breakdownProfit, color: "hsl(var(--profit-positive))", percent: (breakdownProfit / breakdownAmount) * 100 });
    }
    return items;
  }, [activeSettlement, breakdownAmount, breakdownBasis, breakdownCosts, breakdownProfit, breakdownTaxes]);

  const sensitivityData = useMemo(() => {
    return [-15, -10, -5, 0, 5, 10, 15].map((percent) => {
      const scenario = calculateExchangeScenario(percent);
      return {
        label: percent === 0 ? "当前" : `${percent > 0 ? "+" : ""}${percent}%`,
        value: scenario.pendingTax || scenario.afterSalesIssue ? null : scenario.profit,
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
    () => profitEstimateIssue ? null : findBreakEvenSettlementRate(settlementInput, commission, selectedChannel),
    [commission, profitEstimateIssue, selectedChannel, settlementInput]
  );

  const adImpactRows = useMemo(() => [5, 10, 15].map((acos) => {
    const quote = calculatePriceQuote({
      ...settlementInput,
      cpaEnabled: false,
      cpcEnabled: true,
      cpcBillingMode: "salesPercent",
      cpcSalesPercent: acos,
      listingFees: { ...settlementInput.listingFees, cpcCostPerOrderRMB: undefined, advertisingOrderSharePercent: 100 },
    }, commission, selectedChannel);
    return { acos, adCost: quote.costs.cpcCost, profit: quote.afterSales?.netProfit ?? quote.netProfit, margin: quote.afterSales?.profitMargin ?? quote.profitMargin };
  }), [commission, selectedChannel, settlementInput]);

  if (activeSubTab === "charts") {
    if (profitEstimateIssue) {
      return <div role="status" className="rounded-lg border border-border bg-secondary p-3 text-sm text-muted-foreground">利润曲线和压力测试待估。{profitEstimateIssue}</div>;
    }
    return (
      <div className="space-y-3">
        <Card>
          <CardHeader className="px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base font-bold">利润演练 — 售价敏感度曲线</CardTitle>
              <span className="rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums">
                当前售价 ¥{input.targetPriceRMB.toFixed(2)}
              </span>
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-4">
            {profitCurve.length > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height={245} minWidth={260}>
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
              <div className="rounded-lg bg-secondary px-3 py-8 text-center text-sm text-muted-foreground">暂无利润演练数据</div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-3 xl:grid-cols-2">
          <Card>
            <CardHeader className="px-4 py-3">
              <CardTitle className="text-base font-bold">汇率风险测试 <span className="text-xs font-medium text-muted-foreground">（1 CNY = N RUB）</span></CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 px-4 pb-4 text-sm">
              <div className="rounded-xl border border-border bg-secondary p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-bold">利润敏感性分析</span>
                  <span className="text-muted-foreground tabular-nums">基准回款汇率：1 CNY = {effectiveRubPerCny.toFixed(2)} RUB</span>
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
                    row.worsenPercent >= 15 ? "border-red-200 bg-red-50" : row.worsenPercent >= 10 ? "border-orange-200 bg-orange-50" : "border-amber-200 bg-amber-50"
                  }`}
                >
                  <div>
                    <div className="font-bold">回款汇率恶化 {row.worsenPercent}%</div>
                    <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">1 CNY = {row.exchangeRate.toFixed(2)} RUB，回款 ¥{row.priceRMB.toFixed(2)}</div>
                  </div>
                  {row.pendingTax || row.afterSalesIssue
                    ? <span className="self-center font-semibold text-muted-foreground">{row.afterSalesIssue ?? "进口税费待估"}</span>
                    : <span className={`self-center font-black tabular-nums ${getFinanceTextClass(row.profit)}`}>利润 ¥{row.profit.toFixed(2)}</span>}
                </div>
              ))}
              <div className="rounded-lg border border-primary/25 bg-accent px-3 py-2 text-xs text-primary">
                {planningProfit <= 0 ? (
                  <span>当前已低于保本口径，需先提高售价或降低固定成本。</span>
                ) : breakEvenExchangeRate ? (
                  <span>保本汇率约为 <b className="tabular-nums">1 CNY = {breakEvenExchangeRate.toFixed(2)} RUB</b>，高于该值后利润转弱。</span>
                ) : (
                  <span>当前利润缓冲较高，未在模拟范围内触达保本汇率。</span>
                )}
              </div>
              <div className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold">手动模拟回款汇率恶化</span>
                  <b className="text-primary tabular-nums">{customDropPercent}%</b>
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
                  <div className="rounded-lg bg-secondary px-3 py-2 text-muted-foreground">
                    模拟汇率 <b className="text-foreground tabular-nums">1 CNY = {manualExchangeScenario.exchangeRate.toFixed(2)} RUB</b>
                  </div>
                  <div className="rounded-lg bg-secondary px-3 py-2 text-muted-foreground">
                    模拟净利 {manualExchangeScenario.pendingTax || manualExchangeScenario.afterSalesIssue
                      ? <b>{manualExchangeScenario.afterSalesIssue ?? "进口税费待估"}</b>
                      : <b className={`tabular-nums ${getFinanceTextClass(manualExchangeScenario.profit)}`}>¥{manualExchangeScenario.profit.toFixed(2)}</b>}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="px-4 py-3">
              <CardTitle className="text-base font-bold">广告投入影响 <span className="text-xs font-medium text-muted-foreground">（按当前售价计算）</span></CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="py-2 text-left">ACOS</th>
                    <th className="py-2 text-right">广告花费</th>
                    <th className="py-2 text-right">利润</th>
                    <th className="py-2 text-right">利润率</th>
                  </tr>
                </thead>
                <tbody>
                  {adImpactRows.map((row) => (
                    <tr key={row.acos} className="border-b border-border last:border-0">
                      <td className="py-2 font-medium tabular-nums">{row.acos}%</td>
                      <td className="py-2 text-right tabular-nums">¥{row.adCost.toFixed(2)}</td>
                      <td className={`py-2 text-right font-bold tabular-nums ${getFinanceTextClass(row.profit)}`}>¥{row.profit.toFixed(2)}</td>
                      <td className={`py-2 text-right font-bold tabular-nums ${getFinanceTextClass(row.margin)}`}>{row.margin.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 rounded-lg border border-border bg-secondary px-3 py-2 text-xs text-muted-foreground">
                保本广告上限：<b className="text-amber-600 tabular-nums">¥{breakEvenAdCost.toFixed(2)}</b>
                <span className="mx-2 opacity-40">|</span>
                保本 ACOS：<b className="text-amber-600 tabular-nums">≤ {breakEvenAcosLimit.toFixed(1)}%</b>
                <span className="mx-2 opacity-40">|</span>
                建议测试：<b className="text-amber-600 tabular-nums">≤ {testAcosLimit.toFixed(1)}%</b>
                <span className="ml-2">
                  当前广告后目标剩余 <b className={`tabular-nums ${getFinanceTextClass(targetProfitAdRoom)}`}>¥{targetProfitAdRoom.toFixed(2)}</b>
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
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* 1. 核心财务指标与构成占比 */}
      <Card>
        <CardHeader className="px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base font-bold">核心财务指标 · {breakdownLabel}构成占比</CardTitle>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${verdict.className}`}>{verdict.label}</span>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 px-4 pb-4">
          <div className="rounded-xl border border-border bg-card p-3">
            {/* 资金流向瀑布摘要 */}
            <div className="mb-3 grid grid-cols-2 gap-2 rounded-lg border border-border bg-secondary/45 p-2.5 text-xs sm:grid-cols-4">
              <div>
                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <span>订单收入</span>
                  {(input.exchangeRateBuffer ?? 0) > 0 && (
                    <span className="rounded bg-accent px-1 py-0.2 text-[10px] font-bold text-primary">
                      含 {input.exchangeRateBuffer}% 缓冲
                    </span>
                  )}
                </div>
                <div className="mt-0.5 font-extrabold text-foreground tabular-nums">¥{activeSettlement.grossRevenue.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">平台结算扣费（佣金/物流/税/广）</div>
                <div className="mt-0.5 font-extrabold text-foreground tabular-nums">{signedEstimateIssue ? "待估" : `−¥${activeSettlement.platformDeductions.toFixed(2)}`}</div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  平台结算回款{!signedEstimateIssue && activeSettlement.platformPayout < 0 ? "（需补缴）" : "（提现前）"}
                </div>
                <div className={`mt-0.5 font-extrabold tabular-nums ${activeSettlement.platformPayout >= 0 ? "text-primary" : "text-profit-neg"}`}>
                  {signedEstimateIssue ? "待估" : `¥${activeSettlement.platformPayout.toFixed(2)}`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  提现到手{!signedEstimateIssue && `（扣 ${input.withdrawalFee}% 提现费 ¥${activeSettlement.withdrawalFee.toFixed(2)}）`}
                </div>
                <div className={`mt-0.5 font-extrabold tabular-nums ${getFinanceTextClass(activeSettlement.netPayout)}`}>
                  {signedEstimateIssue ? "待估" : `¥${activeSettlement.netPayout.toFixed(2)}`}
                </div>
              </div>
            </div>

            {signedEstimateIssue ? <p role="status" className="text-xs text-muted-foreground">签收利润和构成占比待估。{signedEstimateIssue}</p> : <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-muted-foreground tabular-nums">
                {breakdownBasis === "sale" ? "订单收入分母" : "平台结算回款分母"}{" "}
                <b className="text-foreground">¥{breakdownAmount.toFixed(2)}</b>
                <span className="mx-1.5">·</span>
                {breakdownBasis === "sale" ? (
                  <>总成本 <b className="text-foreground">¥{breakdownCosts.total.toFixed(2)}</b></>
                ) : (
                  <>回款需覆盖自付+提现+退损 <b className="text-foreground">¥{(activeSettlement.withdrawalFee + activeSettlement.sellerSelfPaid + activeSettlement.domesticReturnLoss + (breakdownTaxes?.vatPayable || 0) + (breakdownTaxes?.corporateTax || 0)).toFixed(2)}</b></>
                )}
                <span className="mx-1.5">·</span>
                净利润 <b className={getFinanceTextClass(breakdownProfit)}>¥{breakdownProfit.toFixed(2)}</b>
              </div>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="构成占比口径">
                {onExchangeRateBufferChange && (
                  <label className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary px-2 py-1 text-[11px] font-semibold">
                    <span className="text-muted-foreground">缓冲</span>
                    <input
                      aria-label="构成拆解汇率缓冲"
                      type="number"
                      min="0"
                      max="50"
                      step="0.5"
                      value={input.exchangeRateBuffer ?? 0}
                      onChange={(event) => {
                        const v = Number.parseFloat(event.target.value);
                        onExchangeRateBufferChange(Number.isFinite(v) && v >= 0 ? Math.min(50, v) : 0);
                      }}
                      className="w-11 bg-transparent text-right font-bold text-foreground tabular-nums focus:outline-none"
                    />
                    <span className="text-muted-foreground">%</span>
                  </label>
                )}
                <div className="seg-tray">
                  <Button type="button" size="xs" variant="segmented" aria-pressed={breakdownBasis === "sale"}
                    data-active={breakdownBasis === "sale"} onClick={() => changeBreakdownBasis("sale")}>售价口径</Button>
                  <Button type="button" size="xs" variant="segmented" aria-pressed={breakdownBasis === "settlement"}
                    data-active={breakdownBasis === "settlement"} onClick={() => changeBreakdownBasis("settlement")}>预计回款口径</Button>
                </div>
                <TooltipProvider delayDuration={150} disableHoverableContent>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button type="button" variant="outline" size="iconXs" className="h-7 w-7 rounded-full"
                        aria-label="构成占比口径说明">?</Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-[min(22rem,calc(100vw-2rem))] space-y-1.5 text-xs leading-relaxed">
                      <p><strong>Ozon 实际扣款口径：</strong>OGL 与第三方线上物流费统一从平台余额扣除；退损中的不可退国际运费摊销扣减平台回款，国内货损留在国内侧。</p>
                      <p><strong>售价口径：</strong>以订单收入为 100% 分母，展示全部平台扣费、按实际回款计提的提现费、国内成本与净利润。</p>
                      <p><strong>预计回款口径：</strong>以 Ozon 扣除平台费用后打入收款账户的“平台结算回款”为 100% 分母，直观展示回款如何覆盖提现费、国内采购履约、货损与净利。</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            </div>
            {breakdownBasis === "settlement" && activeSettlement.platformPayout <= 0 ? (
              <div className="rounded-lg border border-red-200 bg-profit-neg-soft p-3 text-xs text-profit-neg">
                平台扣费合计（¥{activeSettlement.platformDeductions.toFixed(2)}）已超过订单收入（¥{activeSettlement.grossRevenue.toFixed(2)}），平台预计回款为 ¥{activeSettlement.platformPayout.toFixed(2)}，提现手续费为 ¥0.00，建议提高售价或更换低运费渠道。
              </div>
            ) : (
              <>
                <div className="flex h-4 overflow-hidden rounded-full border border-border bg-secondary">
                  {costSegments.map((segment) => (
                    <div
                      key={segment.label}
                      className="transition-all duration-150"
                      style={{ width: `${Math.min(100, segment.percent)}%`, backgroundColor: segment.color }}
                      title={`${segment.label} ¥${segment.value.toFixed(2)} (${segment.percent.toFixed(1)}%)`}
                    />
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {costSegments.map((segment) => (
                    <div key={segment.label} className="flex items-center gap-2 border-b border-dashed border-border pb-1 text-xs text-muted-foreground">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: segment.color }} />
                      <span className="truncate">{segment.label}</span>
                      <b className={`ml-auto whitespace-nowrap tabular-nums ${segment.label === "净利润" ? getFinanceTextClass(breakdownProfit) : "text-foreground"}`}>
                        ¥{segment.value.toFixed(2)}
                        <span className="text-[10.5px] font-medium text-muted-foreground"> ({segment.percent.toFixed(segment.label === "进口增值税" ? 2 : 1)}%)</span>
                      </b>
                    </div>
                  ))}
                </div>
                {breakdownBasis === "settlement" && activeSettlement.platformPayout > 0 && breakdownProfit < 0 && (
                  <p className="mt-2 text-xs font-semibold text-profit-neg">
                    平台回款（¥{activeSettlement.platformPayout.toFixed(2)}）不足以覆盖提现费、国内采购履约与退货货损，单件净亏 ¥{Math.abs(breakdownProfit).toFixed(2)}。
                  </p>
                )}
                {breakdownBasis === "settlement" && (
                  <div className="mt-2.5 rounded-lg border border-border bg-secondary/45 px-2.5 py-2 text-[11px] text-muted-foreground tabular-nums">
                    Ozon 平台结算时已先行扣除 <b className="text-foreground">¥{activeSettlement.platformDeductions.toFixed(2)}</b>：
                    佣金 ¥{breakdownCosts.commission.toFixed(2)}
                    {" · "}物流 ¥{(breakdownCosts.internationalShipping + (breakdownCosts.oglServiceFee || 0)).toFixed(2)}
                    {activeSettlement.platformReturnLoss > 0 && <> · 退单运费摊销 ¥{activeSettlement.platformReturnLoss.toFixed(2)}</>}
                    {(breakdownCosts.importVat || 0) + (breakdownCosts.importDuty || 0) > 0 && (
                      <> · 进口税费 ¥{((breakdownCosts.importVat || 0) + (breakdownCosts.importDuty || 0)).toFixed(2)}</>
                    )}
                    {(breakdownCosts.cpaCost + breakdownCosts.cpcCost + breakdownCosts.paymentFee + breakdownCosts.starPlanFee + breakdownCosts.ozonPremiumFee) > 0 && (
                      <> · 广/支付/项目 ¥{(breakdownCosts.cpaCost + breakdownCosts.cpcCost + breakdownCosts.paymentFee + breakdownCosts.starPlanFee + breakdownCosts.ozonPremiumFee).toFixed(2)}</>
                    )}
                  </div>
                )}
              </>
            )}
            </>}
            {input.multiItemCount > 1 && (
              <div className="mt-2 rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs">
                {multiItemProfit?.profit ? (
                  <>
                    <p>{input.multiItemCount} 件装 · {multiItemProfit.profit.channelName} · 整单{result.afterSales ? "预计" : "签收"}净利 <b>¥{multiItemProfit.profit.totalProfit.toFixed(2)}</b> · 单件 ¥{multiItemProfit.profit.profitPerItem.toFixed(2)}</p>
                    <p className="text-muted-foreground">{multiItemProfit.profit.estimated ? "包装估算，按短边叠放或单件重量乘数量。可填写合箱实测数据。" : "按填写的整箱尺寸和实重校验渠道后计算。"}</p>
                  </>
                ) : <p className="text-amber-800">多件装利润待估。{multiItemProfit?.issue}</p>}
              </div>
            )}
            {!signedEstimateIssue && breakdownProfit < 0 && (
              <div className={`mt-2 text-xs font-medium ${getFinanceTextClass(breakdownProfit)}`}>
                ⚠ 当前订单收入低于总成本，亏损 ¥{Math.abs(breakdownProfit).toFixed(2)}。
              </div>
            )}
            {importVat.amount > 0 && (
              <p aria-label="进口增值税占比说明" className="mt-2 rounded-md border border-border bg-secondary p-2 text-xs leading-relaxed text-muted-foreground">
                <strong className="text-foreground">进口 VAT 税率 {importVatRate}%，占订单收入 {importVatPercent.toFixed(2)}%。</strong>
                {importVat.basis === "gross"
                  ? `含税订单收入 ¥${activeSettlement.grossRevenue.toFixed(2)} × 22 ÷ 122 = ¥${importVat.amount.toFixed(2)}。`
                  : `税额按（申报货值 + 应付进口关税）× ${importVatRate}% 估算，计税基础 ¥${importVat.taxableBaseRMB.toFixed(2)}，税额 ¥${importVat.amount.toFixed(2)}。`}
              </p>
            )}
            {importVat.dutyRMB > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                估算关税 ¥{importVat.dutyRMB.toFixed(2)}。{input.importVat?.dutyPayer === "seller" ? "卖家承担，计入总成本。" : "买家承担，单列展示。"}
              </p>
            )}
            {importVat.assessedDutyRMB > 0 && importVat.dutyRMB === 0 && importVat.basis === "customs" && (
              <p className="mt-2 text-xs text-muted-foreground">应付关税 ¥{importVat.assessedDutyRMB.toFixed(2)} 计入进口 VAT 税基。关税扣费已关闭。</p>
            )}
          </div>
        </CardContent>
      </Card>

      {result.afterSales && (
        <Card>
          <CardHeader className="px-4 py-3">
            <CardTitle className="text-base font-bold">计入售后后的上架测算</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 px-4 pb-4 text-xs">
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <span>正常签收每单净利 <b>{signedEstimateIssue ? "待估" : `¥${result.netProfit.toFixed(2)}`}</b></span>
              <span>每笔下单预计净利 <b className={getFinanceTextClass(profitEstimateIssue ? undefined : result.afterSales.netProfit)}>{profitEstimateIssue ? "待估" : `¥${result.afterSales.netProfit.toFixed(2)}`}</b></span>
              <span>售后调整后利润率 <b>{profitEstimateIssue ? "待估" : `${result.afterSales.profitMargin.toFixed(2)}%`}</b></span>
            </div>
            {result.afterSales.caseLosses.filter(({ rate }) => rate > 0).map(({ id, label, rate, expectedLoss }) => (
              <p className="tabular-nums" key={id}>{label} {rate.toFixed(2)}% · 每笔下单分摊 ¥{expectedLoss.toFixed(2)}</p>
            ))}
            {result.afterSales.whdResales.map(({ label, netRecoveryRMB, resaleRate }) => (
              <p className="tabular-nums" key={label}>{label} · WHD 每件预计净回收（{resaleRate}% 再售） <b className={getFinanceTextClass(netRecoveryRMB)}>¥{netRecoveryRMB.toFixed(2)}</b></p>
            ))}
            {!profitEstimateIssue && result.afterSales.overallScenarios.length > 0 && (
              <div className="grid gap-1.5 sm:grid-cols-3" aria-label="总体售后情景">
                {result.afterSales.overallScenarios.map(({ id, label, rate, netProfit, profitMargin }) => (
                  <div key={id} className="rounded border border-border px-2 py-1.5 tabular-nums">
                    <p className="text-muted-foreground">{label} {rate}%</p>
                    <p><b className={getFinanceTextClass(netProfit)}>¥{netProfit.toFixed(2)}</b> · {profitMargin.toFixed(2)}%</p>
                  </div>
                ))}
              </div>
            )}
            <p className="leading-relaxed text-muted-foreground">利润率以正常签收的预计成交回款为分母。WHD 净回收按售后比例计入预计净利。定价推荐及 20% 快捷反推使用此口径。</p>
          </CardContent>
        </Card>
      )}

      {/* 2. 智能定价推荐 */}
      <PricingRecommendationPanel
        recommendations={pricingRecommendations}
        options={pricingOptions}
        preference={pricingPreference}
        afterSalesAdjusted={Boolean(result.afterSales)}
        onPreferenceChange={changePricingPreference}
        emptyMessage={pricingRecommendationIssue ?? "暂无可比较的报价。"}
        onApply={(price, channelId) => onApplyPrice?.(price, channelId)}
      />

      {/* 3. 六档阶梯定价（方案 2：横向 6 档价格阶梯尺 + 底部焦点操作条） */}
      <Card>
        <CardHeader className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold">
                六档阶梯定价尺 <span className="ml-1 text-xs font-medium text-muted-foreground">（由低到高直观对比，点选任意阶梯）</span>
              </CardTitle>
            </div>
            {focusedTier && (
              <span className="rounded-md border border-border bg-secondary px-2.5 py-1 text-xs font-semibold">
                当前焦点：{focusedTier.label} ({focusedTier.profitMargin}%)
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 px-4 pb-4">
          <div className="grid grid-cols-2 items-end gap-2.5 border-b border-border pb-3 sm:grid-cols-3 lg:grid-cols-6">
            {sixTierPricing.map((tier, index) => {
              const isSelected = index === displaySelectedTierIndex;
              const isFocused = index === activeFocusIndex;
              const isRecommended = index === recommendedTierIndex;
              const barHeight = LADDER_HEIGHTS[index] ?? 116;

              return (
                <button
                  key={`${tier.label}-${index}`}
                  type="button"
                  disabled={tier.disabled}
                  onClick={() => {
                    if (!tier.disabled) setFocusedTierIndex(index);
                  }}
                  aria-pressed={isFocused}
                  className={`flex flex-col justify-end gap-1.5 rounded-lg p-1 text-left transition-all ${
                    tier.disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:bg-secondary/60"
                  }`}
                >
                  <div className="w-full text-center">
                    {(isSelected || isRecommended) && (
                      <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isSelected ? "bg-primary text-primary-foreground" : "border border-primary/30 bg-accent text-primary"
                      }`}>
                        {isSelected ? "✓ 当前售价" : "✓ 推荐档"}
                      </span>
                    )}
                    <div className={`text-base font-extrabold leading-tight tabular-nums ${isFocused ? "text-primary" : "text-foreground"}`}>
                      {tier.disabled ? "—" : `¥${tier.priceRMB.toFixed(2)}`}
                    </div>
                    <div className="text-[10.5px] text-muted-foreground tabular-nums">
                      {tier.disabled ? "受限" : `₽${Math.round(tier.priceRUB).toLocaleString()}`}
                    </div>
                  </div>
                  <div
                    style={{ height: `${barHeight}px` }}
                    className={`flex w-full flex-col items-center justify-between rounded-t-xl rounded-b-md border-[1.5px] p-2 transition-all ${
                      tier.disabled
                        ? "border-dashed border-border bg-secondary text-muted-foreground"
                        : isFocused
                          ? "border-primary bg-gradient-to-b from-primary to-blue-600 text-primary-foreground shadow-md"
                          : "border-border bg-secondary text-foreground hover:border-primary/50"
                    }`}
                  >
                    <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${
                      isFocused && !tier.disabled
                        ? "border-white/30 bg-white/20 text-white"
                        : "border-border bg-card text-foreground"
                    }`}>
                      {tier.profitMargin}%
                    </span>
                    <div className="w-full text-center">
                      <div className="truncate text-xs font-bold">{tier.label}</div>
                      <div className={`mt-0.5 truncate text-[10.5px] tabular-nums ${
                        isFocused && !tier.disabled ? "text-white/90" : getFinanceTextClass(tier.netProfit)
                      }`}>
                        {tier.disabled ? (tier.error || "空间不足") : `净利 ¥${tier.netProfit?.toFixed(2) ?? "—"}`}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 底部焦点操作条 */}
          {focusedTier && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-[1.5px] border-primary/35 bg-accent/70 p-3">
              {focusedTier.disabled ? (
                <div className="text-xs font-medium text-muted-foreground">
                  {focusedTier.label}：{focusedTier.error || "当前成本与物流条件下无法达标"}
                </div>
              ) : (
                <>
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                      <strong className="text-foreground">已选中：{focusedTier.label} ({focusedTier.realizedMargin?.toFixed(1) ?? focusedTier.profitMargin}%)</strong>
                      <span>·</span>
                      <span>售价 <strong className="text-primary">¥{focusedTier.priceRMB.toFixed(2)}</strong> (₽{Math.round(focusedTier.priceRUB).toLocaleString()})</span>
                      <span>·</span>
                      <span>单件净利 <strong className={getFinanceTextClass(focusedTier.netProfit)}>¥{focusedTier.netProfit?.toFixed(2) ?? "—"}</strong></span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
                      <span>适用：{focusedTier.description}</span>
                      {focusedOzonPricing?.isValid && (
                        <span>
                          按系数推导最高价 <strong className="text-foreground">¥{focusedOzonPricing.highestPriceRMB}</strong> (₽{focusedOzonPricing.highestPriceRUB.toLocaleString()})
                          {" · "}
                          划线价 <strong className="text-foreground">¥{focusedOzonPricing.strikePriceRMB}</strong> (₽{focusedOzonPricing.strikePriceRUB.toLocaleString()})
                        </span>
                      )}
                      {input.listingFees?.backendPriceRMB ? (
                        <span>本档计费后台价 <strong className="text-foreground">¥{input.listingFees.backendPriceRMB.toFixed(2)}</strong></span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {focusedOzonPricing?.isValid && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="compact"
                          onClick={() => onCopyOzonPrice?.(`${focusedTier.label} 最高价格`, String(focusedOzonPricing.highestPriceRMB))}
                          className="gap-1"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>复制推导最高价</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="compact"
                          onClick={() => onCopyOzonPrice?.(`${focusedTier.label} 划线价`, String(focusedOzonPricing.strikePriceRMB))}
                          className="gap-1"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>复制划线价</span>
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="default"
                      size="compact"
                      onClick={() => applyTierPrice(activeFocusIndex, focusedTier.priceRMB, focusedTier.channelId)}
                      className="gap-1"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{activeFocusIndex === displaySelectedTierIndex ? "已采纳此档" : "采纳此档售价"}</span>
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. 下一步运营建议 5 栏条 */}
      <Card className="border-amber-300/80 bg-gradient-to-r from-amber-50/70 to-card">
        <CardContent className="p-3.5">
          <div className="grid gap-3 md:grid-cols-[86px_repeat(5,1fr)]">
            <div className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Lightbulb className="h-4 w-4 shrink-0 text-amber-500" />
              <span>下一步建议</span>
            </div>
            {[
              { label: "建议售价", value: preferredPricingOption ? `¥${preferredPricingOption.priceRMB.toFixed(2)}` : "—", sub: PRICING_PREFERENCES[pricingPreference].label, tone: "text-primary" },
              { label: "推荐物流", value: selectedShippingName, sub: "性价比优先", tone: "text-foreground" },
              {
                label: "广告上限",
                value: profitEstimateIssue ? "待估" : `¥${breakEvenAdCost.toFixed(2)}`,
                sub: profitEstimateIssue ?? `保本 ACOS ${breakEvenAcosLimit.toFixed(1)}%，剩余 ¥${targetProfitAdRoom.toFixed(2)}`,
                tone: result.adRiskControl?.isOverBudget ? "text-red-600" : "text-amber-600",
              },
              { label: "主要风险", value: shippingChannels.available.length === 0 ? "物流不可发" : profitEstimateIssue ? "成本待估" : result.isVolumetric ? "计抛偏高" : planningMargin < 10 ? "利润偏低" : "关注汇率", sub: "建议复核方案", tone: "text-amber-700" },
              { label: "优化方向", value: profitEstimateIssue ? "补齐计费参数" : planningProfit >= 0 ? "降低采购成本" : "提高售价", sub: "提升利润空间", tone: getFinanceTextClass(planningProfit) },
            ].map((item) => (
              <div key={item.label} className="border-l border-amber-200 pl-3 first:border-l-0 first:pl-0">
                <div className="text-[11px] font-bold text-muted-foreground">{item.label}</div>
                <div className={`mt-0.5 truncate text-sm font-extrabold tabular-nums ${item.tone}`}>{item.value}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{item.sub}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
