"use client";

import { useState, useMemo, useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Package, Truck, Megaphone, Tag, AlertTriangle, RotateCcw, Battery, Droplets, CheckCircle2, DollarSign, Lock, Unlock, ChevronDown } from "lucide-react";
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
import { CalculationInput, ShippingChannel } from "@/lib/types";
import { OzonPriceSettings } from "@/components/ozon-price-settings";
import { isProfitMarginBelowThreshold } from "@/lib/profit-threshold";
import { WeightWithKg } from "@/components/weight-with-kg";
import { calculateOriginalPrice, normalizePromotionDiscount } from "@/lib/calculator";
import { calculateImportVat, IMPORT_VAT_START, type ImportVatSettings } from "@/lib/import-vat";
import { convertCurrency, type Currency, type ExchangeRates } from "@/lib/exchange-rates";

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
  onOpenPricingRecommendations: () => void;
  onReset?: () => void; // 一键重置回调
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
  return (
    <details
      open={openSections[id] ?? defaultOpen}
      className="group rounded-lg border border-border bg-card text-card-foreground shadow-panel"
      onToggle={(event) => {
        const isOpen = event.currentTarget.open;
        setOpenSections((current) => current[id] === isOpen ? current : { ...current, [id]: isOpen });
      }}
    >
      <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-sm font-semibold transition-colors hover:bg-secondary group-open:rounded-b-none">
        <span className="flex min-w-0 items-center gap-2 [&>svg]:text-primary">
          {icon}
          <span className="shrink-0">{title}</span>
          <span className="text-[11px] font-medium text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 self-start mt-1.5 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border p-2.5">{children}</div>
    </details>
  );
}

