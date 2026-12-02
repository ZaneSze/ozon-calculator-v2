"use client";

import { useState, useMemo, useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Package, Megaphone, Tag, AlertTriangle, DollarSign, Lock, Unlock, ChevronDown, Receipt, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { useDataHub } from "@/lib/data-hub-context";
import { CalculationInput, CalculationResult, ShippingChannel } from "@/lib/types";
import { OzonPriceSettings } from "@/components/ozon-price-settings";
import { ListingFeeOptions } from "@/components/listing-fee-options";
import { AfterSalesOptions } from "@/components/after-sales-options";
import { isProfitMarginBelowThreshold } from "@/lib/profit-threshold";
import { WeightWithKg } from "@/components/weight-with-kg";
import { calculateOriginalPrice, normalizePromotionDiscount } from "@/lib/calculator";
import { calculateImportVat, compareVatThreshold, CUSTOMS_POLICY_SOURCES, DUTY_FREE_EUR, IMPORT_VAT_START, importTaxPendingMessage, resolveCustomsDutyEnabled, resolveCustomsDutyMode, type ImportVatSettings } from "@/lib/import-vat";
import { convertCurrency, type Currency, type ExchangeRates } from "@/lib/exchange-rates";
import { getRiskAdjustedRevenueRMB, getRiskAdjustedRubPerCny } from "@/lib/currency";

/**
 * 🔹 全局汇率转换准则 (Exchange Rate Conversion Rules)
 * ========================================================
 * 定义: exchangeRate = 1 人民币可以兑换多少卢布 (例如: 12.0)
 * 
 * 方向 A: 人民币 ➔ 卢布 (CNY → RUB): val * exchangeRate
 * 方向 B: 卢布 ➔ 人民币 (RUB → CNY): val / exchangeRate
 * 
 * 禁止: 任何反向逻辑 (如 val / exchangeRate 用于 CNY→RUB)
 * ========================================================
 */

// 🔹 计费信息类型（用于计抛预警同步）
interface BillingInfo {
  mode: string;
  billingWeight: number;
  actualWeight: number;
  volumetricWeight: number;
  isVolumetric: boolean;
  divisor: number;
}

interface InputPanelProps {
  input: CalculationInput;
  onInputChange: (input: CalculationInput) => void;
  // 🔹 竞品价格（用于对比显示）- 简化为单个值
  rivalPrice?: number;
  rivalCurrency?: 'RMB' | 'RUB';
  currentProfitMargin?: number; // 当前实际利润率 (%)
  pricingTargetMargin: number;
  onPricingTargetChange: (target: number) => void;
  onApplyTwentyPercent: () => void;
  onOpenPricingRecommendations: () => void;
  onReset?: () => void; // 一键重置回调
  afterSalesCosts?: CalculationResult["costs"];
  afterSalesSentLossReady?: boolean;
  // 广告风控数据
  adRiskControl?: {
    breakEvenACOS: number;
    currentACOS: number;
    isOverBudget: boolean;
    cvrSensitivity?: {
      costReduction: number;
      profitIncreasePercent: number;
      currentCost: number;
      newCost: number;
    };
  };
  // 🔹 物流数据（用于检测功能依赖）
  shippingData?: ShippingChannel[];
  // 🔹 选中物流渠道计费信息（用于计抛预警同步）
  selectedBillingInfo?: BillingInfo | null;
  // 🔹 利润率锁定：null=未锁定, 数字=锁定的利润率值(%)
  lockedMargin?: number | null;
  onToggleMarginLock?: () => void;
  onCopyOzonPrice?: (label: string, value: string) => void;
  onOpenExchangeRates: () => void;
}

type CategorySearchLevel = "一级" | "二级" | "三级";

interface CategorySearchResult {
  id: string;
  level: CategorySearchLevel;
  matchedLevel: CategorySearchLevel;
  matchedLabel: string;
  primary: string;
  secondary: string;
  tertiary: string;
  pathLabel: string;
}

function normalizeCategorySearchText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, "");
}

/** 将搜索词按空格拆分为多个 token，每个 token 独立归一化（去空格、小写） */
function tokenizeCategorySearch(value: string): string[] {
  return value
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/\s+/g, ""))
    .filter(Boolean);
}

/** 判断归一化后的文本是否匹配所有 token（AND 逻辑） */
function matchesAllTokens(normalizedText: string, tokens: string[]): boolean {
  return tokens.every((token) => normalizedText.includes(token));
}

function numberInputValue(value: number | null | undefined): number | "" {
  return value === null || value === undefined || Number.isNaN(value) ? "" : value;
}