export function InputPanel({ input, onInputChange, rivalPrice, rivalCurrency = 'RMB', currentProfitMargin, pricingTargetMargin, onPricingTargetChange, onOpenPricingRecommendations, onReset, adRiskControl, shippingData = [], selectedBillingInfo, lockedMargin = null, onToggleMarginLock, onCopyOzonPrice, onOpenExchangeRates }: InputPanelProps) {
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

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ product: true, cost: true, ads: true, pricing: true });

  // 🔹 挂载后从 localStorage 恢复折叠状态（避免 SSR 水合不匹配）
  useEffect(() => {
    try {
      const saved = localStorage.getItem("input-panel-sections");
      if (saved) setOpenSections(JSON.parse(saved));
    } catch { /* 忽略解析错误 */ }
  }, []);

  // 🔹 持久化折叠状态
  useEffect(() => {
    localStorage.setItem("input-panel-sections", JSON.stringify(openSections));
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
    <div className="space-y-2 pr-1">

      {/* 模块 A：商品参数与物流拦截 */}
      <Section
        id="product"
        title="商品属性"
        summary={(
          <span className="inline-flex min-w-0 items-center gap-1">
            <span className="truncate">{input.length}×{input.width}×{input.height}cm /</span>
            <WeightWithKg weightG={input.weight} />
            <span className="text-gray-300 mx-0.5">|</span>
            <span className={`font-semibold ${input.hasBattery ? "text-green-600" : "text-gray-400 line-through"}`}>
              电
            </span>
            <span className={`font-semibold ${input.hasLiquid ? "text-green-600" : "text-gray-400 line-through"}`}>
              液
            </span>
          </span>
        )}
        icon={<Package className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2">
          <div className="relative space-y-1.5">
            <Label className="text-xs">类目搜索</Label>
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
              <div className="absolute left-0 top-full z-[60] mt-1 max-h-80 w-[min(42rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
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
                        className="flex w-full items-start gap-2 rounded-md px-2.5 py-2.5 text-left transition-colors hover:bg-indigo-50 focus:bg-indigo-50 focus:outline-none"
                      >
                        <span className="mt-0.5 shrink-0 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                          {result.level}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block whitespace-normal break-words text-xs font-bold leading-snug text-slate-800">
                            {result.matchedLabel}
                          </span>
                          <span className="mt-1 block whitespace-normal break-words text-[10px] leading-snug text-slate-500">
                            {result.pathLabel}
                          </span>
                          <span className="mt-1 block text-[10px] text-indigo-500">命中{result.matchedLevel}类目，点击代入完整路径</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="px-2 py-3 text-center text-xs text-slate-500">未找到匹配类目</div>
                )}
              </div>
            )}
          </div>

          <div className={`grid gap-2 ${showTertiaryCategory ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-2"}`}>
            <div className={`space-y-1.5 ${showTertiaryCategory ? "xl:col-span-1" : ""}`}>
              <Label className="text-xs">一级类目</Label>
              <Select value={input.primaryCategory} onValueChange={handlePrimaryCategoryChange}>
                <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-sm [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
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
            <div className={`space-y-1.5 ${showTertiaryCategory ? "xl:col-span-1" : ""}`}>
              <Label className="text-xs">二级类目</Label>
              <Select
                value={input.secondaryCategory}
                onValueChange={handleSecondaryCategoryChange}
              >
                <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-sm [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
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
              <div className="space-y-1.5 xl:col-span-2">
                <Label className="text-xs">三级类目</Label>
                <Select
                  value={input.tertiaryCategory || selectedSecondaryCategory?.tertiary[0] || ""}
                  onValueChange={(v) => updateField("tertiaryCategory", v)}
                >
                  <SelectTrigger className="h-auto min-h-8 items-start py-1.5 text-left text-sm [&>span]:line-clamp-2 [&>span]:whitespace-normal [&>span]:break-words [&>span]:leading-snug">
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
            <div className="space-y-1.5">
              <Label className="text-xs">长 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.length || input.length === 0 ? input.length : ""}
                onChange={(e) => updateField("length", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">宽 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.width || input.width === 0 ? input.width : ""}
                onChange={(e) => updateField("width", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">高 (cm)</Label>
              <Input
                type="number"
                min="0"
                step="0.1"
                value={input.height || input.height === 0 ? input.height : ""}
                onChange={(e) => updateField("height", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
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
              className="h-8 text-sm"
            />
            <div className="text-[10px] text-slate-400">
              当前重量：<WeightWithKg weightG={input.weight} />
            </div>
            {/* 🔹 计抛预警：仅在 isVolumetric && billingWeight > actualWeight 时显示 - 强烈橙色 */}
            {volWarningActive && selectedBillingInfo && (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="text-xs font-bold text-amber-800">
                    ⚠️ 计抛预警
                  </div>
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
            {/* 非泡货时的静默提示 - 仅当有选中渠道且重量>0时显示 */}
            {!volWarningActive && input.weight > 0 && selectedBillingInfo && (
              <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
                <span>抛重</span>
                <WeightWithKg weightG={selectedBillingInfo.volumetricWeight} />
                <span>≤ 实重</span>
                <WeightWithKg weightG={selectedBillingInfo.actualWeight} />
                <span>，按实重计费</span>
              </div>
            )}
            {/* 未选中渠道时的默认提示 */}
            {!selectedBillingInfo && input.weight > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
                <span>抛重</span>
                <WeightWithKg weightG={input.length * input.width * input.height / 12000 * 1000} />
                <span>≤ 实重</span>
                <WeightWithKg weightG={input.weight} />
              </div>
            )}
          </div>
          
          {/* 🔹 商品属性开关 - 微型图标按钮组 */}
          <div className="flex gap-2 pt-1">
            {/* 带电按钮 - 微型 */}
            <button
              onClick={() => updateField("hasBattery", !input.hasBattery)}
              className={`flex items-center gap-1 px-2 py-1.5 rounded border text-xs font-medium transition-all h-7 ${
                input.hasBattery 
                  ? "bg-orange-100 border-orange-400 text-orange-700" 
                  : "bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100"
              }`}
            >
              <span>{input.hasBattery ? "⚡" : "🚫"}</span>
              <span>{input.hasBattery ? "带电" : "不带电"}</span>
            </button>
            
            {/* 带液按钮 - 微型 */}
            <button
              onClick={() => updateField("hasLiquid", !input.hasLiquid)}
              className={`flex items-center gap-1 px-2 py-1.5 rounded border text-xs font-medium transition-all h-7 ${
                input.hasLiquid 
                  ? "bg-blue-100 border-blue-400 text-blue-700" 
                  : "bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100"
              }`}
            >
              <span>{input.hasLiquid ? "💧" : "🚫"}</span>
              <span>{input.hasLiquid ? "带液" : "不带液"}</span>
            </button>
          </div>
        </div>
      </Section>

      {/* 模块 B：采购与退货成本 */}
      <Section
        id="cost"
        title="采购成本"
        summary={`采购 ¥${input.purchaseCost || 0} / 头程 ¥${input.domesticShipping || 0} / 退货 ${input.returnRate || 0}%`}
        icon={<DollarSign className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">采购成本 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.purchaseCost)}
                onChange={(e) => updateField("purchaseCost", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">国内头程 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.domesticShipping)}
                onChange={(e) => updateField("domesticShipping", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">包装杂费 (¥)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(input.packagingFee)}
                onChange={(e) => updateField("packagingFee", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">多件装数量</Label>
              <Input
                type="number"
                min="1"
                max="100"
                step="1"
                value={input.multiItemCount || 1}
                onChange={(e) => updateField("multiItemCount", Math.max(1, parseInt(e.target.value) || 1))}
                className="h-8 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium">退货损耗沙盘</Label>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">预期退货率</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={numberInputValue(input.returnRate)}
                  onChange={(e) => updateField("returnRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">退货处理方式</Label>
                <Select
                  value={input.returnHandling}
                  onValueChange={(v) => updateField("returnHandling", v as CalculationInput["returnHandling"])}
                >
                  <SelectTrigger className="h-8 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="destroy">全部销毁 (损货值+运费)</SelectItem>
                    <SelectItem value="resell">退回重售 (仅损运费)</SelectItem>
                    <SelectItem value="productOnly">仅损商品成本</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>
      </Section>

      {/* 模块 C：广告推广 */}
      <Section
        id="ads"
        title="广告推广"
        summary={(
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <StatusColor on={input.cpaEnabled} label="CPA" />
            <span className="text-gray-300">/</span>
            <StatusColor on={input.cpcEnabled} label="CPC" />
            <span className="text-gray-300">/</span>
            <StatusColor on={input.starPlanEnabled} label="星星" />
            <span className="text-gray-300">/</span>
            <StatusColor on={input.ozonPremiumEnabled} label="Premium" />
          </span>
        )}
        icon={<Megaphone className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2">
          {/* CPA */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">按订单推广 (CPA)</Label>
              <button
                type="button"
                onClick={() => updateField("cpaEnabled", !input.cpaEnabled)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-bold transition-colors ${
                  input.cpaEnabled
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground ring-1 ring-inset ring-input hover:bg-accent"
                }`}
                aria-label={input.cpaEnabled ? "关闭CPA广告" : "开启CPA广告"}
              >
                {input.cpaEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <div className={`transition-opacity ${input.cpaEnabled ? "opacity-100" : "opacity-40 pointer-events-none"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={numberInputValue(input.cpaRate)}
                  onChange={(e) => updateField("cpaRate", parseFloat(e.target.value) || 0)}
                  className="w-20 h-8 text-sm"
                  disabled={!input.cpaEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.cpaEnabled && input.cpaRate > 0 && (
                  <span className="text-xs text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded">
                    广告费: {input.cpaRate}%×售价
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* CPC */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">按点击推广 (CPC)</Label>
              <button
                type="button"
                onClick={() => updateField("cpcEnabled", !input.cpcEnabled)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-bold transition-colors ${
                  input.cpcEnabled
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground ring-1 ring-inset ring-input hover:bg-accent"
                }`}
                aria-label={input.cpcEnabled ? "关闭CPC广告" : "开启CPC广告"}
              >
                {input.cpcEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <div className={`transition-opacity ${input.cpcEnabled ? "opacity-100" : "opacity-40 pointer-events-none"}`}>
              <div className="mb-2 grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => updateField("cpcBillingMode", "bidCvr")}
                  disabled={!input.cpcEnabled}
                  className={`h-7 rounded text-xs font-medium transition-colors ${
                    cpcBillingMode === "bidCvr"
                      ? "bg-white text-blue-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  竞价/CVR
                </button>
                <button
                  type="button"
                  onClick={() => updateField("cpcBillingMode", "salesPercent")}
                  disabled={!input.cpcEnabled}
                  className={`h-7 rounded text-xs font-medium transition-colors ${
                    cpcBillingMode === "salesPercent"
                      ? "bg-white text-blue-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  销售额比例
                </button>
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
                      className="h-8 text-sm"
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
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">₽</span>
                      <Input
                        type="number"
                        min="0"
                        step="0.1"
                        value={numberInputValue(input.cpcBid)}
                        onChange={(e) => updateField("cpcBid", parseFloat(e.target.value) || 0)}
                        className="h-8 text-sm pl-6"
                        disabled={!input.cpcEnabled}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">转化率 CVR</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={numberInputValue(input.cpcConversionRate)}
                      onChange={(e) => updateField("cpcConversionRate", parseFloat(e.target.value) || 0)}
                      className="h-8 text-sm"
                      disabled={!input.cpcEnabled}
                    />
                  </div>
                </div>
              )}
              {input.cpcEnabled && cpcBillingMode === "bidCvr" && input.cpcBid > 0 && input.cpcConversionRate > 0 && (
                <div className="text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded mt-1 flex items-center gap-1">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-help font-medium">单均转化成本</span>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={8} className="max-w-xs z-[9999] bg-white border border-slate-200 shadow-lg p-3">
                        <div className="space-y-1">
                          <p className="font-medium text-sm">单均转化成本 / Cost Per Conversion</p>
                          <p className="text-xs text-slate-600">
                            每获得一个订单所需的广告花费（卢布）。计算公式：单次竞价(₽) ÷ 转化率，再折算为人民币
                          </p>
                          <p className="text-xs text-slate-600">
                            The advertising cost per order (in RUB). Formula: CPC Bid(₽) ÷ Conversion Rate, then convert to CNY
                          </p>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <span>: ₽{cpcBidCostRUB.toFixed(2)} (≈¥{cpcBidCostRMB.toFixed(2)})</span>
                </div>
              )}
              {input.cpcEnabled && cpcBillingMode === "salesPercent" && input.cpcSalesPercent > 0 && (
                <div className="text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded mt-1 flex flex-wrap items-center gap-1">
                  <span className="font-medium">单均广告成本</span>
                  <span>: ¥{cpcSalesCostRMB.toFixed(2)}</span>
                  <span className="text-blue-500">ACOS {input.cpcSalesPercent.toFixed(1)}%</span>
                </div>
              )}
            </div>
          </div>

          {/* 星星计划 */}
          <div className="space-y-2 rounded-lg border border-fuchsia-100 bg-fuchsia-50/40 p-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-medium">星星计划</Label>
                <div className="mt-0.5 text-[10px] leading-snug text-slate-500">
                  支持信用卡分期或积分购买，平台按销售额扣点
                </div>
              </div>
              <button
                type="button"
                onClick={() => updateField("starPlanEnabled", !input.starPlanEnabled)}
                className={`px-3 py-1 rounded-md text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-fuchsia-300 focus:ring-offset-1 ${
                  input.starPlanEnabled
                    ? "bg-fuchsia-600 text-white shadow-sm"
                    : "bg-slate-200 text-slate-500"
                }`}
                aria-label={input.starPlanEnabled ? "关闭星星计划" : "开启星星计划"}
              >
                {input.starPlanEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <div className={`transition-opacity ${input.starPlanEnabled ? "opacity-100" : "opacity-45 pointer-events-none"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.starPlanRate ?? 1.5)}
                  onChange={(e) => updateField("starPlanRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm"
                  disabled={!input.starPlanEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.starPlanEnabled && (input.starPlanRate ?? 0) > 0 && (
                  <span className="rounded bg-white/75 px-1.5 py-0.5 text-xs text-fuchsia-700">
                    扣费: ¥{starPlanCostRMB.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ozon Premium */}
          <div className="space-y-2 rounded-lg border border-sky-100 bg-sky-50/45 p-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-medium">Ozon Premium 订阅</Label>
                <div className="mt-0.5 text-[10px] leading-snug text-slate-500">
                  卖家开通 Premium 后，平台按销售额扣点
                </div>
              </div>
              <button
                type="button"
                onClick={() => updateField("ozonPremiumEnabled", !input.ozonPremiumEnabled)}
                className={`px-3 py-1 rounded-md text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-sky-300 focus:ring-offset-1 ${
                  input.ozonPremiumEnabled
                    ? "bg-sky-600 text-white shadow-sm"
                    : "bg-slate-200 text-slate-500"
                }`}
                aria-label={input.ozonPremiumEnabled ? "关闭 Ozon Premium" : "开启 Ozon Premium"}
              >
                {input.ozonPremiumEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <div className={`transition-opacity ${input.ozonPremiumEnabled ? "opacity-100" : "opacity-45 pointer-events-none"}`}>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.ozonPremiumRate ?? 2.5)}
                  onChange={(e) => updateField("ozonPremiumRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm"
                  disabled={!input.ozonPremiumEnabled}
                />
                <span className="text-xs text-muted-foreground">%</span>
                {input.ozonPremiumEnabled && (input.ozonPremiumRate ?? 0) > 0 && (
                  <span className="rounded bg-white/75 px-1.5 py-0.5 text-xs text-sky-700">
                    扣费: ¥{ozonPremiumCostRMB.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>
          
          {/* 广告风控面板 */}
          {adRiskControl && (input.cpaEnabled || input.cpcEnabled || input.starPlanEnabled || input.ozonPremiumEnabled) && (
            <div className="mt-3 pt-3 border-t border-slate-200 space-y-2">
              {/* 保本 ACOS 显示 */}
              <div className="flex items-center justify-between text-xs">
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="text-muted-foreground cursor-help">保本 ACOS:</span>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={8} className="max-w-xs z-[9999] bg-white border border-slate-200 shadow-lg p-3">
                      <div className="space-y-1">
                        <p className="font-medium text-sm">保本 ACOS / Break-Even ACOS</p>
                        <p className="text-xs text-slate-600">
                          广告支出占销售额的最高安全比例。当 ACOS ≤ 保本 ACOS 时，广告花费可控；超过则每单亏损。
                        </p>
                        <p className="text-xs text-slate-600">
                          计算公式：(售价 - 总成本 + 广告费) ÷ 售价 × 100%
                        </p>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <span className="font-medium">{adRiskControl.breakEvenACOS.toFixed(1)}%</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className={`text-muted-foreground cursor-help`}>当前 ACOS:</span>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={8} className="max-w-xs z-[9999] bg-white border border-slate-200 shadow-lg p-3">
                      <div className="space-y-1">
                        <p className="font-medium text-sm">当前 ACOS / Current ACOS</p>
                        <p className="text-xs text-slate-600">
                          实际广告支出占销售额的比例。ACOS 越低，广告效率越高。
                        </p>
                        <p className="text-xs text-slate-600">
                          计算公式：单均广告成本 ÷ 售价 × 100%
                        </p>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <span className={`font-medium ${adRiskControl.isOverBudget ? 'text-red-600' : ''}`}>
                  {adRiskControl.currentACOS.toFixed(1)}%
                </span>
              </div>
              
              {/* 超预算警告 */}
              {adRiskControl.isOverBudget && (
                <div className="text-xs text-red-600 bg-red-50 border border-red-200 px-2 py-2 rounded animate-pulse flex items-start gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span className="font-medium">当前 ACOS 已超过保本 ACOS，需降广告或提售价。</span>
                </div>
              )}
              
              {/* CVR 灵敏度提示 */}
              {input.cpcEnabled && cpcBillingMode === "bidCvr" && adRiskControl.cvrSensitivity && adRiskControl.cvrSensitivity.costReduction > 0 && (
                <div className="text-xs text-green-700 bg-green-50 border border-green-200 px-2 py-2 rounded">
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

      {/* 模块 D：定价与税务 */}
      <Section
        id="pricing"
        title="定价税务"
        summary={(
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span>目标售价 ¥{input.targetPriceRMB || 0}</span>
            <span className="text-gray-300">/</span>
            <span>支付 {input.paymentFee || 0}%</span>
            <span className="text-gray-300">/</span>
            <StatusColor on={input.importVat?.enabled || input.taxEnabled} label="税金" />
          </span>
        )}
        icon={<Tag className="h-4 w-4" />}
        openSections={openSections}
        setOpenSections={setOpenSections}
        defaultOpen
      >
        <div className="space-y-2">
          {/* 三种货币输入统一折为人民币后参与利润计算 */}
          <div className="grid grid-cols-2 gap-2">
            {/* RMB 售价 */}
            <div className="space-y-1.5">
              <Label htmlFor="target-price-rmb" className="text-xs font-medium">目标售价 (RMB)</Label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">¥</span>
                <TargetPriceInput currency="CNY" priceRMB={input.targetPriceRMB} rates={priceRates}
                  onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 pl-6 text-sm" />
              </div>
            </div>
            {/* RUB 售价 */}
            <div className="space-y-1.5">
              <Label htmlFor="target-price-rub" className="text-xs font-medium">目标售价 (RUB)</Label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">₽</span>
                <TargetPriceInput currency="RUB" priceRMB={input.targetPriceRMB} rates={priceRates}
                  onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 pl-6 text-sm" />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="target-price-eur" className="text-xs font-medium">目标售价 (EUR)</Label>
            <TargetPriceInput currency="EUR" priceRMB={input.targetPriceRMB} rates={priceRates}
              onChange={(price) => updateField("targetPriceRMB", price)} className="h-8 w-28 text-sm tabular-nums" />
          </div>
          <p className="text-[11px] text-muted-foreground">汇率更新时以人民币目标售价为基准，计算保留换算精度。</p>

          {/* 目标利润率 */}
          <div className="space-y-1.5">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleMarginLock}
                    aria-label={lockedMargin === null ? "锁定目标利润率" : "解锁目标利润率"}
                    aria-pressed={lockedMargin !== null}
                    className={`flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer select-none ${
                      lockedMargin !== null ? "text-amber-600" : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {lockedMargin !== null ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                    <span>目标利润率</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={8} className="max-w-xs z-[9999] bg-white border border-slate-200 shadow-lg p-3">
                  <p className="text-xs text-slate-600">
                    {lockedMargin !== null ? "已锁定推荐目标，点击解锁后可编辑。" : "固定推荐目标。售价在采纳方案后更新。"}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">%</span>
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
                  className={`h-8 pl-6 text-sm ${lockedMargin !== null ? "bg-amber-50/50 cursor-not-allowed" : ""}`}
                  placeholder="0"
                  disabled={lockedMargin !== null}
                />
              </div>
              <button
                type="button"
                disabled={lockedMargin !== null}
                onClick={() => {
                  setTargetMarginDraft(null);
                  onPricingTargetChange(20);
                }}
                className="h-8 w-11 shrink-0 cursor-pointer rounded-md border border-primary/25 bg-accent text-[10px] font-bold text-primary transition-colors hover:border-primary/50 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="将目标利润率设为 20%"
              >
                20%
              </button>
            </div>
            <button type="button" className="cursor-pointer text-xs font-semibold text-primary underline underline-offset-2"
              onClick={onOpenPricingRecommendations}>查看智能定价推荐</button>
          </div>
          <OzonPriceSettings
            settings={input.pricingSettings}
            targetPriceRMB={input.targetPriceRMB}
            exchangeRate={input.exchangeRate}
            onChange={(settings) => updateField("pricingSettings", settings)}
            onCopy={onCopyOzonPrice}
          />
          {/* 🔹 竞品价格对比 - 简化版 */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">竞品售价</Label>
            <div className="flex items-center gap-1">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={numberInputValue(rivalPrice)}
                onChange={(e) => updateField("rivalPrice", parseFloat(e.target.value) || 0)}
                className="h-8 text-sm flex-1"
                placeholder="输入竞品售价"
              />
              <div className="flex rounded-lg overflow-hidden border">
                <button
                  type="button"
                  onClick={() => changeRivalCurrency("RMB")}
                  aria-pressed={rivalCurrency === 'RMB'}
                  className={`cursor-pointer px-2 py-1 text-xs font-medium transition-colors focus-visible:-outline-offset-2 ${
                    rivalCurrency === 'RMB' ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:bg-accent"
                  }`}
                >
                  ¥
                </button>
                <button
                  type="button"
                  onClick={() => changeRivalCurrency("RUB")}
                  aria-pressed={rivalCurrency === 'RUB'}
                  className={`cursor-pointer px-2 py-1 text-xs font-medium transition-colors focus-visible:-outline-offset-2 ${
                    rivalCurrency === 'RUB' ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:bg-accent"
                  }`}
                >
                  ₽
                </button>
              </div>
            </div>
            {/* 对比结果 */}
            {rivalPrice && rivalPrice > 0 && input.targetPriceRMB > 0 && (() => {
              const rivalInRMB = rivalCurrency === 'RUB' ? rivalPrice / input.exchangeRate : rivalPrice;
              const diff = input.targetPriceRMB - rivalInRMB;
              if (Math.abs(diff) < 0.005) return <div className="rounded-md bg-secondary p-2 text-xs">与竞品同价</div>;
              const isHigher = diff > 0;
              // 🔴 修复：售价高于竞品 → 价格劣势（红色），低于竞品 → 价格优势（绿色）
              return (
                <div className={`text-xs p-2 rounded-md font-medium ${isHigher ? "text-orange-700 bg-orange-50" : "text-green-700 bg-green-50"}`}>
                  {isHigher ? "⚠️ 高于竞品" : "✓ 低于竞品"} ¥{Math.abs(diff).toFixed(2)}
                </div>
              );
            })()}
          </div>
          {/* 🔹 利润预警阈值 */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">利润率预警阈值 (%)</Label>
            <Input
              type="number"
              min="0"
              max="99"
              step="1"
              value={input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined ? input.profitWarningThreshold : ""}
              onChange={(e) => updateField("profitWarningThreshold", optionalNumberInputValue(e.target.value))}
              className="h-8 text-sm"
              placeholder="留空关闭预警"
            />
            {input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined && currentProfitMargin !== undefined && (
              <div className={`text-xs p-2 rounded-md font-medium ${!isProfitMarginBelowThreshold(currentProfitMargin, input.profitWarningThreshold) ? "text-green-700 bg-green-50 border border-green-200" : "text-amber-700 bg-amber-50 border border-amber-200"}`}>
                当前 {currentProfitMargin.toFixed(1)}% {!isProfitMarginBelowThreshold(currentProfitMargin, input.profitWarningThreshold) ? "✓ 达标" : "⚠️ 低于阈值"}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">预留大促折扣</Label>
            <Input
              type="number"
              min="0"
              max="99"
              step="1"
              value={numberInputValue(input.promotionDiscount)}
              onChange={(e) => updateField("promotionDiscount", normalizePromotionDiscount(parseFloat(e.target.value) || 0))}
              className="h-8 text-sm"
            />
            {input.promotionDiscount > 0 && input.targetPriceRMB > 0 && (
              <div className="text-xs text-muted-foreground p-2 rounded-md bg-muted/30">
                <span className="font-medium">划线原价:</span>{" "}
                ¥{calculateOriginalPrice(input.targetPriceRMB, input.promotionDiscount).toFixed(2)}
                {" "}(≈{(calculateOriginalPrice(input.targetPriceRMB, input.promotionDiscount) * input.exchangeRate).toFixed(0)} ₽)
              </div>
            )}
          </div>

          {/* 🔹 支付手续费 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">支付手续费 (%)</Label>
              <span className="text-[10px] text-slate-500">Ozon 平台扣费</span>
            </div>
            <Input
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={numberInputValue(input.paymentFee)}
              onChange={(e) => updateField("paymentFee", parseFloat(e.target.value) || 0)}
              className="h-8 text-sm"
            />
          </div>

          <ImportVatFields input={input} onChange={(settings) => updateField("importVat", settings)} onOpenExchangeRates={onOpenExchangeRates} />

          {/* 其他税务模拟 */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <Label className="text-xs font-medium">其他税务模拟</Label>
                <div className={`text-[10px] mt-0.5 ${input.taxEnabled ? "text-emerald-700" : "text-muted-foreground"}`}>
                  {input.taxEnabled ? "已开启：额外计入下列模拟税费" : "已关闭：Ozon 进口增值税按上方设置独立计入"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => updateField("taxEnabled", !input.taxEnabled)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-bold transition-colors ${
                  input.taxEnabled
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground ring-1 ring-inset ring-input hover:bg-accent"
                }`}
                aria-label={input.taxEnabled ? "关闭税务模拟" : "开启税务模拟"}
              >
                {input.taxEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <div className={`grid grid-cols-2 gap-2 ${input.taxEnabled ? "opacity-100" : "opacity-45"}`}>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">增值税率 (%)</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.vatRate)}
                  onChange={(e) => updateField("vatRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm"
                  disabled={!input.taxEnabled}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">企业所得税 (%)</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={numberInputValue(input.corporateTaxRate)}
                  onChange={(e) => updateField("corporateTaxRate", parseFloat(e.target.value) || 0)}
                  className="h-8 text-sm"
                  disabled={!input.taxEnabled}
                />
              </div>
            </div>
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
  const band = settings?.valueBand ?? "upTo200";
  const { basis } = calculateImportVat(input, input.targetPriceRMB);
  const eurValue = convertCurrency(input.targetPriceRMB, "CNY", "EUR", {
    rubPerCny: input.exchangeRate,
    rubPerEur: settings?.rubPerEur,
  });
  const patch = (changes: Partial<ImportVatSettings>) => onChange({ ...settings, ...changes });

  return (
    <div className="space-y-2 rounded-lg border border-border bg-secondary p-2.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="ozon-import-vat" className="text-xs font-semibold">Ozon 进口增值税（22%）</Label>
        <Switch id="ozon-import-vat" checked={enabled} onCheckedChange={(checked) => patch({ enabled: checked })} />
      </div>
      <p className="rounded-md bg-amber-50 px-2 py-1 text-xs leading-relaxed text-amber-900">
        生效日期 {IMPORT_VAT_START}。开启后默认按新税期测算。复盘旧订单时，核对付款或清关日期。
      </p>
      {enabled && (
        <div className="space-y-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="ozon-vat-value-band" className="text-xs">计税货值</Label>
            <Select value={band} onValueChange={(value: NonNullable<ImportVatSettings["valueBand"]>) => patch({ valueBand: value })}>
              <SelectTrigger id="ozon-vat-value-band" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="upTo200">不超过 €200（含）</SelectItem>
                <SelectItem value="over200">超过 €200</SelectItem>
                <SelectItem value="auto">按成交价和汇率自动判断</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {band === "auto" && (
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <span className="text-muted-foreground">
                {eurValue === undefined ? "待估：缺少欧元汇率" : `成交价约 €${eurValue.toFixed(2)}`}
              </span>
              {eurValue !== undefined && <span className="text-muted-foreground">{basis === "customs" ? "超过 €200" : "€200 及以下"}</span>}
              <button type="button" className="cursor-pointer font-medium text-primary underline underline-offset-2"
                onClick={onOpenExchangeRates}>查看汇率设置</button>
            </div>
          )}
          {band !== "over200" && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-vat-paid-on" className="text-xs">买家付款日期（≤ €200，留空按新规）</Label>
              <Input id="ozon-vat-paid-on" type="date" value={settings?.paidOn ?? ""}
                onChange={(event) => patch({ paidOn: event.target.value || undefined })} className="h-8 min-w-0" />
            </div>
          )}
          {band !== "upTo200" && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ozon-vat-duty" className="text-xs">应付进口关税（¥，超过 €200 时使用）</Label>
              <Input id="ozon-vat-duty" type="number" min="0" step="0.01" value={settings?.customsDutyRMB ?? ""}
                onChange={(event) => patch({ customsDutyRMB: Number.isFinite(event.target.valueAsNumber) ? Math.max(0, event.target.valueAsNumber) : undefined })}
                placeholder="未填暂按 ¥0" className="h-8" />
            </div>
          )}
        </div>
      )}
      <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
        <p>目标售价填优惠后的实际成交价。€200 及以下按付款日期判断，含税成交价 × 22/122。生效日前付款的订单免计此项。</p>
        <p>超过 €200 的订单按清关已进入新税期直接计税，税额为（成交货值 + 应付进口关税）× 22%。增值税由 Ozon 代扣。</p>
        {basis === "before-start" && <p role="status" className="font-semibold text-amber-900">当前付款日期早于生效日，此订单未计入进口增值税。</p>}
      </div>
    </div>
  );
}