function optionalNumberInputValue(value: string): number | null {
  if (value === "") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function TargetPriceInput({ currency, priceRMB, rates, onChange, className }: {
  currency: Currency;
  priceRMB: number;
  rates: ExchangeRates;
  onChange: (priceRMB: number) => void;
  className: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayedPrice = convertCurrency(priceRMB, "CNY", currency, rates);
  const needsEuroRate = currency === "EUR" && rates.rubPerEur === undefined;
  const formatted = displayedPrice && displayedPrice > 0 ? Number(displayedPrice.toFixed(2)) : "";

  return (
    <Input
      id={`target-price-${currency === "CNY" ? "rmb" : currency.toLowerCase()}`}
      type="number"
      min="0"
      step="0.01"
      disabled={needsEuroRate}
      value={draft ?? formatted}
      placeholder={needsEuroRate ? "需欧元汇率" : "0"}
      className={className}
      onBlur={() => setDraft(null)}
      onChange={(event) => {
        const { value, valueAsNumber, validity } = event.currentTarget;
        setDraft(value);
        if (validity.badInput) return;
        const price = convertCurrency(value === "" ? 0 : valueAsNumber, currency, "CNY", rates);
        if (price !== undefined) onChange(price);
      }}
    />
  );
}

/** 状态色标：开=绿色 / 关=灰色 */
function StatusColor({ on, label }: { on: boolean; label: string }) {
  return (
    <span className={`font-semibold ${on ? "text-green-600" : "text-gray-400"}`}>
      {label}{on ? "开" : "关"}
    </span>
  );
}

function Section({
  id,
  title,
  summary,
  icon,
  defaultOpen = true,
  openSections,
  setOpenSections,
  children,
}: {
  id: string;
  title: string;
  summary: ReactNode;
  icon: ReactNode;
  defaultOpen?: boolean;
  openSections: Record<string, boolean>;
  setOpenSections: Dispatch<SetStateAction<Record<string, boolean>>>;
  children: ReactNode;
}) {
  const isOpen = openSections[id] ?? defaultOpen;
  return (
    <details
      open={isOpen}
      className="group rounded-xl border-[1.5px] border-border bg-card text-card-foreground shadow-panel"
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpenSections((current) => current[id] === nextOpen ? current : { ...current, [id]: nextOpen });
      }}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-sm font-bold transition-colors hover:bg-secondary group-open:rounded-b-none">
        <span className="flex min-w-0 items-center gap-2 [&>svg]:text-primary">
          {icon}
          <span className="shrink-0">{title}</span>
          <span className="truncate text-[11px] font-medium text-muted-foreground">{summary}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border-[1.5px] border-primary/35 bg-accent px-2 py-0.5 text-[11px] font-semibold text-primary">
          <span>{isOpen ? "收起" : "展开"}</span>
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

export function InputPanel({ input, onInputChange, rivalPrice, rivalCurrency = 'RMB', currentProfitMargin, pricingTargetMargin, onPricingTargetChange, onApplyTwentyPercent, onOpenPricingRecommendations, onReset, adRiskControl, afterSalesCosts, afterSalesSentLossReady, shippingData = [], selectedBillingInfo, lockedMargin = null, onToggleMarginLock, onCopyOzonPrice, onOpenExchangeRates }: InputPanelProps) {
  const { getCategories } = useDataHub();
  const categories = useMemo(() => getCategories(), [getCategories]);
  const [categorySearch, setCategorySearch] = useState("");
  const [categorySearchFocused, setCategorySearchFocused] = useState(false);
  const categorySearchInputRef = useRef<HTMLInputElement>(null);
  
  // 🔹 检测物流表功能依赖
  const hasBatteryMapping = useMemo(() => {
    return shippingData.some(channel => channel.batteryAllowed !== false);
  }, [shippingData]);
  
  const hasLiquidMapping = useMemo(() => {
    return shippingData.some(channel => channel.liquidAllowed !== false);
  }, [shippingData]);
  
  const [targetMarginDraft, setTargetMarginDraft] = useState<string | null>(null);

  // 🔹 计抛预警逻辑
  // 仅当：1) 选中的渠道支持计抛 2) 计费重 > 实重 时显示
  const isVolumetricWarning = selectedBillingInfo?.isVolumetric === true;
  const volWarningActive = isVolumetricWarning && (selectedBillingInfo?.billingWeight || 0) > (selectedBillingInfo?.actualWeight || 0);
  const billingWeight = selectedBillingInfo?.billingWeight || 0;
  const actualWeight = selectedBillingInfo?.actualWeight || input.weight;
  const volumetricWeight = selectedBillingInfo?.volumetricWeight || 0;
  const divisor = selectedBillingInfo?.divisor ?? 12000;

  const updateField = <K extends keyof CalculationInput>(key: K, value: CalculationInput[K]) => {
    onInputChange({ ...input, [key]: value });
  };

  const handlePrimaryCategoryChange = (primary: string) => {
    const cat = categories.find((c) => c.primary === primary);
    const secondary = cat?.secondary[0]?.name || "";
    const tertiary = cat?.secondary[0]?.tertiary[0] || "";
    onInputChange({ ...input, primaryCategory: primary, secondaryCategory: secondary, tertiaryCategory: tertiary });
  };

  const selectedCategory = categories.find((c) => c.primary === input.primaryCategory);
  const selectedSecondaryCategory = selectedCategory?.secondary.find((sec) => sec.name === input.secondaryCategory);
  const showTertiaryCategory = (selectedSecondaryCategory?.tertiary.length || 0) > 0;
  const handleSecondaryCategoryChange = (secondary: string) => {
    const sec = selectedCategory?.secondary.find((item) => item.name === secondary);
    onInputChange({ ...input, secondaryCategory: secondary, tertiaryCategory: sec?.tertiary[0] || "" });
  };

  const categorySearchResults = useMemo<CategorySearchResult[]>(() => {
    const tokens = tokenizeCategorySearch(categorySearch.trim());
    if (tokens.length === 0) return [];

    const results: CategorySearchResult[] = [];

    categories.forEach((cat) => {
      const primaryNorm = normalizeCategorySearchText(cat.primary);
      if (matchesAllTokens(primaryNorm, tokens)) {
        const firstSecondary = cat.secondary[0];
        results.push({
          id: `primary:${cat.primary}`,
          level: "一级",
          matchedLevel: "一级",
          matchedLabel: cat.primary,
          primary: cat.primary,
          secondary: firstSecondary?.name || "",
          tertiary: firstSecondary?.tertiary[0] || "",
          pathLabel: cat.primary,
        });
      }

      cat.secondary.forEach((sec) => {
        const secNorm = normalizeCategorySearchText(sec.name);
        // 匹配条件：所有 token 都在二级类目中，或所有 token 分散在一级+二级中
        const secPathNorm = primaryNorm + secNorm;
        if (matchesAllTokens(secNorm, tokens) || matchesAllTokens(secPathNorm, tokens)) {
          results.push({
            id: `secondary:${cat.primary}:${sec.name}`,
            level: "二级",
            matchedLevel: "二级",
            matchedLabel: sec.name,
            primary: cat.primary,
            secondary: sec.name,
            tertiary: sec.tertiary[0] || "",
            pathLabel: `${cat.primary} > ${sec.name}`,
          });
        }

        sec.tertiary.forEach((ter) => {
          const terNorm = normalizeCategorySearchText(ter);
          const terPathNorm = primaryNorm + secNorm + terNorm;
          // 匹配条件：所有 token 都在三级类目中，或分散在完整路径中
          if (matchesAllTokens(terNorm, tokens) || matchesAllTokens(terPathNorm, tokens)) {
            results.push({
              id: `tertiary:${cat.primary}:${sec.name}:${ter}`,
              level: "三级",
              matchedLevel: "三级",
              matchedLabel: ter,
              primary: cat.primary,
              secondary: sec.name,
              tertiary: ter,
              pathLabel: `${cat.primary} > ${sec.name} > ${ter}`,
            });
          }
        });
      });
    });

    return results;
  }, [categories, categorySearch]);

  const showCategorySearchResults = categorySearchFocused && categorySearch.trim().length > 0;

  const handleCategorySearchSelect = (result: CategorySearchResult) => {
    onInputChange({
      ...input,
      primaryCategory: result.primary,
      secondaryCategory: result.secondary,
      tertiaryCategory: result.tertiary,
    });
    setCategorySearch("");
    setCategorySearchFocused(true);
    window.setTimeout(() => {
      categorySearchInputRef.current?.focus();
    }, 0);
  };

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    pricing: true,
    product: true,
    cost: true,
    ads: false,
    tax: false,
  });

  // 🔹 挂载后从 localStorage 恢复折叠状态（避免 SSR 水合不匹配）
  useEffect(() => {
    try {
      const saved = localStorage.getItem("input-panel-sections-v2");
      if (saved) setOpenSections(JSON.parse(saved));
    } catch { /* 忽略解析错误 */ }
  }, []);

  // 🔹 持久化折叠状态
  useEffect(() => {
    localStorage.setItem("input-panel-sections-v2", JSON.stringify(openSections));
  }, [openSections]);

  const cpcBillingMode = input.cpcBillingMode || "bidCvr";
  const cpcSalesCostRMB = input.targetPriceRMB > 0 ? input.targetPriceRMB * ((input.cpcSalesPercent || 0) / 100) : 0;
  const starPlanCostRMB = input.starPlanEnabled && input.targetPriceRMB > 0 ? input.targetPriceRMB * ((input.starPlanRate ?? 1.5) / 100) : 0;
  const ozonPremiumCostRMB = input.ozonPremiumEnabled && input.targetPriceRMB > 0 ? input.targetPriceRMB * ((input.ozonPremiumRate ?? 2.5) / 100) : 0;
  const cpcBidCostRUB = input.cpcConversionRate > 0 ? input.cpcBid / (input.cpcConversionRate / 100) : 0;
  const cpcBidCostRMB = input.exchangeRate > 0 ? cpcBidCostRUB / input.exchangeRate : 0;
  const priceRates = { rubPerCny: input.exchangeRate, rubPerEur: input.importVat?.rubPerEur };
  const changeRivalCurrency = (currency: "RMB" | "RUB") => {
    if (currency === rivalCurrency) return;
    const from = rivalCurrency === "RUB" ? "RUB" : "CNY";
    const to = currency === "RUB" ? "RUB" : "CNY";
    const price = convertCurrency(rivalPrice ?? 0, from, to, priceRates);
    if (price !== undefined) onInputChange({ ...input, rivalPrice: price, rivalCurrency: currency });
  };

  return (
    <div className="space-y-2.5 pr-1">

      {/* 模块 1：定价与目标利润率（高频置顶） */}
      <Section
        id="pricing"
        title="定价与目标利润率"
        summary={(
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span>¥{input.targetPriceRMB || 0}</span>
            <span className="text-muted-foreground/50">·</span>
            <span>目标 {pricingTargetMargin}%</span>
          </span>
        )}
        icon={<Tag className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2.5">
          {/* 三种货币输入统一折为人民币后参与利润计算 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="target-price-rmb" className="text-xs font-semibold">目标售价 (RMB)</Label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">¥</span>
                <TargetPriceInput currency="CNY" priceRMB={input.targetPriceRMB} rates={priceRates}
                  onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 pl-6 text-sm tabular-nums" />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="target-price-rub" className="text-xs font-semibold">目标售价 (RUB)</Label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">₽</span>
                <TargetPriceInput currency="RUB" priceRMB={input.targetPriceRMB} rates={priceRates}
                  onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 pl-6 text-sm tabular-nums" />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="target-price-eur" className="text-xs font-semibold">目标售价 (EUR)</Label>
            <TargetPriceInput currency="EUR" priceRMB={input.targetPriceRMB} rates={priceRates}
              onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 w-32 text-sm tabular-nums" />
          </div>

          {/* 目标利润率 + 20% 反推 + 锁定 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold">目标利润率 (%)</Label>
              <Button type="button" variant="tint" size="xs" onClick={onOpenPricingRecommendations}>
                查看智能定价推荐
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">%</span>
                <Input
                  aria-label="目标利润率"
                  type="number"
                  min="-99"
                  max="99"
                  step="0.01"
                  value={lockedMargin === null ? (targetMarginDraft ?? pricingTargetMargin) : pricingTargetMargin}
                  onBlur={() => setTargetMarginDraft(null)}
                  onChange={(e) => {
                    setTargetMarginDraft(e.target.value);
                    if (Number.isFinite(e.target.valueAsNumber)) onPricingTargetChange(e.target.valueAsNumber);
                  }}
                  className={`h-8 pl-6 text-sm tabular-nums ${lockedMargin !== null ? "cursor-not-allowed bg-amber-50/50" : ""}`}
                  placeholder="0"
                  disabled={lockedMargin !== null}
                />
              </div>
              <Button
                type="button"
                variant="default"
                size="compact"
                disabled={lockedMargin !== null && lockedMargin !== 20}
                onClick={() => {
                  setTargetMarginDraft(null);
                  onApplyTwentyPercent();
                }}
                aria-label="按 20% 反推并填入售价"
                title="按 20% 目标利润率反推并填入最低达标售价"
                className="shrink-0 gap-1"
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>20% 反推</span>
              </Button>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant={lockedMargin !== null ? "tint" : "outline"}
                      size="compact"
                      onClick={onToggleMarginLock}
                      aria-label={lockedMargin === null ? "锁定目标利润率" : "解锁目标利润率"}
                      aria-pressed={lockedMargin !== null}
                      className="shrink-0 gap-1"
                    >
                      {lockedMargin !== null ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      <span>{lockedMargin !== null ? "已锁" : "锁定"}</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={8} className="z-[9999] max-w-xs border border-border bg-popover p-3 shadow-lg">
                    <p className="text-xs text-popover-foreground">
                      {lockedMargin !== null ? "已锁定推荐目标，点击解锁后可编辑。" : "固定推荐目标。手动修改利润率只更新建议，20% 快捷按钮会反推并填入售价。"}
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          </div>

          <OzonPriceSettings
            settings={input.pricingSettings}
            targetPriceRMB={input.targetPriceRMB}
            exchangeRate={input.exchangeRate}
            onChange={(settings) => updateField("pricingSettings", settings)}
            onCopy={onCopyOzonPrice}
          />
          <ListingFeeOptions input={input} onChange={(fees) => updateField("listingFees", fees)} />

          {/* 组内次级折叠：竞品对比 · 预警阈值 · 大促折扣 */}
          <details className="group/extra rounded-lg border border-border bg-secondary">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 text-xs font-semibold text-foreground hover:bg-accent/50">
              <span>竞品 · 预警阈值 · 大促折扣</span>
              <span className="inline-flex items-center gap-1 rounded border-[1.5px] border-primary/30 bg-card px-1.5 py-0.5 text-[10.5px] font-semibold text-primary">
                <span>{rivalPrice && rivalPrice > 0 ? `竞品${rivalCurrency === "RUB" ? "₽" : "¥"}${rivalPrice}` : "阈值"}{input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined ? ` ${input.profitWarningThreshold}%` : ""}</span>
                <ChevronDown className="h-3 w-3 transition-transform group-open/extra:rotate-180" />
              </span>
            </summary>
            <div className="space-y-2.5 border-t border-border p-2.5">
              {/* 竞品价格对比 */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">竞品售价</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={numberInputValue(rivalPrice)}
                    onChange={(e) => updateField("rivalPrice", parseFloat(e.target.value) || 0)}
                    className="h-8 flex-1 text-sm tabular-nums"
                    placeholder="输入竞品售价"
                  />
                  <div className="seg-tray">
                    <Button
                      type="button"
                      variant="segmented"
                      size="xs"
                      data-active={rivalCurrency === "RMB"}
                      aria-pressed={rivalCurrency === "RMB"}
                      onClick={() => changeRivalCurrency("RMB")}
                    >
                      ¥
                    </Button>
                    <Button
                      type="button"
                      variant="segmented"
                      size="xs"
                      data-active={rivalCurrency === "RUB"}
                      aria-pressed={rivalCurrency === "RUB"}
                      onClick={() => changeRivalCurrency("RUB")}
                    >
                      ₽
                    </Button>
                  </div>
                </div>
                {rivalPrice && rivalPrice > 0 && input.targetPriceRMB > 0 && (() => {
                  const rivalInRMB = rivalCurrency === "RUB" ? rivalPrice / input.exchangeRate : rivalPrice;
                  const diff = input.targetPriceRMB - rivalInRMB;
                  if (Math.abs(diff) < 0.005) return <div className="rounded-md bg-card p-2 text-xs">与竞品同价</div>;
                  const isHigher = diff > 0;
                  return (
                    <div className={`rounded-md p-2 text-xs font-medium ${isHigher ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>
                      {isHigher ? "⚠️ 高于竞品" : "✓ 低于竞品"} ¥{Math.abs(diff).toFixed(2)}
                    </div>
                  );
                })()}
              </div>

              {/* 利润预警阈值 & 预留大促折扣 */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">利润预警阈值 (%)</Label>
                  <Input
                    type="number"
                    min="0"
                    max="99"
                    step="1"
                    value={input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined ? input.profitWarningThreshold : ""}
                    onChange={(e) => updateField("profitWarningThreshold", optionalNumberInputValue(e.target.value))}
                    className="h-8 text-sm tabular-nums"
                    placeholder="留空关闭"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">预留大促折扣 (%)</Label>
                  <Input
                    type="number"
                    min="0"
                    max="99"
                    step="1"
                    value={numberInputValue(input.promotionDiscount)}
                    onChange={(e) => updateField("promotionDiscount", normalizePromotionDiscount(parseFloat(e.target.value) || 0))}
                    className="h-8 text-sm tabular-nums"
                  />
                </div>
              </div>
              {input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined && currentProfitMargin !== undefined && (
                <div className={`rounded-md border p-2 text-xs font-medium ${!isProfitMarginBelowThreshold(currentProfitMargin, input.profitWarningThreshold) ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                  当前 {currentProfitMargin.toFixed(1)}% {!isProfitMarginBelowThreshold(currentProfitMargin, input.profitWarningThreshold) ? "✓ 达标" : "⚠️ 低于阈值"}
                </div>
              )}
              {input.promotionDiscount > 0 && input.targetPriceRMB > 0 && (
                <div className="rounded-md bg-card p-2 text-xs text-muted-foreground">
                  <span className="font-medium">划线原价:</span>{" "}
                  ¥{calculateOriginalPrice(input.targetPriceRMB, input.promotionDiscount).toFixed(2)}
                  {" "}(≈{(calculateOriginalPrice(input.targetPriceRMB, input.promotionDiscount) * input.exchangeRate).toFixed(0)} ₽)
                </div>
              )}
            </div>
          </details>
        </div>
      </Section>

      {/* 模块 2：商品属性与尺寸 */}
      <Section
        id="product"
        title="商品与尺寸"
        summary={(
          <span className="inline-flex min-w-0 items-center gap-1">
            <span className="truncate">{input.length}×{input.width}×{input.height}cm ·</span>
            <WeightWithKg weightG={input.weight} />
          </span>
        )}
        icon={<Package className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2.5">
          <div className="relative space-y-1.5">
            <Label className="text-xs font-semibold">类目搜索</Label>
            <Input
              ref={categorySearchInputRef}
              type="text"
              value={categorySearch}
              onChange={(event) => {
                setCategorySearch(event.target.value);
                setCategorySearchFocused(true);
              }}
              onFocus={() => setCategorySearchFocused(true)}
              onBlur={() => setCategorySearchFocused(false)}
              className="h-8 text-sm"
              placeholder="搜索类目（多词用空格分隔）"
              autoComplete="off"
            />
            {showCategorySearchResults && (
              <div className="absolute left-0 top-full z-[60] mt-1 max-h-80 w-[min(42rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-xl">
                {categorySearchResults.length > 0 ? (
                  <div className="space-y-1">
                    {categorySearchResults.map((result) => (
                      <button
                        key={result.id}
                        type="button"
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onClick={() => {
                          handleCategorySearchSelect(result);
                        }}
                        className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent focus:bg-accent focus:outline-none"
                      >
                        <span className="mt-0.5 shrink-0 rounded border border-primary/30 bg-accent px-1.5 py-0.5 text-[10px] font-bold text-primary">
                          {result.level}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block whitespace-normal break-words text-xs font-bold leading-snug text-foreground">
                            {result.matchedLabel}
                          </span>
                          <span className="mt-0.5 block whitespace-normal break-words text-[10px] leading-snug text-muted-foreground">
                            {result.pathLabel}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="px-2 py-3 text-center text-xs text-muted-foreground">未找到匹配类目</div>
                )}
              </div>
            )}
          </div>

          <div className={`grid gap-2 ${showTertiaryCategory ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-2"}`}>
            <div className={`space-y-1 ${showTertiaryCategory ? "xl:col-span-1" : ""}`}>
              <Label className="text-xs">一级类目</Label>
              <Select value={input.primaryCategory} onValueChange={handlePrimaryCategoryChange}>
                <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-xs [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
                  <SelectValue placeholder="选择一级类目" />
                </SelectTrigger>
                <SelectContent className="w-[min(28rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]">
                  {categories.map((cat) => (
                    <SelectItem key={cat.primary} value={cat.primary} className="whitespace-normal break-words leading-snug">
                      {cat.primary}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className={`space-y-1 ${showTertiaryCategory ? "xl:col-span-1" : ""}`}>
              <Label className="text-xs">二级类目</Label>
              <Select
                value={input.secondaryCategory}
                onValueChange={handleSecondaryCategoryChange}
              >
                <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-xs [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
                  <SelectValue placeholder="选择二级类目" />
                </SelectTrigger>
                <SelectContent className="w-[min(38rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]">
                  {selectedCategory?.secondary.map((sec) => (
                    <SelectItem key={sec.name} value={sec.name} className="whitespace-normal break-words leading-snug">
                      {sec.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {showTertiaryCategory && (
              <div className="space-y-1 xl:col-span-2">
                <Label className="text-xs">三级类目</Label>
                <Select
                  value={input.tertiaryCategory || selectedSecondaryCategory?.tertiary[0] || ""}
                  onValueChange={(v) => updateField("tertiaryCategory", v)}
                >
                  <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-xs [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
                    <SelectValue placeholder="选择三级类目" />
                  </SelectTrigger>
                  <SelectContent className="w-[min(42rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]">
                    {selectedSecondaryCategory?.tertiary.map((ter) => (
                      <SelectItem key={ter} value={ter} className="whitespace-normal break-words leading-snug">
                        {ter}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">长 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.length || input.length === 0 ? input.length : ""}
                onChange={(e) => updateField("length", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">宽 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.width || input.width === 0 ? input.width : ""}
                onChange={(e) => updateField("width", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">高 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.height || input.height === 0 ? input.height : ""}
                onChange={(e) => updateField("height", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">实际物理重量 (g)</Label>
            <Input
              type="number"
              min="0"
              step="1"
              value={input.weight || input.weight === 0 ? input.weight : ""}
              onChange={(e) => updateField("weight", parseFloat(e.target.value) || 0)}
              className="h-8 text-sm tabular-nums"
            />
            <div className="text-[11px] text-muted-foreground">
              当前重量：<WeightWithKg weightG={input.weight} />
            </div>
            {volWarningActive && selectedBillingInfo && (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="flex-1">
                  <div className="text-xs font-bold text-amber-800">⚠️ 计抛预警</div>
                  <div className="mt-1 text-xs text-amber-700">
                    <div className="flex flex-wrap items-center gap-1">
                      <span>抛重</span>
                      <span className="rounded bg-amber-200 px-1.5 font-bold">
                        <WeightWithKg weightG={selectedBillingInfo.volumetricWeight} kgClassName="text-amber-700/75" />
                      </span>
                      <span>&gt; 实重</span>
                      <span className="rounded bg-amber-200 px-1.5 font-bold">
                        <WeightWithKg weightG={selectedBillingInfo.actualWeight} kgClassName="text-amber-700/75" />
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span>计费重:</span>
                      <span className="font-bold">
                        <WeightWithKg weightG={selectedBillingInfo.billingWeight} kgClassName="text-amber-700/75" />
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 rounded bg-amber-50 p-1 text-[10px] text-amber-600">
                    <span className="font-mono">{input.length}×{input.width}×{input.height} / {divisor} × 1000 =</span>
                    <WeightWithKg weightG={selectedBillingInfo.volumetricWeight} kgClassName="text-amber-700/75" />
                  </div>
                </div>
              </div>
            )}
            {!volWarningActive && input.weight > 0 && selectedBillingInfo && (
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                <span>抛重</span>
                <WeightWithKg weightG={selectedBillingInfo.volumetricWeight} />
                <span>≤ 实重</span>
                <WeightWithKg weightG={selectedBillingInfo.actualWeight} />
                <span>，按实重计费</span>
              </div>
            )}
            {!selectedBillingInfo && input.weight > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                <span>抛重</span>
                <WeightWithKg weightG={input.length * input.width * input.height / 12000 * 1000} />
                <span>≤ 实重</span>
                <WeightWithKg weightG={input.weight} />
              </div>
            )}
          </div>

          {/* 真实滑动开关：带电 / 含液 */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-secondary p-2">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-xs font-semibold">带电</span>
              <span className="inline-flex items-center gap-1.5">
                <Switch
                  aria-label="是否带电"
                  checked={input.hasBattery}
                  onCheckedChange={(checked) => updateField("hasBattery", checked)}
                />
                <span className={`text-[11px] font-bold ${input.hasBattery ? "text-primary" : "text-muted-foreground"}`}>
                  {input.hasBattery ? "开" : "关"}
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-xs font-semibold">含液</span>
              <span className="inline-flex items-center gap-1.5">
                <Switch
                  aria-label="是否含液"
                  checked={input.hasLiquid}
                  onCheckedChange={(checked) => updateField("hasLiquid", checked)}
                />
                <span className={`text-[11px] font-bold ${input.hasLiquid ? "text-primary" : "text-muted-foreground"}`}>
                  {input.hasLiquid ? "开" : "关"}
                </span>
              </span>
            </label>
          </div>
        </div>
      </Section>

      {/* 模块 3：采购与履约成本（含从顶栏迁入的提现与支付费率） */}
      <Section
        id="cost"
        title="采购与履约成本"
        summary={`采购 ¥${input.purchaseCost || 0} · ${input.afterSales ? (input.afterSales.mode === "detailed" ? "精细售后" : "总体售后") : `退货 ${input.returnRate || 0}%`} · 提现${input.withdrawalFee}%`}
        icon={<DollarSign className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">采购成本 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.purchaseCost)}
                onChange={(e) => updateField("purchaseCost", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">国内头程 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.domesticShipping)}
                onChange={(e) => updateField("domesticShipping", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">包装杂费 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.packagingFee)}
                onChange={(e) => updateField("packagingFee", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">多件装数量</Label>
              <Input
                type="number"
                min="1"
                max="100"
                step="1"
                value={input.multiItemCount || 1}
                onChange={(e) => updateField("multiItemCount", Math.max(1, parseInt(e.target.value) || 1))}
                className="h-8 text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">提现费率 (%)</Label>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={numberInputValue(input.withdrawalFee)}
                onChange={(e) => updateField("withdrawalFee", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">支付手续费 (%)</Label>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={numberInputValue(input.paymentFee)}
                onChange={(e) => updateField("paymentFee", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm tabular-nums"
              />
            </div>
          </div>

          <AfterSalesOptions input={input} costs={afterSalesCosts} sentLossReady={afterSalesSentLossReady}
            onChange={(settings) => updateField("afterSales", settings)} />
        </div>
      </Section>

      {/* 模块 4：广告推广（默认折叠，真实拨动开关 + CPC 双模式） */}
      <Section
        id="ads"
        title="广告推广"
        summary={(
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <StatusColor on={input.cpaEnabled} label="CPA" />
            <span className="text-muted-foreground/50">/</span>
            <StatusColor on={input.cpcEnabled} label="CPC" />
            <span className="text-muted-foreground/50">/</span>
            <StatusColor on={input.starPlanEnabled} label="星星" />
            <span className="text-muted-foreground/50">/</span>
            <StatusColor on={input.ozonPremiumEnabled} label="Premium" />
          </span>
        )}
        icon={<Megaphone className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen={false}
      >
        <div className="space-y-2.5">
          {/* CPA */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">按订单推广 (CPA)</Label>
              <span className="inline-flex items-center gap-2">
                <Switch
                  aria-label={input.cpaEnabled ? "关闭CPA广告" : "开启CPA广告"}
                  checked={input.cpaEnabled}
                  onCheckedChange={(checked) => updateField("cpaEnabled", checked)}
                />
                <span className={`text-[11px] font-bold ${input.cpaEnabled ? "text-primary" : "text-muted-foreground"}`}>
                  {input.cpaEnabled ? "已开启" : "已关闭"}
                </span>
              </span>
            </div>
            <div className={`transition-opacity ${input.cpaEnabled ? "opacity-100" : "pointer-events-none opacity-45"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={numberInputValue(input.cpaRate)}
                  onChange={(e) => updateField("cpaRate", parseFloat(e.target.value) || 0)}
                  className="h-8 w-20 text-sm tabular-nums"
                  disabled={!input.cpaEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.cpaEnabled && input.cpaRate > 0 && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                    广告费: {input.cpaRate}%×售价
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* CPC */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">按点击推广 (CPC)</Label>
              <span className="inline-flex items-center gap-2">
                <Switch
                  aria-label={input.cpcEnabled ? "关闭CPC广告" : "开启CPC广告"}
                  checked={input.cpcEnabled}
                  onCheckedChange={(checked) => updateField("cpcEnabled", checked)}
                />
                <span className={`text-[11px] font-bold ${input.cpcEnabled ? "text-primary" : "text-muted-foreground"}`}>
                  {input.cpcEnabled ? "已开启" : "已关闭"}
                </span>
              </span>
            </div>
            <div className={`space-y-2 transition-opacity ${input.cpcEnabled ? "opacity-100" : "pointer-events-none opacity-45"}`}>
              <div className="seg-tray grid w-full grid-cols-2">
                <Button
                  type="button"
                  variant="segmented"
                  size="xs"
                  data-active={cpcBillingMode === "bidCvr"}
                  onClick={() => updateField("cpcBillingMode", "bidCvr")}
                  disabled={!input.cpcEnabled}
                >
                  竞价/CVR
                </Button>
                <Button
                  type="button"
                  variant="segmented"
                  size="xs"
                  data-active={cpcBillingMode === "salesPercent"}
                  onClick={() => updateField("cpcBillingMode", "salesPercent")}
                  disabled={!input.cpcEnabled}
                >
                  销售额比例
                </Button>
              </div>

              {cpcBillingMode === "salesPercent" ? (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">销售额目标占比</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={numberInputValue(input.cpcSalesPercent)}
                      onChange={(e) => updateField("cpcSalesPercent", parseFloat(e.target.value) || 0)}
                      className="h-8 text-sm tabular-nums"
                      disabled={!input.cpcEnabled}
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">单次竞价 (₽)</Label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">₽</span>
                      <Input
                        type="number"
                        min="0"
                        step="0.1"
                        value={numberInputValue(input.cpcBid)}
                        onChange={(e) => updateField("cpcBid", parseFloat(e.target.value) || 0)}
                        className="h-8 pl-6 text-sm tabular-nums"
                        disabled={!input.cpcEnabled}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">转化率 CVR (%)</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={numberInputValue(input.cpcConversionRate)}
                      onChange={(e) => updateField("cpcConversionRate", parseFloat(e.target.value) || 0)}
                      className="h-8 text-sm tabular-nums"
                      disabled={!input.cpcEnabled}
                    />
                  </div>
                </div>
              )}
              {input.cpcEnabled && cpcBillingMode === "bidCvr" && input.cpcBid > 0 && input.cpcConversionRate > 0 && (
                <div className="flex items-center gap-1 rounded bg-accent px-2 py-1 text-xs text-primary">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-help font-semibold">单均转化成本</span>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={8} className="z-[9999] max-w-xs border border-border bg-popover p-3 shadow-lg">
                        <div className="space-y-1">
                          <p className="text-sm font-medium">单均转化成本 / Cost Per Conversion</p>
                          <p className="text-xs text-muted-foreground">
                            每获得一个订单所需的广告花费（卢布）。计算公式：单次竞价(₽) ÷ 转化率，再折算为人民币
                          </p>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <span className="tabular-nums">: ₽{cpcBidCostRUB.toFixed(2)} (≈¥{cpcBidCostRMB.toFixed(2)})</span>
                </div>
              )}
              {input.cpcEnabled && cpcBillingMode === "salesPercent" && input.cpcSalesPercent > 0 && (
                <div className="flex flex-wrap items-center gap-1 rounded bg-accent px-2 py-1 text-xs text-primary">
                  <span className="font-semibold">单均广告成本</span>
                  <span className="tabular-nums">: ¥{cpcSalesCostRMB.toFixed(2)}</span>
                  <span className="tabular-nums">ACOS {input.cpcSalesPercent.toFixed(1)}%</span>
                </div>
              )}
            </div>
          </div>

          {/* 星星计划 */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-semibold">星星计划</Label>
                <div className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                  支持信用卡分期或积分购买，平台按销售额扣点
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-2">
                <Switch
                  aria-label={input.starPlanEnabled ? "关闭星星计划" : "开启星星计划"}
                  checked={input.starPlanEnabled}
                  onCheckedChange={(checked) => updateField("starPlanEnabled", checked)}
                />
                <span className={`text-[11px] font-bold ${input.starPlanEnabled ? "text-primary" : "text-muted-foreground"}`}>
                  {input.starPlanEnabled ? "已开启" : "已关闭"}
                </span>
              </span>
            </div>
            <div className={`transition-opacity ${input.starPlanEnabled ? "opacity-100" : "pointer-events-none opacity-45"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.starPlanRate ?? 1.5)}
                  onChange={(e) => updateField("starPlanRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm tabular-nums"
                  disabled={!input.starPlanEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.starPlanEnabled && (input.starPlanRate ?? 0) > 0 && (
                  <span className="rounded bg-card px-1.5 py-0.5 text-xs font-medium text-primary">
                    扣费: ¥{starPlanCostRMB.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ozon Premium */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-semibold">Ozon Premium 订阅</Label>
                <div className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                  卖家开通 Premium 后，平台按销售额扣点
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-2">
                <Switch
                  aria-label={input.ozonPremiumEnabled ? "关闭 Ozon Premium" : "开启 Ozon Premium"}
                  checked={input.ozonPremiumEnabled}
                  onCheckedChange={(checked) => updateField("ozonPremiumEnabled", checked)}
                />
                <span className={`text-[11px] font-bold ${input.ozonPremiumEnabled ? "text-primary" : "text-muted-foreground"}`}>
                  {input.ozonPremiumEnabled ? "已开启" : "已关闭"}
                </span>
              </span>
            </div>
            <div className={`transition-opacity ${input.ozonPremiumEnabled ? "opacity-100" : "pointer-events-none opacity-45"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.ozonPremiumRate ?? 2.5)}
                  onChange={(e) => updateField("ozonPremiumRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm tabular-nums"
                  disabled={!input.ozonPremiumEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.ozonPremiumEnabled && (input.ozonPremiumRate ?? 0) > 0 && (
                  <span className="rounded bg-card px-1.5 py-0.5 text-xs font-medium text-primary">
                    扣费: ¥{ozonPremiumCostRMB.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 广告风控面板 */}
          {adRiskControl && (input.cpaEnabled || input.cpcEnabled || input.starPlanEnabled || input.ozonPremiumEnabled) && (
            <div className="space-y-2 border-t border-border pt-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">保本 ACOS:</span>
                <span className="font-semibold tabular-nums">{adRiskControl.breakEvenACOS.toFixed(1)}%</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">当前 ACOS:</span>
                <span className={`font-semibold tabular-nums ${adRiskControl.isOverBudget ? "text-red-600" : ""}`}>
                  {adRiskControl.currentACOS.toFixed(1)}%
                </span>
              </div>
              {adRiskControl.isOverBudget && (
                <div className="flex items-start gap-1.5 rounded border border-red-200 bg-red-50 px-2 py-2 text-xs text-red-600">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="font-medium">当前 ACOS 已超过保本 ACOS，需降广告或提售价。</span>
                </div>
              )}
              {input.cpcEnabled && cpcBillingMode === "bidCvr" && adRiskControl.cvrSensitivity && adRiskControl.cvrSensitivity.costReduction > 0 && (
                <div className="rounded border border-emerald-200 bg-emerald-50 px-2 py-2 text-xs text-emerald-700">
                  💡 提示：若转化率 (CVR) 提升 1%，单均转化成本将下降 ¥{adRiskControl.cvrSensitivity.costReduction.toFixed(2)}
                  {adRiskControl.cvrSensitivity.profitIncreasePercent > 0 && (
                    <span>，净利润提升 {adRiskControl.cvrSensitivity.profitIncreasePercent.toFixed(1)}%</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Section>

      {/* 模块 5：税费配置（默认折叠，展开即见完整 200欧关税/新旧规 + 国内税） */}
      <Section
        id="tax"
        title="税费配置"
        summary={(
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <StatusColor on={Boolean(input.importVat?.enabled)} label="俄VAT" />
            <span className="text-muted-foreground/50">/</span>
            <StatusColor on={resolveCustomsDutyEnabled(input.importVat)} label="关税" />
            <span className="text-muted-foreground/50">/</span>
            <StatusColor on={input.taxEnabled} label="国内税" />
          </span>
        )}
        icon={<Receipt className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen={false}
      >
        <div className="space-y-2.5">
          <ImportVatFields input={input} onChange={(settings) => updateField("importVat", settings)} onOpenExchangeRates={onOpenExchangeRates} />

          {/* 其他税务模拟 */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
            <div className="flex items-center justify-between">
              <div>
                <Label className="text-xs font-semibold">企业自身税费模拟</Label>
                <div className={`mt-0.5 text-[10px] ${input.taxEnabled ? "text-emerald-700" : "text-muted-foreground"}`}>
                  {input.taxEnabled ? "已开启：额外计入下列模拟税费" : "已关闭：俄罗斯进口税费按上方设置独立计入"}
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-2">
                <Switch
                  aria-label={input.taxEnabled ? "关闭税务模拟" : "开启税务模拟"}
                  checked={input.taxEnabled}
                  onCheckedChange={(checked) => updateField("taxEnabled", checked)}
                />
                <span className={`text-[11px] font-bold ${input.taxEnabled ? "text-primary" : "text-muted-foreground"}`}>
                  {input.taxEnabled ? "已开启" : "已关闭"}
                </span>
              </span>
            </div>
            <div className={`grid grid-cols-2 gap-2 ${input.taxEnabled ? "opacity-100" : "opacity-45"}`}>
              <div className="space-y-1">
                <Label htmlFor="business-vat-rate" className="text-xs text-muted-foreground">国内 VAT 模拟税率 (%)</Label>
                <Input
                  id="business-vat-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.vatRate)}
                  onChange={(e) => updateField("vatRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm tabular-nums"
                  disabled={!input.taxEnabled || input.businessTaxRMB !== undefined}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="business-income-tax" className="text-xs text-muted-foreground">企业所得税率 (%)</Label>
                <Input
                  id="business-income-tax"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.corporateTaxRate)}
                  onChange={(e) => updateField("corporateTaxRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm tabular-nums"
                  disabled={!input.taxEnabled}
                />
              </div>
            </div>
            {input.taxEnabled && (
              <div className="space-y-1">
                <Label htmlFor="business-unit-tax" className="text-xs text-muted-foreground">每件自填营业税费（¥，选填）</Label>
                <Input id="business-unit-tax" type="number" min="0" step="0.01" value={input.businessTaxRMB ?? ""}
                  onChange={(event) => {
                    const amount = event.target.valueAsNumber;
                    updateField("businessTaxRMB", Number.isFinite(amount) && amount >= 0 ? amount : undefined);
                  }} className="h-8" />
                <p className="text-xs text-muted-foreground">填写后使用每件税费金额，企业所得税率仍可单独模拟。</p>
              </div>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}

function ImportVatFields({ input, onChange, onOpenExchangeRates }: {
  input: CalculationInput;
  onChange: (settings: ImportVatSettings) => void;
  onOpenExchangeRates: () => void;
}) {
  const settings = input.importVat;
  const enabled = settings?.enabled ?? false;
  const dutyEnabled = resolveCustomsDutyEnabled(settings);
  const band = settings?.valueBand ?? "auto";
  const regime = settings?.regime ?? "planned2027";
  const dutyMode = resolveCustomsDutyMode(settings);
  const dutyPayer = settings?.dutyPayer ?? "buyer";
  const quote = calculateImportVat({
    ...input,
    quoteExchangeRate: input.exchangeRate,
    exchangeRate: getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer),
  }, getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer));
  const patch = (changes: Partial<ImportVatSettings>) => onChange({ ...settings, dutyEnabled, ...changes });
  const optionalAmount = (value: number) => Number.isFinite(value) && value >= 0 ? value : undefined;
  const customsWeight = optionalAmount(settings?.customsWeightGrams ?? NaN) ?? Math.max(0, input.weight);
  const mismatchedBand = quote.regime === "planned2027" && band !== "auto" && quote.goodsValueEUR !== undefined
    && (compareVatThreshold(quote.goodsValueEUR, DUTY_FREE_EUR) > 0) !== (band === "over200");

  return (
    <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
      <p className="text-xs font-semibold">俄罗斯跨境直购进口税费</p>
      <div className="space-y-1">
        <div className="flex min-h-8 items-center justify-between gap-2">
          <Label htmlFor="ozon-import-vat" className="text-xs">进口增值税（VAT）</Label>
          <Switch id="ozon-import-vat" checked={enabled} onCheckedChange={(checked) => patch({ enabled: checked })} />
        </div>
        <div className="flex min-h-8 items-center justify-between gap-2">
          <Label htmlFor="ozon-import-duty" className="text-xs">进口关税</Label>
          <Switch id="ozon-import-duty" checked={dutyEnabled} onCheckedChange={(checked) => patch({ dutyEnabled: checked })} />
        </div>
      </div>
      {(enabled || dutyEnabled) && (
        <div className="space-y-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="ozon-vat-regime" className="text-xs">政策情景</Label>
            <Select value={regime} onValueChange={(value: NonNullable<ImportVatSettings["regime"]>) => patch({ regime: value })}>
              <SelectTrigger id="ozon-vat-regime" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="planned2027">按新规正常清关（上架测算）</SelectItem>
                <SelectItem value="legacy">旧规（个人邮包）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {regime === "planned2027" ? (
            <p className="rounded-md bg-amber-50 px-2 py-1 text-xs leading-relaxed text-amber-900">
              俄罗斯新规最早于 {IMPORT_VAT_START} 实施，实际时间取决于欧亚经济联盟议定书生效。当前按 {quote.effectiveOn} 试算，默认付款和清关均在生效后。
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">本情景不计 2027 年跨境电商进口 VAT。</p>
          )}
          {quote.regime === "planned2027" && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-vat-value-band" className="text-xs">计税货值</Label>
              <Select value={band} onValueChange={(value: NonNullable<ImportVatSettings["valueBand"]>) => patch({ valueBand: value })}>
                <SelectTrigger id="ozon-vat-value-band" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="upTo200">不超过 €200（含）</SelectItem>
                  <SelectItem value="over200">超过 €200</SelectItem>
                  <SelectItem value="auto">按申报货值或成交价自动判断</SelectItem>
                </SelectContent>
              </Select>
              {mismatchedBand && <p className="text-xs text-amber-900">{quote.valueSource === "declared"
                ? "手选档位与已填申报货值不同，本次按申报货值判断档位。"
                : "手选档位与按成交价估算的档位不同，请核对实际货值。"}</p>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-duty-mode" className="text-xs">{dutyEnabled ? "关税金额" : "VAT 税基中的关税"}</Label>
              <Select value={dutyMode} onValueChange={(value: NonNullable<ImportVatSettings["dutyMode"]>) => patch({ dutyMode: value })}>
                <SelectTrigger id="ozon-duty-mode" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">按规则估算</SelectItem>
                  <SelectItem value="manual">手填应缴金额</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {dutyEnabled && <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-duty-payer" className="text-xs">关税承担方</Label>
              <Select value={dutyPayer} onValueChange={(value: NonNullable<ImportVatSettings["dutyPayer"]>) => patch({ dutyPayer: value })}>
                <SelectTrigger id="ozon-duty-payer" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="buyer">买家承担</SelectItem>
                  <SelectItem value="seller">卖家承担</SelectItem>
                </SelectContent>
              </Select>
            </div>}
          </div>
          {dutyMode === "manual" && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-vat-duty" className="text-xs">应付进口关税（人民币）</Label>
              <Input id="ozon-vat-duty" type="number" min="0" step="0.01" value={settings?.customsDutyRMB ?? ""}
                onChange={(event) => patch({ customsDutyRMB: optionalAmount(event.target.valueAsNumber) })}
                placeholder="填写预计金额，免税填 0" className="h-8" />
            </div>
          )}
          <details className="group/vat rounded-md border border-border bg-card px-2.5 py-2 text-xs">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold">
              <span>申报货值、海关汇率与跨年情景</span>
              <span className="inline-flex items-center gap-1 rounded border-[1.5px] border-primary/30 bg-accent px-1.5 py-0.5 text-[10.5px] font-semibold text-primary">
                <span>详情</span>
                <ChevronDown className="h-3 w-3 transition-transform group-open/vat:rotate-180" />
              </span>
            </summary>
            <div className="mt-2 space-y-2">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="ozon-vat-customs-value" className="text-xs">预计申报货值（EUR，可选）</Label>
                <Input id="ozon-vat-customs-value" type="number" min="0" step="0.01" value={settings?.customsValueEUR ?? ""}
                  onChange={(event) => patch({ customsValueEUR: optionalAmount(event.target.valueAsNumber), valueBand: "auto" })}
                  placeholder="留空按优惠后的成交价估算" className="h-8" />
                <p className="text-muted-foreground">超过 €200 时，凭证单列 VAT 的，申报货值不含该 VAT。填入申报货值后按其自动判断。</p>
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="ozon-vat-customs-eur" className="text-xs">海关参考汇率（1 EUR = ? RUB，可选）</Label>
                <Input id="ozon-vat-customs-eur" type="number" step="any" min="0" value={settings?.customsRubPerEur ?? ""}
                  onChange={(event) => patch({ customsRubPerEur: optionalAmount(event.target.valueAsNumber) || undefined })}
                  placeholder="留空使用当前欧元参考汇率" className="h-8" />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="ozon-vat-customs-cny" className="text-xs">海关参考汇率（1 CNY = ? RUB，可选）</Label>
                <Input id="ozon-vat-customs-cny" type="number" step="any" min="0" value={settings?.customsRubPerCny ?? ""}
                  onChange={(event) => patch({ customsRubPerCny: optionalAmount(event.target.valueAsNumber) || undefined })}
                  placeholder="留空使用买家卢布售价估算货值" className="h-8" />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="ozon-vat-customs-weight" className="text-xs">申报整票重量（克，可选）</Label>
                <Input id="ozon-vat-customs-weight" type="number" min="0" step="any" value={settings?.customsWeightGrams ?? ""}
                  onChange={(event) => patch({ customsWeightGrams: optionalAmount(event.target.valueAsNumber) })}
                  placeholder="留空使用商品实重" className="h-8" />
                <p className="text-muted-foreground">含不可分离的零售包装。留空时按实重估算，组合装按件数合计。</p>
              </div>
              {regime === "planned2027" && (
                <>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="ozon-vat-effective-on" className="text-xs">试算生效日期（可选）</Label>
                    <Input id="ozon-vat-effective-on" type="date" min={IMPORT_VAT_START} value={settings?.effectiveOn ?? ""}
                      onChange={(event) => patch({ effectiveOn: event.target.value || undefined })} className="h-8 min-w-0" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="ozon-vat-ordered-on" className="text-xs">预计下单日期（留空按付款日）</Label>
                    <Input id="ozon-vat-ordered-on" type="date" value={settings?.orderedOn ?? ""}
                      onChange={(event) => patch({ orderedOn: event.target.value || undefined })} className="h-8 min-w-0" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="ozon-vat-paid-on" className="text-xs">预计付款日期（留空按新规试算）</Label>
                    <Input id="ozon-vat-paid-on" type="date" value={settings?.paidOn ?? ""}
                      onChange={(event) => patch({ paidOn: event.target.value || undefined })} className="h-8 min-w-0" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="ozon-vat-clearance-on" className="text-xs">预计清关日期（留空按新规试算）</Label>
                    <Input id="ozon-vat-clearance-on" type="date" value={settings?.clearanceOn ?? ""}
                      onChange={(event) => patch({ clearanceOn: event.target.value || undefined })} className="h-8 min-w-0" />
                  </div>
                </>
              )}
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <a href={CUSTOMS_POLICY_SOURCES.vat} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">俄罗斯 VAT 法条</a>
                <a href={CUSTOMS_POLICY_SOURCES.threshold} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">欧亚经济联盟免税门槛</a>
                <a href={CUSTOMS_POLICY_SOURCES.duty} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">关税税率及例外</a>
                <a href={CUSTOMS_POLICY_SOURCES.protocol} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">欧亚经济联盟议定书</a>
              </div>
            </div>
          </details>
          {quote.basis === "missing-rate" ? (
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-amber-900">
              <span role="status">{importTaxPendingMessage(quote.basis)}</span>
              <button type="button" className="cursor-pointer font-medium text-primary underline underline-offset-2"
                onClick={onOpenExchangeRates}>查看汇率设置</button>
            </div>
          ) : quote.basis === "missing-duty" ? (
            <p role="status" className="text-xs text-amber-900">{importTaxPendingMessage(quote.basis)}</p>
          ) : (
            <div className="space-y-1 rounded-md bg-card p-2 text-xs text-muted-foreground">
              {quote.goodsValueEUR !== undefined && <p>{quote.valueSource === "declared" ? "申报货值" : "按成交价估算货值"} €{quote.goodsValueEUR.toFixed(2)} · 核算重量 {(customsWeight / 1000).toFixed(3)} kg</p>}
              <p>关税 {dutyEnabled ? `¥${quote.dutyRMB.toFixed(2)}` : "未计支出"} · 进口 VAT {enabled ? `¥${quote.amount.toFixed(2)}` : "未计"}</p>
              {!dutyEnabled && quote.assessedDutyRMB > 0 && <p>VAT 税基仍包含应付关税 ¥{quote.assessedDutyRMB.toFixed(2)}。</p>}
              {quote.dutyRMB > 0 && <p>{dutyPayer === "seller" ? "关税已计入卖家成本。" : "关税由买家承担，不计入卖家成本。"}</p>}
              {regime === "planned2027" && quote.basis === "before-start" && <p role="status" className="font-medium text-amber-900">订单未进入新规税期，未计入这项进口增值税。</p>}
              {regime === "planned2027" && quote.regime === "legacy" && <p role="status" className="font-medium text-amber-900">报关日早于试算生效日，关税按旧规测算。</p>}
            </div>
          )}
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            {quote.regime === "planned2027" ? <>
              <p>€200 及以下的普通商品免关税。生效日起购买且付款，从含税成交价中按 22/122 拆出进口 VAT。</p>
              <p>超过 €200 的普通商品，按生效后的清关情景计税。关税取全额货值的 5% 与 €1/kg 较高值。进口 VAT 为（申报货值 + 应付关税）× 22%，与关税承担方无关。</p>
            </> : <p>旧规个人邮包的免税限额为 €200 及 31 公斤。关税取货值超额的 15% 和超重部分每公斤 €2 两者较高值。</p>}
            <p>适用于直购进口到俄罗斯的 B2C 普通商品。仓配一般进口另按相应规则。特殊税目请填实际应付关税。</p>
          </div>
        </div>
      )}
    </div>
  );
}
