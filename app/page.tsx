"use client";

import { useState, useMemo, useCallback, useEffect, useRef, type ReactNode } from "react";
import * as XLSX from "xlsx";
import { InputPanel } from "@/components/input-panel";
import { Dashboard } from "@/components/dashboard";
import { PRICING_RECOMMENDATION_ID } from "@/components/pricing-recommendation-panel";
import { ThemeToggle } from "@/components/theme-toggle";
import { LogisticsCard } from "@/components/logistics-card";
import { useDataHub } from "@/lib/data-hub-context";
import { RotateCcw, Truck, Upload, FileText, Settings, AlertCircle, Clock, Star, WalletCards, X, RefreshCw } from "lucide-react";
import { ExchangeRateControl } from "@/components/exchange-rate-control";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { CalculationInput, ShippingChannel, CalculationResult, UnavailableShippingChannel } from "@/lib/types";
import {
  performFullCalculation,
  calculatePriceQuote,
  calculateSettlementScenario,
  calculateMultiItemProfit,
  getChargeableWeight,
  calculateSixTierPricing,
  calculateSuggestedPrice,
  detectShippingDimensionLimits,
} from "@/lib/calculator";
import { calculateShippingCost, parseBillingWeight, getBillingModeDescription } from "@/lib/data-hub-context";
import { PreviewMappingDialog } from "@/components/preview-mapping-dialog";
import { FieldMapping, ParsedData, smartParseCSV } from "@/lib/smart-parser";
import {
  cnyToRub,
  compareCurrencyAmount,
  getRiskAdjustedRevenueRMB,
  getRiskAdjustedRubPerCny,
  normalizeExchangeRateBuffer,
} from "@/lib/currency";
import { parseBatchInput as parseBatchCsvInput } from "@/lib/batch-parsing";
import {
  downloadBatchTemplate,
  downloadCommissionTemplate,
  downloadShippingTemplate,
} from "@/lib/template-export";
import { calculateOzonPricing, formatPricingFactor, getPricingFactor, normalizePricingSettings } from "@/lib/ozon-pricing";
import { isProfitMarginBelowThreshold } from "@/lib/profit-threshold";
import { formatWeightWithKg } from "@/lib/weight-format";
import { WeightWithKg } from "@/components/weight-with-kg";
import { getLogisticsMode, OGL_SOURCE_URL, OGL_RATE_DATE } from "@/lib/ogl";
import { getShippingValueRange } from "@/lib/shipping-eligibility";
import { selectShippingSheets } from "@/lib/shipping-workbook";
import { selectCommissionSheetName } from "@/lib/commission-parsing";
import { calculateImportVat, importTaxPendingMessage, isImportTaxPending } from "@/lib/import-vat";
import { convertCurrency, positiveRate, type ExchangeRateMode, type ExchangeRates } from "@/lib/exchange-rates";
import { useExchangeQuote } from "@/lib/use-exchange-quote";
import { OFFICIAL_RATE_KINDS, OFFICIAL_RATE_LABELS, type OfficialRateKind, type OfficialRateOrigin } from "@/lib/official-rate-types";
import { calculatePricingRecommendations } from "@/lib/pricing-recommendations";

function normalizePricingTarget(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(-99, Math.min(99, value)) : 20;
}

// 默认输入：售价为 RMB（1500 RUB ÷ 12 = 125 RMB）
const DEFAULT_INPUT: CalculationInput = {
  logisticsMode: "thirdParty",
  primaryCategory: "电子产品",
  secondaryCategory: "电子产品配饰",
  tertiaryCategory: "",
  length: 20,
  width: 15,
  height: 10,
  weight: 300,
  hasBattery: false, // 🔹 是否带电，默认否
  hasLiquid: false, // 🔹 是否带液体，默认否
  designatedProviders: [], // 🔹 指定物流商数组
  purchaseCost: 30,
  domesticShipping: 3,
  packagingFee: 2,
  returnRate: 5,
  returnHandling: "destroy",
  cpaEnabled: false,
  cpaRate: 5,
  cpcEnabled: false,
  cpcBillingMode: "bidCvr",
  cpcBid: 10,
  cpcConversionRate: 3,
  cpcSalesPercent: 0,
  starPlanEnabled: false,
  starPlanRate: 1.5,
  ozonPremiumEnabled: false,
  ozonPremiumRate: 2.5,
  targetPriceRMB: 125, // RMB（≈1500 RUB）
  promotionDiscount: 0,
  exchangeRate: 12.0, // 1 CNY = 12 RUB
  withdrawalFee: 1.5,
  paymentFee: 1,
  exchangeRateBuffer: 0, // 汇率安全缓冲：默认0%
  valueLimitCurrency: "RMB",
  fulfillmentMode: "RFBS",
  rivalPrice: 0, // 竞品售价
  rivalCurrency: 'RMB' as const, // 竞品售价货币模式
  multiItemCount: 1, // 单单购买数量
  importVat: { enabled: true, valueBand: "auto" },
  taxEnabled: false, // 税务核算默认关闭
  vatRate: 13, // 增值税率 13%
  corporateTaxRate: 25, // 企业所得税率 25%
};

const EMPTY_INPUT: CalculationInput = {
  ...DEFAULT_INPUT,
  length: 0,
  width: 0,
  height: 0,
  weight: 0,
  hasBattery: false,
  hasLiquid: false,
  designatedProviders: [],
  purchaseCost: 0,
  domesticShipping: 0,
  packagingFee: 0,
  returnRate: 0,
  cpaEnabled: false,
  cpaRate: 0,
  cpcEnabled: false,
  cpcBillingMode: "bidCvr",
  cpcBid: 0,
  cpcConversionRate: 0,
  cpcSalesPercent: 0,
  starPlanEnabled: false,
  starPlanRate: 1.5,
  ozonPremiumEnabled: false,
  ozonPremiumRate: 2.5,
  targetPriceRMB: 0,
  promotionDiscount: 0,
  withdrawalFee: 0,
  paymentFee: 1,
  exchangeRateBuffer: 0,
  valueLimitCurrency: "RMB",
  fulfillmentMode: "RFBS",
  rivalPrice: 0,
  rivalCurrency: "RMB",
  multiItemCount: 1,
  profitWarningThreshold: 20,
  taxEnabled: false,
  vatRate: 0,
  corporateTaxRate: 0,
};

// localStorage 键名
const STORAGE_KEY = "ozon-calculator-input";
const CONFIG_EXPORT_KEY = "ozon-calculator-config";

function summarizeInterceptionReasons(unavailable: UnavailableShippingChannel[]): string {
  const counts = new Map<string, number>();
  unavailable.forEach((channel) => {
    channel.interceptionReasons?.forEach((reason) => {
      counts.set(reason.dimension, (counts.get(reason.dimension) || 0) + 1);
    });
  });
  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (top.length === 0) {
    return "没有可用物流渠道";
  }
  return `主要拦截：${top.map(([dimension, count]) => `${dimension} ${count}`).join("、")}`;
}

// 🔹 批量计算结果类型
interface BatchResultItem {
  rowIndex: number;
  sku?: string;
  input: CalculationInput;
  displayTargetPriceRMB?: number;
  selectedChannel: ShippingChannel | null;
  result: CalculationResult | null;
  status: "success" | "failed";
  errorReason?: string;
  netProfit?: number;
  roi?: number;
  profitMargin?: number;
  availableChannelCount: number;
  unavailableChannelCount: number;
  riskLevel: "低" | "中" | "高";
  hasVolumetric: boolean;
  suggestedPriceRMB?: number;
}

type BatchSortMode = "profit" | "roi" | "risk" | "available" | "volumetric";

function csvEscape(value: string | number | undefined | null): string {
  const text = value === undefined || value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | undefined | null>>) {
  const content = [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function getFinanceTextClass(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "text-slate-700";
  }
  return value >= 0 ? "text-red-700" : "text-emerald-700";
}

async function readTabularFileAsCsv(file: File, type?: "commission" | "shipping" | "batch"): Promise<{ csvContent: string; sheetName?: string }> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "xlsx" || ext === "xls") {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const sheetName = type === "shipping"
      ? selectShippingSheets(workbook.SheetNames.map(name => ({ name, rows: XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[name], { header: 1, defval: "", raw: false }) })))[0]?.name
      : type === "commission"
        ? selectCommissionSheetName(workbook.SheetNames)
        : workbook.SheetNames[0];
    if (!sheetName) {
      throw new Error("未找到可解析的工作表");
    }
    const worksheet = workbook.Sheets[sheetName];
    return {
      csvContent: XLSX.utils.sheet_to_csv(worksheet),
      sheetName,
    };
  }
  return { csvContent: await file.text() };
}

type TopAlertSeverity = "danger" | "warning" | "info" | "success";

interface TopAlertItem {
  id: string;
  severity: TopAlertSeverity;
  label: ReactNode;
  plainText: string;
  detail?: ReactNode;
  action?: ReactNode;
}

const topAlertClassBySeverity: Record<TopAlertSeverity, string> = {
  danger: "border-red-300 bg-red-50 text-red-800",
  warning: "border-amber-300 bg-amber-50 text-amber-800",
  info: "border-indigo-200 bg-indigo-50 text-indigo-700",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

function TopAlertBadge({
  item,
  onDismiss,
  duplicate = false,
  marquee = false,
}: {
  item: TopAlertItem;
  onDismiss: (id: string) => void;
  duplicate?: boolean;
  marquee?: boolean;
}) {
  return (
    <div className={`inline-flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold shadow-sm ${marquee ? "max-w-none" : "max-w-[520px]"} ${duplicate ? "pointer-events-none" : ""} ${topAlertClassBySeverity[item.severity]}`}>
      <span className={`min-w-0 whitespace-nowrap ${marquee ? "" : "truncate"}`}>{item.label}</span>
      {!duplicate && item.detail}
      {!duplicate && item.action}
      <button
        type="button"
        aria-label="清除此提示"
        tabIndex={duplicate ? -1 : 0}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (duplicate) return;
          onDismiss(item.id);
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (duplicate) return;
          onDismiss(item.id);
        }}
        className="ml-0.5 inline-flex h-4 w-4 flex-shrink-0 items-center justify-center rounded text-current opacity-55 hover:bg-white/60 hover:opacity-100"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

function TopAlertBar({ items, onDismiss }: { items: TopAlertItem[]; onDismiss: (id: string) => void }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [availableWidth, setAvailableWidth] = useState(0);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateWidth = () => setAvailableWidth(element.clientWidth);
    updateWidth();
    const resizeObserver = new ResizeObserver(updateWidth);
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, []);

  if (items.length === 0) return null;

  const totalTextLength = items.reduce((sum, item) => sum + item.plainText.length, 0);
  const estimatedContentWidth = totalTextLength * 7 + items.length * 78;
  const useMarquee = items.length > 4 || totalTextLength > 72 || (availableWidth > 0 && estimatedContentWidth > availableWidth);
  const renderedItems = items.map((item) => <TopAlertBadge key={item.id} item={item} onDismiss={onDismiss} marquee={useMarquee} />);

  if (!useMarquee) {
    return (
      <div ref={containerRef} className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2 overflow-hidden">
        {renderedItems}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="top-alert-marquee group min-w-0 flex-1 overflow-hidden rounded-md border border-slate-200 bg-white/70 px-1.5 py-1 focus-within:[--alert-marquee-state:paused] hover:[--alert-marquee-state:paused]">
      <div className="top-alert-marquee-track flex w-max items-center gap-2 [animation-play-state:var(--alert-marquee-state,running)]">
        {renderedItems}
        <div aria-hidden="true" className="flex items-center gap-2 pl-2">
          {items.map((item) => <TopAlertBadge key={`${item.id}-copy`} item={item} onDismiss={onDismiss} duplicate marquee />)}
        </div>
      </div>
    </div>
  );
}

function getRiskLevel(result: CalculationResult | null, availableCount: number, hasVolumetric: boolean): "低" | "中" | "高" {
  if (!result || availableCount === 0 || result.netProfit < 0 || result.adRiskControl?.isOverBudget) return "高";
  if (hasVolumetric || result.profitMargin < 10 || result.warnings.length > 0) return "中";
  return "低";
}

// 🔹 工具函数：导出配置
function exportConfig(input: CalculationInput) {
  const config = {
    version: "1.0",
    timestamp: new Date().toISOString(),
    input: JSON.stringify(input),
    columnMappings: {
      commission: localStorage.getItem("ozon_commission_mappings"),
      shipping: localStorage.getItem("ozon_shipping_mappings"),
    },
    exchangeRate: localStorage.getItem("ozon_exchange_rate"),
    withdrawalFee: localStorage.getItem("ozon_withdrawal_fee"),
  };
  const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ozon_config_${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

// 🔹 工具函数：导入配置
function importConfig(onSuccess: () => void, onError: (err: string) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const config = JSON.parse(text);
      if (!config.version) throw new Error("无效的配置文件");
      if (config.input) localStorage.setItem(STORAGE_KEY, config.input);
      if (config.columnMappings?.commission) localStorage.setItem("ozon_commission_mappings", config.columnMappings.commission);
      if (config.columnMappings?.shipping) localStorage.setItem("ozon_shipping_mappings", config.columnMappings.shipping);
      if (config.exchangeRate) localStorage.setItem("ozon_exchange_rate", config.exchangeRate);
      if (config.withdrawalFee) localStorage.setItem("ozon_withdrawal_fee", config.withdrawalFee);
      onSuccess();
    } catch (err) {
      onError(err instanceof Error ? err.message : "导入失败");
    }
  };
  input.click();
}

export default function Home() {
  const { getCommissionByCategory, getShippingChannels, commissionData, shippingData, commissionLoaded, shippingLoaded, loadCommissionData, loadShippingData, updateColumnMapping, updateInterceptionConfig, lastImportSummary, importedDataMeta } = useDataHub();
  const [storedInput, setInput] = useState<CalculationInput>(DEFAULT_INPUT);
  const [inputRestored, setInputRestored] = useState(false);
  const [exchangeRatesOpen, setExchangeRatesOpen] = useState(false);
  const exchangeRateMode = storedInput.exchangeRateMode ?? "auto";
  const exchangeQuote = useExchangeQuote(inputRestored && exchangeRateMode === "auto");
  const savedRates = useMemo<ExchangeRates>(() => ({
    rubPerCny: positiveRate(storedInput.exchangeRate) ?? DEFAULT_INPUT.exchangeRate,
    rubPerEur: positiveRate(storedInput.importVat?.rubPerEur),
  }), [storedInput.exchangeRate, storedInput.importVat?.rubPerEur]);
  const activeRates = exchangeRateMode === "manual"
    ? (storedInput.manualExchangeRates ?? savedRates)
    : (exchangeQuote.quote?.rates ?? savedRates);
  const activeImportVat = useMemo(() => storedInput.importVat && { ...storedInput.importVat, rubPerEur: activeRates.rubPerEur }, [activeRates.rubPerEur, storedInput.importVat]);
  const input = useMemo<CalculationInput>(() => ({
    ...storedInput,
    exchangeRate: activeRates.rubPerCny,
    importVat: activeImportVat,
  }), [storedInput, activeRates, activeImportVat]);
  const changeExchangeRateMode = (mode: ExchangeRateMode) => {
    setInput((prev) => ({
      ...prev,
      exchangeRateMode: mode,
      manualExchangeRates: prev.manualExchangeRates ?? activeRates,
    }));
  };
  const changeManualRates = (manualExchangeRates: ExchangeRates) => {
    setInput((prev) => ({ ...prev, manualExchangeRates }));
  };
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [showAllAvailable, setShowAllAvailable] = useState(false); // 🔹 显示全部可用渠道
  const [showAllUnavailable, setShowAllUnavailable] = useState(false); // 🔹 显示全部不可用渠道
  const [sortMode, setSortMode] = useState<'cost' | 'time' | 'rating'>('cost'); // 🔹 推荐物流排序模式
  const [dataManagementOpen, setDataManagementOpen] = useState(false); // 🔹 数据管理抽屉状态
  const [syncingOfficialRates, setSyncingOfficialRates] = useState(false);
  const [officialRateStatus, setOfficialRateStatus] = useState<Partial<Record<OfficialRateKind, { ok: boolean; message: string }>>>({});
  const officialSyncRunning = useRef(false);
  const dataManagementRef = useRef<HTMLDivElement>(null);
  const [commissionFileName, setCommissionFileName] = useState<string>("");
  const [shippingFileName, setShippingFileName] = useState<string>("");
  
  // 🔹 CSV 映射弹窗状态
  const [mappingDialogOpen, setMappingDialogOpen] = useState(false);
  const [mappingDataType, setMappingDataType] = useState<"commission" | "shipping">("shipping");
  const [pendingMappingFile, setPendingMappingFile] = useState<File | null>(null);
  const [parsedCsvData, setParsedCsvData] = useState<ParsedData | null>(null);
  
  // 防抖保存的定时器
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
  
  // 🔹 利润率锁定状态：null=未锁定, 数字=锁定的利润率值(%)
  const [lockedMargin, setLockedMargin] = useState<number | null>(null);
  
  // 🔹 致命错误诊断面板
  const [showDiagnostic, setShowDiagnostic] = useState(false);
  
  // 🔹 诊断通栏折叠状态（持久化）
  const [diagnosticBarCollapsed, setDiagnosticBarCollapsed] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("diagnostic-bar-collapsed");
      if (saved === "true") setDiagnosticBarCollapsed(true);
    } catch { /* 忽略 */ }
  }, []);
  useEffect(() => {
    localStorage.setItem("diagnostic-bar-collapsed", String(diagnosticBarCollapsed));
  }, [diagnosticBarCollapsed]);
  
  // 🔹 ESC 键关闭诊断面板
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showDiagnostic) {
        setShowDiagnostic(false);
      }
      if (e.key === 'Escape' && dataManagementOpen) {
        setDataManagementOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showDiagnostic, dataManagementOpen]);

  useEffect(() => {
    if (!dataManagementOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && dataManagementRef.current?.contains(target)) {
        return;
      }
      setDataManagementOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [dataManagementOpen]);
  
  // 🔹 渠道收藏夹
  const [favoriteChannels, setFavoriteChannels] = useState<string[]>([]);
  
  // 🔹 上传成功提示状态
  const [uploadToast, setUploadToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(() => new Set());
  
  // 🔹 上传提示自动消失
  useEffect(() => {
    if (uploadToast) {
      const timer = setTimeout(() => setUploadToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [uploadToast]);
  
  // 加载收藏夹
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ozon-favorite-channels");
      if (saved) {
        setFavoriteChannels(JSON.parse(saved));
      }
    } catch {}
  }, []);
  
  // 🔹 批量计算状态
  const [batchSource, setBatchSource] = useState<{ rows: ReturnType<typeof parseBatchCsvInput>["rows"]; input: CalculationInput } | null>(null);
  const [isBatchCalculating, setIsBatchCalculating] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchSortMode, setBatchSortMode] = useState<BatchSortMode>("profit");
  
  // 🔹 多件装确认对话框状态
  const [multiItemDialogOpen, setMultiItemDialogOpen] = useState(false);
  const [multiItemDialogPrevCount, setMultiItemDialogPrevCount] = useState(DEFAULT_INPUT.multiItemCount);
  const [pendingMultiItemForm, setPendingMultiItemForm] = useState<CalculationInput | null>(null);
  const prevMultiItemCountRef = useRef(input.multiItemCount);
  const multiItemDialogOpenRef = useRef(false);
  
  // 同步 ref
  useEffect(() => {
    multiItemDialogOpenRef.current = multiItemDialogOpen;
  }, [multiItemDialogOpen]);
  
  // 🔹 页面加载时从 localStorage 恢复数据
  useEffect(() => {
    try {
      const savedData = localStorage.getItem(STORAGE_KEY);
      if (savedData) {
        const parsedData = JSON.parse(savedData) as CalculationInput;
        setInput({
          ...DEFAULT_INPUT,
          ...parsedData,
          exchangeRateMode: parsedData.exchangeRateMode === "manual" ? "manual" : "auto",
          manualExchangeRates: {
            rubPerCny: positiveRate(parsedData.manualExchangeRates?.rubPerCny ?? parsedData.exchangeRate) ?? DEFAULT_INPUT.exchangeRate,
            rubPerEur: positiveRate(parsedData.manualExchangeRates ? parsedData.manualExchangeRates.rubPerEur : parsedData.importVat?.rubPerEur),
          },
          cpcBillingMode: parsedData.cpcBillingMode || "bidCvr",
          cpcSalesPercent: parsedData.cpcSalesPercent || 0,
          starPlanEnabled: parsedData.starPlanEnabled || false,
          starPlanRate: parsedData.starPlanRate ?? 1.5,
          ozonPremiumEnabled: parsedData.ozonPremiumEnabled || false,
          ozonPremiumRate: parsedData.ozonPremiumRate ?? 2.5,
          valueLimitCurrency: parsedData.valueLimitCurrency || "RMB",
          logisticsMode: parsedData.logisticsMode === "OGL" ? "OGL" : "thirdParty",
          fulfillmentMode: parsedData.fulfillmentMode || "RFBS",
          tertiaryCategory: parsedData.tertiaryCategory || "",
        });
      }
      
      // 物流渠道只保留当前会话选择，避免刷新后锁定过期渠道。
      localStorage.removeItem("ozon-locked-channel");

      // 🔹 恢复利润率锁定状态
      const savedLockedMargin = localStorage.getItem("ozon-locked-margin");
      if (savedLockedMargin !== null) {
        const margin = Number(savedLockedMargin);
        if (Number.isFinite(margin)) setLockedMargin(normalizePricingTarget(margin));
      }
    } catch (error) {
      console.error("Failed to load saved data:", error);
    } finally {
      setInputRestored(true);
    }
  }, []);

  // 🔹 自动保存到 localStorage（带防抖，避免频繁写入）
  useEffect(() => {
    if (!inputRestored) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }
    
    saveTimerRef.current = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(storedInput));
      } catch (error) {
        console.error("Failed to save data:", error);
      }
    }, 500); // 500ms 防抖延迟

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [inputRestored, storedInput]);

  // 全局汇率和提现费同步
  const handleWithdrawalFeeChange = useCallback((fee: number) => {
    setInput((prev) => ({ ...prev, withdrawalFee: fee }));
  }, []);

  const handleExchangeRateBufferChange = useCallback((buffer: number) => {
    setInput((prev) => ({ ...prev, exchangeRateBuffer: buffer }));
  }, []);

  // 获取当前类目的佣金配置
  const commission = useMemo(
    () => getCommissionByCategory(input.primaryCategory, input.secondaryCategory, input.tertiaryCategory),
    [input.primaryCategory, input.secondaryCategory, input.tertiaryCategory, getCommissionByCategory]
  );

  // 🔹 计算风险调整口径：前台 RUB 价格不变，回款汇率按安全缓冲恶化。
  const effectiveRubPerCny = useMemo(() => {
    return getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer);
  }, [input.exchangeRate, input.exchangeRateBuffer]);

  const exchangeRiskMultiplier = useMemo(
    () => 1 + normalizeExchangeRateBuffer(input.exchangeRateBuffer) / 100,
    [input.exchangeRateBuffer]
  );

  const effectiveTargetPriceRMB = useMemo(
    () => getRiskAdjustedRevenueRMB(input.targetPriceRMB, input.exchangeRateBuffer),
    [input.targetPriceRMB, input.exchangeRateBuffer]
  );

  const toDisplayPriceRMB = useCallback(
    (riskAdjustedPriceRMB: number) => {
      const cents = riskAdjustedPriceRMB * exchangeRiskMultiplier * 100;
      const nearest = Math.round(cents);
      return (compareCurrencyAmount(cents, nearest) === 0 ? nearest : Math.ceil(cents)) / 100;
    },
    [exchangeRiskMultiplier]
  );

  // 物流货值用未扣减的成交价和原始报价汇率。
  const isFavoritesFilter = input.designatedProviders?.includes("__favorites__") ?? false;
  const providers = useMemo(() => (input.designatedProviders || []).filter(p => p && p !== "__favorites__"), [input.designatedProviders]);
  const pricingChannels = useMemo(() => shippingData.filter((channel) =>
    getLogisticsMode(channel) === (input.logisticsMode || "thirdParty")
      && (!providers.length || providers.includes(channel.thirdParty))
      && (!isFavoritesFilter || favoriteChannels.includes(channel.id))
  ), [favoriteChannels, input.logisticsMode, isFavoritesFilter, providers, shippingData]);
  
  const baseShippingChannels = useMemo(() => {
    // 转换为逗号分隔的字符串（空表示全部）
    const providerStr = providers.length > 0 ? providers.join(",") : "";
    return getShippingChannels(
      input.length,
      input.width,
      input.height,
      input.weight,
      input.targetPriceRMB,
      input.exchangeRate,
      input.valueLimitCurrency,
      input.hasBattery, // 🔹 传入是否带电
      input.hasLiquid, // 🔹 传入是否带液体
      providerStr,
      input.logisticsMode || "thirdParty"
    );
  }, [input.length, input.width, input.height, input.weight, input.targetPriceRMB, input.exchangeRate, input.valueLimitCurrency, input.hasBattery, input.hasLiquid, input.logisticsMode, providers, getShippingChannels]);
  
  // 🔹 应用收藏夹筛选
  const shippingChannels = useMemo(() => {
    if (isFavoritesFilter) {
      // 收藏夹：合并所有渠道后显示
      const allFavorites = baseShippingChannels.available.filter(ch => favoriteChannels.includes(ch.id));
      return {
        available: allFavorites,
        unavailable: [],
      };
    }
    return baseShippingChannels;
  }, [baseShippingChannels, isFavoritesFilter, favoriteChannels, shippingData]);

  // 🔹 推荐物流排序：按费用/时效/评分排序（定义在 channelCosts 之后，见下方）

  const getRecommendedChannel = useCallback((channels: ShippingChannel[]) => {
    const sorted = [...channels];
    switch (sortMode) {
      case "cost":
        sorted.sort((a, b) => {
          const costA = calculateShippingCost(a, input.weight, input.length, input.width, input.height, input.weight);
          const costB = calculateShippingCost(b, input.weight, input.length, input.width, input.height, input.weight);
          return costA - costB;
        });
        break;
      case "time":
        sorted.sort((a, b) => a.deliveryTime - b.deliveryTime);
        break;
      case "rating":
        sorted.sort((a, b) => (b.ozonRating || 0) - (a.ozonRating || 0));
        break;
    }
    return sorted[0] || null;
  }, [input.height, input.length, input.weight, input.width, sortMode]);

  useEffect(() => {
    if (!selectedChannelId) return;
    const stillAvailable = shippingChannels.available.some((channel) => channel.id === selectedChannelId);
    if (!stillAvailable) {
      setSelectedChannelId(null);
    }
  }, [selectedChannelId, shippingChannels.available]);

  // 默认选中当前推荐排序下的第一条；用户点击后仅当前会话临时选择。
  const selectedChannel = useMemo(() => {
    if (selectedChannelId) {
      const ch = shippingChannels.available.find((c) => c.id === selectedChannelId);
      if (ch) return ch;
    }
    return getRecommendedChannel(shippingChannels.available);
  }, [selectedChannelId, shippingChannels.available, getRecommendedChannel]);

  // 🔹 创建计算用的 input（使用实际 RUB/CNY 汇率）
  const effectiveInput = useMemo(() => {
    return {
      ...input,
      targetPriceRMB: effectiveTargetPriceRMB,
      exchangeRate: effectiveRubPerCny,
      quoteExchangeRate: input.exchangeRate,
    };
  }, [input, effectiveTargetPriceRMB, effectiveRubPerCny]);

  // 执行完整计算（使用实际汇率）
  const result = useMemo(
    () => performFullCalculation(effectiveInput, commission, selectedChannel),
    [effectiveInput, commission, selectedChannel]
  );
  
  const recommendationChannels = useMemo(() => {
    // 尺寸、重量和禁运条件保持不变，只纳入当前可发或仅因货值被拦截的渠道。
    const visibleIds = new Set(pricingChannels.map(({ id }) => id));
    const blockedByValue = baseShippingChannels.unavailable.filter(({ interceptionReasons }) =>
      interceptionReasons.length > 0 && interceptionReasons.every(({ dimension }) => dimension === "货值")
    );
    return [...baseShippingChannels.available, ...blockedByValue].filter(({ id }) => visibleIds.has(id));
  }, [baseShippingChannels, pricingChannels]);
  const targetMargin = lockedMargin ?? normalizePricingTarget(input.pricingTargetMargin);
  const recommendationIssue = !commission
    ? "请先选定已匹配佣金的类目。"
    : [input.length, input.width, input.height, input.weight].some((value) => !positiveRate(value))
      ? "请先填写包装尺寸和实重。"
      : recommendationChannels.length === 0
        ? "在当前物流类型和筛选范围内，没有符合重量、尺寸及商品属性的渠道。"
        : null;
  const pricingRecommendations = useMemo(() => commission && !recommendationIssue
    ? calculatePricingRecommendations(input, commission, recommendationChannels, targetMargin, selectedChannel?.id)
    : null, [commission, input, recommendationChannels, recommendationIssue, selectedChannel?.id, targetMargin]);

  const openPricingRecommendations = useCallback(() => {
    const panel = document.getElementById(PRICING_RECOMMENDATION_ID);
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "nearest" });
  }, []);


  // 计算六档定价推荐矩阵（使用实际汇率）
  const sixTierPricing = useMemo(() => {
    if (!commission) return [];
    return calculateSixTierPricing(effectiveInput, commission, selectedChannel || undefined, recommendationChannels);
  }, [effectiveInput, commission, selectedChannel, recommendationChannels]);

  const displaySixTierPricing = useMemo(() => {
    return sixTierPricing.map((tier) => {
      if (tier.disabled || !tier.priceRMB) return tier;
      const displayPriceRMB = toDisplayPriceRMB(tier.priceRMB);
      return {
        ...tier,
        priceRMB: displayPriceRMB,
        priceRUB: cnyToRub(displayPriceRMB, input.exchangeRate),
      };
    });
  }, [input.exchangeRate, sixTierPricing, toDisplayPriceRMB]);

  // 按前台售价生成曲线；每个点重新计入佣金、广告和两类税。
  const profitCurve = useMemo(() => {
    if (!commission || !selectedChannel || input.targetPriceRMB <= 0) return [];
    const current = input.targetPriceRMB;
    const min = Math.max(0.01, current * 0.3);
    const max = current * 2.5;
    const prices = [...new Set([current, ...Array.from({ length: 81 }, (_, index) =>
      Math.round((min + (max - min) * index / 80) * 100) / 100)])].sort((a, b) => a - b);
    const range = getShippingValueRange(selectedChannel, input.valueLimitCurrency);
    return prices.map((priceRMB) => {
      const priceRUB = cnyToRub(priceRMB, input.exchangeRate);
      const cargoValue = range.currency === "RUB" ? priceRUB : priceRMB;
      const canShip = (range.min === undefined || compareCurrencyAmount(cargoValue, range.min) >= 0)
        && (range.max === undefined || compareCurrencyAmount(cargoValue, range.max) <= 0);
      const quote = canShip ? calculatePriceQuote({
        ...effectiveInput,
        targetPriceRMB: getRiskAdjustedRevenueRMB(priceRMB, input.exchangeRateBuffer),
      }, commission, selectedChannel) : null;
      return { priceRMB, priceRUB, profit: quote?.netProfit ?? null, commissionRate: quote?.commissionRate ?? null };
    });
  }, [commission, effectiveInput, input.exchangeRate, input.exchangeRateBuffer, input.targetPriceRMB, input.valueLimitCurrency, selectedChannel]);

  const stressTest = useMemo(() => ({
    at5PercentDrop: calculateSettlementScenario(effectiveInput, commission, selectedChannel, effectiveRubPerCny * 1.05).profit,
    at10PercentDrop: calculateSettlementScenario(effectiveInput, commission, selectedChannel, effectiveRubPerCny * 1.10).profit,
  }), [commission, effectiveInput, effectiveRubPerCny, selectedChannel]);

  // 多件装利润
  const multiItemProfit = useMemo(() => {
    const count = Math.floor(input.multiItemCount || 1);
    if (!commission || count < 2 || input.targetPriceRMB <= 0 || input.weight <= 0) return null;
    const { length, width, height, weight, hasBattery, hasLiquid } = input;
    const eligible = getShippingChannels(length, width, height, weight * count, input.targetPriceRMB * count,
      input.exchangeRate, input.valueLimitCurrency, hasBattery, hasLiquid, providers.join(","), input.logisticsMode || "thirdParty").available;
    const billable = (channel: ShippingChannel) => getChargeableWeight(length, width, height, weight, channel).chargeable * count;
    const eligibleIds = new Set(pricingChannels.map(({ id }) => id));
    const channels = eligible.filter((channel) => eligibleIds.has(channel.id) && (!(channel.maxWeight > 0) || billable(channel) <= channel.maxWeight));
    const channel = channels.find(({ id }) => id === selectedChannel?.id)
      ?? channels.sort((a, b) => calculateShippingCost(a, billable(a)) - calculateShippingCost(b, billable(b)))[0];
    return channel ? { ...calculateMultiItemProfit(count, effectiveInput, channel, commission), channelName: channel.name } : null;
  }, [commission, effectiveInput, getShippingChannels, input, pricingChannels, providers, selectedChannel]);

  const handleSelectChannel = useCallback((channel: ShippingChannel) => {
    setSelectedChannelId(channel.id);
  }, []);

  const updateTargetMargin = useCallback((value: number) => {
    if (lockedMargin !== null || !Number.isFinite(value) || value < -99 || value > 99) return;
    setInput((prev) => prev.pricingTargetMargin === value ? prev : { ...prev, pricingTargetMargin: value });
  }, [lockedMargin]);

  const applyPricingOption = useCallback((priceRMB: number, channelId?: string) => {
    if (!positiveRate(priceRMB)) return;
    const options = getShippingChannels(input.length, input.width, input.height, input.weight, priceRMB,
      input.exchangeRate, input.valueLimitCurrency, input.hasBattery, input.hasLiquid, providers.join(","), input.logisticsMode || "thirdParty");
    if (!channelId || !options.available.some((channel) => channel.id === channelId && (!isFavoritesFilter || favoriteChannels.includes(channel.id)))) {
      setUploadToast({ message: "这个售价已无法匹配推荐物流，请按更新后的方案选择。", type: "error" });
      return;
    }
    setSelectedChannelId(channelId);
    setInput((prev) => ({ ...prev, targetPriceRMB: priceRMB }));
  }, [favoriteChannels, getShippingChannels, input, isFavoritesFilter, providers]);

  const applyTwentyPercentTarget = useCallback(() => {
    if (lockedMargin !== null && lockedMargin !== 20) return;
    if (!commission || recommendationIssue) {
      setUploadToast({ message: recommendationIssue ?? "请先选择商品类目。", type: "error" });
      return;
    }

    updateTargetMargin(20);
    // 显式按 20% 求解，不依赖目标利润率状态更新后的下一次渲染。
    const quote = targetMargin === 20 && pricingRecommendations
      ? pricingRecommendations
      : calculatePricingRecommendations(input, commission, recommendationChannels, 20, selectedChannel?.id);
    if (!quote.recommended?.meetsTarget) {
      const taxIssue = quote.pendingTax && result.importCustoms ? importTaxPendingMessage(result.importCustoms.basis) : null;
      setUploadToast({
        message: taxIssue ?? "当前物流和成本条件下，没有达到 20% 目标利润率的可发售价。",
        type: "error",
      });
      return;
    }
    applyPricingOption(quote.recommended.priceRMB, quote.recommended.channelId);
  }, [applyPricingOption, commission, input, lockedMargin, pricingRecommendations, recommendationChannels,
    recommendationIssue, result.importCustoms, selectedChannel?.id, targetMargin, updateTargetMargin]);


  const handleInputChange = useCallback((newInput: CalculationInput) => {
    const prevCount = prevMultiItemCountRef.current;
    const newCount = newInput.multiItemCount;
    
    // 🔹 当多件装 >1 且值确实变化时，弹出确认对话框
    if (prevCount !== newCount && newCount > 1 && !multiItemDialogOpenRef.current) {
      prevMultiItemCountRef.current = newCount;
      setMultiItemDialogPrevCount(prevCount);
      setPendingMultiItemForm({ ...newInput });
      setMultiItemDialogOpen(true);
      setInput(newInput);
      return;
    }
    
    setInput(newInput);
    prevMultiItemCountRef.current = newCount;
  }, []);
  
  // 🔹 多件装确认对话框：确认重新计算
  const handleMultiItemConfirm = useCallback(() => {
    if (!pendingMultiItemForm) return;
    setInput(pendingMultiItemForm);
    prevMultiItemCountRef.current = pendingMultiItemForm.multiItemCount;
    setMultiItemDialogOpen(false);
    setPendingMultiItemForm(null);
  }, [pendingMultiItemForm]);
  
  // 🔹 多件装确认对话框：取消，回退数量
  const handleMultiItemCancel = useCallback(() => {
    setInput((prev) => ({ ...prev, multiItemCount: multiItemDialogPrevCount }));
    prevMultiItemCountRef.current = multiItemDialogPrevCount;
    setMultiItemDialogOpen(false);
    setPendingMultiItemForm(null);
  }, [multiItemDialogPrevCount]);

  // 锁定目标只固定推荐门槛。售价和计算物流由用户采纳时更新。
  const handleToggleMarginLock = useCallback(() => {
    const next = lockedMargin === null ? normalizePricingTarget(input.pricingTargetMargin) : null;
    setLockedMargin(next);
    setInput((prev) => ({ ...prev, pricingTargetMargin: targetMargin }));
    if (next === null) localStorage.removeItem("ozon-locked-margin");
    else localStorage.setItem("ozon-locked-margin", String(next));
  }, [input.pricingTargetMargin, lockedMargin, targetMargin]);


  // 🔹 一键重置输入：只清空计算输入，不清空已导入的数据表
  const handleReset = useCallback(() => {
    const confirmed = window.confirm(
      "⚠️ 确定要清空当前计算输入吗？\n\n" +
      "此操作将：\n" +
      "• 清空尺寸、重量、成本、售价、广告、税务等输入\n" +
      "• 清除临时物流选择\n" +
      "• 清除利润率锁定、批量结果和已关闭提示\n\n" +
      "已导入的佣金表和物流表会保留。"
    );
    
    if (!confirmed) return;
    
    const nextExchangeRate = Number.isFinite(input.exchangeRate) && input.exchangeRate > 0
      ? input.exchangeRate
      : DEFAULT_INPUT.exchangeRate;

    setInput({
      ...EMPTY_INPUT,
      exchangeRate: nextExchangeRate,
      exchangeRateMode: input.exchangeRateMode,
      manualExchangeRates: input.manualExchangeRates,
      pricingSettings: input.pricingSettings,
    });
    setSelectedChannelId(null);
    setLockedMargin(null);
    setBatchSource(null);
    setBatchError(null);
    setIsBatchCalculating(false);
    setShowAllAvailable(false);
    setShowAllUnavailable(false);
    setDismissedAlertIds(new Set());

    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("ozon-locked-channel");
    localStorage.removeItem("ozon-locked-margin");

    setUploadToast({ message: "✅ 已清空计算输入，导入数据已保留", type: "success" });
  }, [input.exchangeRate, input.exchangeRateMode, input.manualExchangeRates, input.pricingSettings]);

  const appendImportWarning = useCallback((message: string, summary: { warnings?: string[] }) => {
    const warning = summary.warnings?.[summary.warnings.length - 1];
    return warning ? `${message}；⚠️ ${warning}` : message;
  }, []);

  const syncOfficialRates = useCallback(async () => {
    if (officialSyncRunning.current) return;
    officialSyncRunning.current = true;
    setSyncingOfficialRates(true);
    setOfficialRateStatus({});
    try {
      const download = async (kind: OfficialRateKind) => {
        const response = await fetch(`/api/official-rates/${kind}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(90_000),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(typeof body?.error === "string" ? body.error : "无法获得官网费率文件");
        }
        const fileName = response.headers.get("x-rate-filename");
        const articleUrl = response.headers.get("x-rate-article");
        const downloadUrl = response.headers.get("x-rate-download");
        const checkedAt = response.headers.get("x-rate-checked-at");
        const articleUpdatedAt = response.headers.get("x-rate-article-updated-at") ?? undefined;
        if (!fileName || !articleUrl || !downloadUrl || !checkedAt) throw new Error("官网费率文件没有完整来源信息");
        const file = new File([await response.blob()], decodeURIComponent(fileName));
        return { file, origin: { kind, articleUrl, downloadUrl, checkedAt, articleUpdatedAt } satisfies OfficialRateOrigin };
      };

      let shippingSave = Promise.resolve();
      const outcomes = await Promise.all(OFFICIAL_RATE_KINDS.map(async (kind) => {
        try {
          const { file, origin } = await download(kind);
          // 两种物流共享同一条本地记录，串行保存；佣金独立，避免让小表等待大表下载。
          const importRates = kind === "commission"
            ? loadCommissionData(file, "overwrite", undefined, origin)
            : shippingSave.then(() => loadShippingData(file, "overwrite", undefined, origin));
          if (kind !== "commission") shippingSave = importRates.then(() => undefined, () => undefined);
          const summary = await importRates;
          const message = appendImportWarning(kind === "commission"
            ? `已更新 ${summary.categories} 个类目`
            : `已更新 ${summary.channels} 条渠道`, summary);
          setOfficialRateStatus((prev) => ({ ...prev, [kind]: { ok: true, message } }));
          return true;
        } catch (error) {
          const timeout = error instanceof Error && /^(AbortError|TimeoutError)$/.test(error.name);
          const text = timeout ? "官网请求超时，可稍后重试" : error instanceof Error ? error.message : "无法获取该来源";
          setOfficialRateStatus((prev) => ({ ...prev, [kind]: { ok: false, message: text } }));
          return false;
        }
      }));
      const updates = outcomes.filter(Boolean).length;
      const failures = OFFICIAL_RATE_KINDS.length - updates;
      setUploadToast({
        message: failures ? `已更新 ${updates} 项。另有 ${failures} 项未更新，沿用原有费率。` : "已从 Ozon 官网更新佣金、第三方物流和 OGL 费率。",
        type: updates ? "success" : "error",
      });
    } finally {
      setSyncingOfficialRates(false);
      officialSyncRunning.current = false;
    }
  }, [appendImportWarning, loadCommissionData, loadShippingData]);

  // 🔹 佣金表上传处理
  const handleCommissionFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    setCommissionFileName(file.name);
    
    try {
      // 读取文件并解析
      const { csvContent, sheetName } = await readTabularFileAsCsv(file, "commission");
      const isOfficialTarifs = sheetName === "Full ChinaHK" || sheetName === "MP Tree Tarifs CN" || /RFBS\s*->/i.test(csvContent);
      if (isOfficialTarifs) {
        const summary = await loadCommissionData(file, "overwrite");
        setUploadToast({ message: appendImportWarning(`✅ 已识别官方 Tarifs 格式：${summary.categories || 0} 个类目，RFBS ${summary.commissionModeMapped?.RFBS || 0} 条，FBP ${summary.commissionModeMapped?.FBP || 0} 条`, summary), type: "success" });
        e.target.value = "";
        return;
      }
      const parsed = smartParseCSV(csvContent, "commission");
      setParsedCsvData(parsed);
      setMappingDataType("commission");
      setPendingMappingFile(file);
      setMappingDialogOpen(true);
    } catch (err) {
      // 回退到直接加载
      try {
        const summary = await loadCommissionData(file, "overwrite");
        setUploadToast({ message: appendImportWarning(`✅ 佣金表 "${file.name}" 导入成功：${summary.categories || 0} 个类目`, summary), type: 'success' });
      } catch (loadErr) {
        console.error("上传佣金表失败:", loadErr);
        setUploadToast({ message: `❌ 佣金表导入失败: ${loadErr instanceof Error ? loadErr.message : '未知错误'}`, type: 'error' });
      }
    }
  }, [appendImportWarning, loadCommissionData]);

  // 🔹 物流表上传处理
  const handleShippingFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    setShippingFileName(file.name);
    
    try {
      // 读取文件并解析
      const { csvContent, sheetName } = await readTabularFileAsCsv(file, "shipping");
      if (/\bOGL\b/i.test(`${sheetName || ""} ${csvContent.slice(0, 8000)}`) || /发运方法|Handling Type/i.test(csvContent)) {
        const summary = await loadShippingData(file, "overwrite");
        setUploadToast({ message: appendImportWarning(`已识别OGL/混合物流表：导入${summary.channels || 0}条，按物流类型更新，其他类型保留`, summary), type: "success" });
        e.target.value = "";
        return;
      }
      const parsed = smartParseCSV(csvContent, "shipping");
      setParsedCsvData(parsed);
      setMappingDataType("shipping");
      setPendingMappingFile(file);
      setMappingDialogOpen(true);
      if (sheetName) {
        setUploadToast({ message: `✅ 已读取物流工作表：${sheetName}`, type: "success" });
      }
    } catch (err) {
      // 回退到直接加载
      try {
        const summary = await loadShippingData(file, "overwrite");
        setUploadToast({ message: appendImportWarning(`✅ 物流表 "${file.name}" 导入成功：${summary.channels || 0} 条渠道，人民币货值 ${summary.valueRMBMapped || 0} 条，卢布货值 ${summary.valueRUBMapped || 0} 条`, summary), type: 'success' });
      } catch (loadErr) {
        console.error("上传物流表失败:", loadErr);
        setUploadToast({ message: `❌ 物流表导入失败: ${loadErr instanceof Error ? loadErr.message : '未知错误'}`, type: 'error' });
      }
    } finally {
      e.target.value = "";
    }
  }, [appendImportWarning, loadShippingData]);

  const calculateBatchRows = useCallback((rows: ReturnType<typeof parseBatchCsvInput>["rows"], baseInput: CalculationInput, rates: ExchangeRates): BatchResultItem[] => {
    const batchRubPerCny = getRiskAdjustedRubPerCny(rates.rubPerCny, baseInput.exchangeRateBuffer);
    const displayFactor = 1 + normalizeExchangeRateBuffer(baseInput.exchangeRateBuffer) / 100;
    return rows.map((row, index) => {
      const rawPrice = row.targetPrice ? convertCurrency(row.targetPrice.amount, row.targetPrice.currency, "CNY", rates) : row.targetPriceRMB;
      const rowInput: CalculationInput = {
        ...baseInput,
        ...row,
        targetPriceRMB: getRiskAdjustedRevenueRMB(rawPrice ?? 0, baseInput.exchangeRateBuffer),
        exchangeRate: batchRubPerCny,
        quoteExchangeRate: rates.rubPerCny,
        importVat: baseInput.importVat && {
          ...baseInput.importVat, rubPerEur: rates.rubPerEur,
          customsValueEUR: undefined, customsWeightGrams: undefined,
        },
        valueLimitCurrency: row.valueLimitCurrency || baseInput.valueLimitCurrency,
        designatedProviders: baseInput.designatedProviders || [],
      };
      const rowCommission = getCommissionByCategory(rowInput.primaryCategory, rowInput.secondaryCategory, rowInput.tertiaryCategory);
      const priceError = row.targetPriceError || (!rawPrice ? (row.targetPrice?.currency === "EUR" ? "缺少欧元汇率，无法折算目标售价" : "缺少有效目标售价") : undefined);
      const weightError = !positiveRate(row.weight) ? "缺少有效的商品实重" : undefined;
      const taxError = importTaxPendingMessage(calculateImportVat(rowInput, rowInput.targetPriceRMB).basis);
      const commissionError = !rowCommission ? `未匹配佣金类目：${rowInput.primaryCategory || "空"} / ${rowInput.secondaryCategory || "空"}` : undefined;
      if (priceError || weightError || taxError || !rowCommission) {
        return {
          rowIndex: index + 2,
          sku: row.sku,
          input: rowInput,
          displayTargetPriceRMB: rawPrice,
          selectedChannel: null,
          result: null,
          status: "failed",
          errorReason: [priceError, weightError, taxError, commissionError].filter(Boolean).join("；"),
          availableChannelCount: 0,
          unavailableChannelCount: 0,
          riskLevel: "高",
          hasVolumetric: false,
        };
      }

      const providerStr = (rowInput.designatedProviders || [])
        .filter((provider) => provider && provider !== "__favorites__")
        .join(",");
      const rowChannels = getShippingChannels(
        rowInput.length,
        rowInput.width,
        rowInput.height,
        rowInput.weight,
        rawPrice ?? 0,
        rates.rubPerCny,
        rowInput.valueLimitCurrency,
        rowInput.hasBattery,
        rowInput.hasLiquid,
        providerStr,
        rowInput.logisticsMode || "thirdParty"
      );
      const selected = [...rowChannels.available].sort((a, b) => calculateShippingCost(a, rowInput.weight, rowInput.length, rowInput.width, rowInput.height, rowInput.weight) - calculateShippingCost(b, rowInput.weight, rowInput.length, rowInput.width, rowInput.height, rowInput.weight))[0] || null;
      if (!selected) {
        const suggestedPrice = calculateSuggestedPrice(rowChannels.unavailable, batchRubPerCny, rowInput.valueLimitCurrency, rowInput, rowCommission, 20);
        const displaySuggestedPriceRMB = Math.ceil(suggestedPrice.suggestedPriceRMB * displayFactor * 100) / 100;
        return {
          rowIndex: index + 2,
          sku: row.sku,
          input: rowInput,
          displayTargetPriceRMB: rawPrice,
          selectedChannel: null,
          result: null,
          status: "failed",
          errorReason: summarizeInterceptionReasons(rowChannels.unavailable),
          availableChannelCount: 0,
          unavailableChannelCount: rowChannels.unavailable.length,
          riskLevel: "高",
          hasVolumetric: false,
          suggestedPriceRMB: displaySuggestedPriceRMB || undefined,
        };
      }

      const calculation = performFullCalculation(rowInput, rowCommission, selected);
      const hasVolumetric = calculation.isVolumetric;
      return {
        rowIndex: index + 2,
        sku: row.sku,
        input: rowInput,
        displayTargetPriceRMB: rawPrice,
        selectedChannel: selected,
        result: calculation,
        status: "success",
        netProfit: calculation.netProfit,
        roi: calculation.roi,
        profitMargin: calculation.profitMargin,
        availableChannelCount: rowChannels.available.length,
        unavailableChannelCount: rowChannels.unavailable.length,
        riskLevel: getRiskLevel(calculation, rowChannels.available.length, hasVolumetric),
        hasVolumetric,
      };
    });
  }, [getCommissionByCategory, getShippingChannels]);

  // 保留导入时的商品和费用参数，汇率变化时重新计算该批数据。
  const batchResults = useMemo(() => batchSource
    ? calculateBatchRows(batchSource.rows, batchSource.input, activeRates)
    : [], [activeRates, batchSource, calculateBatchRows]);

  const handleBatchFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsBatchCalculating(true);
    setBatchError(null);
    setBatchSource(null);

    try {
      const { csvContent } = await readTabularFileAsCsv(file, "batch");
      const parsed = parseBatchCsvInput(csvContent);
      const parseErrorText = parsed.errors.length > 0 ? parsed.errors.join("\n") : null;
      if (parseErrorText) {
        setBatchError(parseErrorText);
      }

      if (parsed.rows.length === 0) {
        const message = parseErrorText || "批量表没有可计算的数据行";
        setBatchError(message);
        setUploadToast({ message: `❌ 批量导入失败：${message.split("\n")[0]}`, type: "error" });
        return;
      }

      const nextResults = calculateBatchRows(parsed.rows, input, activeRates);
      setBatchSource({ rows: parsed.rows, input });

      const successCount = nextResults.filter((item) => item.status === "success").length;
      const failedCount = nextResults.length - successCount + parsed.errors.length;
      setUploadToast({
        message: `✅ 批量计算完成：成功 ${successCount} 行，失败/警告 ${failedCount} 行`,
        type: successCount > 0 ? "success" : "error",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "未知错误";
      setBatchError(message);
      setUploadToast({ message: `❌ 批量导入失败：${message}`, type: "error" });
    } finally {
      setIsBatchCalculating(false);
      e.target.value = "";
    }
  }, [activeRates, calculateBatchRows, input]);

  const handleClearBatchResults = useCallback(() => {
    setBatchSource(null);
    setBatchError(null);
  }, []);

  const handleExportBatchResults = useCallback(() => {
    if (batchResults.length === 0) return;
    downloadCsv(
      `ozon_batch_results_${new Date().toISOString().slice(0, 10)}.csv`,
      ["行号", "SKU", "状态", "一级类目", "二级类目", "售价RMB", "净利", "ROI", "利润率", "风险", "可用渠道", "计抛", "推荐物流", "失败/建议", "进口增值税RMB", "进口关税RMB", "卖家承担关税RMB", "计税提示"],
      batchResults.map((item) => [
        item.rowIndex,
        item.sku || "",
        item.status === "success" ? "成功" : "失败",
        item.input.primaryCategory,
        item.input.secondaryCategory,
        item.displayTargetPriceRMB ?? item.input.targetPriceRMB,
        item.netProfit?.toFixed(2),
        item.roi?.toFixed(1),
        item.profitMargin?.toFixed(1),
        item.riskLevel,
        item.availableChannelCount,
        item.hasVolumetric ? "是" : "否",
        item.selectedChannel ? `${item.selectedChannel.thirdParty}-${item.selectedChannel.name}` : "",
        item.errorReason || (item.suggestedPriceRMB ? `建议售价>=${Math.ceil(item.suggestedPriceRMB)}` : ""),
        item.result?.costs.importVat?.toFixed(2),
        item.result?.importCustoms?.dutyRMB.toFixed(2),
        item.result?.costs.importDuty?.toFixed(2),
        item.result?.warnings.filter((warning) => warning.startsWith("进口税费待估")).join(" | "),
      ])
    );
  }, [batchResults]);

  const handleExportSingleReport = useCallback(() => {
    const activeTax = result.taxes?.enabled ? result.taxes : null;
    const importVat = result.importCustoms ?? calculateImportVat(effectiveInput, effectiveTargetPriceRMB);
    const taxPending = isImportTaxPending(importVat.basis);
    const importVatNote = {
      off: "已关闭",
      "before-start": "清关适用旧规，或购买/付款早于新规生效",
      gross: "含税实际成交价 × 22/122",
      customs: `计税基础 ¥${importVat.taxableBaseRMB.toFixed(2)}，税率 22%`,
      "missing-rate": "待估：缺少欧元兑卢布汇率",
      "missing-duty": "待估：未填写手动关税金额",
    }[importVat.basis];
    const firstSuggestion = result.suggestions[0] || (result.netProfit < 0 ? "提高售价或降低成本" : "继续观察物流与广告风险");
    const settings = normalizePricingSettings(input.pricingSettings);
    const priceEUR = convertCurrency(input.targetPriceRMB, "CNY", "EUR", activeRates);
    const ozonPricing = calculateOzonPricing(input.targetPriceRMB, input.exchangeRate, settings);
    const describeFactor = (base: string, multiplier: number) =>
      `${base} × ${formatPricingFactor(multiplier)}（等效 ${getPricingFactor("discount", multiplier).toFixed(2)} 折反推），向上取整到元`;
    downloadCsv(
      `ozon_single_report_${new Date().toISOString().slice(0, 10)}.csv`,
      ["模块", "项目", "值", "说明"],
      [
        ["输入", "一级类目", input.primaryCategory, ""],
        ["输入", "二级类目", input.secondaryCategory, ""],
        ...(input.tertiaryCategory ? [["输入", "三级类目", input.tertiaryCategory, ""]] : []),
        ["输入", "经营模式", input.fulfillmentMode || "RFBS", "平台佣金口径"],
        ["输入", "尺寸", `${input.length}x${input.width}x${input.height} cm`, ""],
        ["输入", "重量", formatWeightWithKg(input.weight), "输入单位仍为 g"],
        ["定价", "目标售价RMB", input.targetPriceRMB, ""],
        ["定价", "目标售价RUB", cnyToRub(input.targetPriceRMB, input.exchangeRate).toFixed(2), ""],
        ["定价", "目标售价EUR", priceEUR?.toFixed(2), "按当前汇率折算"],
        ["汇率", "1 CNY 兑 RUB", activeRates.rubPerCny.toFixed(6), exchangeRateMode === "auto" ? "自动模式" : "手填"],
        ["汇率", "1 EUR 兑 RUB", activeRates.rubPerEur?.toFixed(6), exchangeRateMode === "auto" ? "自动模式" : "手填"],
        ...(input.exchangeRateBuffer > 0 ? [
          ["汇率", "安全缓冲", `${input.exchangeRateBuffer}%`, "利润按风险回款口径计算"],
          ["汇率", "风险回款RMB", effectiveTargetPriceRMB.toFixed(2), "前台RUB不变，回款汇率恶化后的收入"],
          ["汇率", "风险回款汇率", `1 CNY = ${effectiveRubPerCny.toFixed(4)} RUB`, "用于净利/ROI/利润率计算"],
        ] : []),
        ["定价", "计算方式", settings.mode === "multiplier" ? "按倍数" : "按折扣", ""],
        ["定价", "最高价格系数", formatPricingFactor(getPricingFactor(settings.mode, settings.highestMultiplier)), describeFactor("目标售价", settings.highestMultiplier)],
        ["定价", "划线价系数", formatPricingFactor(getPricingFactor(settings.mode, settings.strikeMultiplier)), describeFactor("最高价格", settings.strikeMultiplier)],
        ...(ozonPricing.isValid ? [
          ["定价", "最高价格RMB", ozonPricing.highestPriceRMB, describeFactor("目标售价", settings.highestMultiplier)],
          ["定价", "划线价RMB", ozonPricing.strikePriceRMB, describeFactor("最高价格", settings.strikeMultiplier)],
          ["定价", "最高价格RUB", ozonPricing.highestPriceRUB, "按当前汇率折算"],
          ["定价", "划线价RUB", ozonPricing.strikePriceRUB, "按当前汇率折算"],
        ] : []),
        ["结果", "净利润", result.netProfit.toFixed(2), [!selectedChannel ? "未计跨境运费" : "", taxPending ? "未计进口税费" : ""].filter(Boolean).join("；")],
        ["结果", "ROI", result.roi.toFixed(1), "%"],
        ["结果", "利润率", result.profitMargin.toFixed(1), "%"],
        ["成本", "总成本", result.costs.total.toFixed(2), ""],
        ["成本", "进口增值税", taxPending ? "" : importVat.amount.toFixed(2), importVatNote],
        ["成本", "卖家承担的进口关税", taxPending ? "" : importVat.sellerDutyRMB.toFixed(2), "计入卖家总成本"],
        ["税务", "应付进口关税", taxPending ? "" : importVat.dutyRMB.toFixed(2), input.importVat?.dutyPayer === "seller" ? "卖家承担" : "买家承担"],
        ["税务", "估算申报货值EUR", importVat.goodsValueEUR?.toFixed(2), ""],
        ["税务", "进口税制情景", importVat.basis === "off" ? "未启用" : importVat.regime === "legacy" ? "旧规个人邮包" : "2027新规试算", `假设切换日 ${importVat.effectiveOn}`],
        ["成本", "支付手续费", result.costs.paymentFee.toFixed(2), `${input.paymentFee || 0}%`],
        ["成本", "星星计划", (result.costs.starPlanFee || 0).toFixed(2), input.starPlanEnabled ? `${input.starPlanRate || 1.5}%` : "关闭"],
        ["成本", "Ozon Premium", (result.costs.ozonPremiumFee || 0).toFixed(2), input.ozonPremiumEnabled ? `${input.ozonPremiumRate || 2.5}%` : "关闭"],
        ["物流", "选中渠道", selectedChannel ? `${selectedChannel.thirdParty}-${selectedChannel.name}` : "无", ""],
        ["物流", "类型", input.logisticsMode === "OGL" ? "官方OGL物流" : "第三方物流", ""],
        ["物流", "OGL电子服务费", result.costs.oglServiceFee || 0, "RMB，已计入总成本"],
        ["物流", "计费重", formatWeightWithKg(result.chargeableWeight), "计算单位仍为 g"],
        ["风险", "警告", result.warnings.join(" | "), ""],
        ["建议", "首要建议", firstSuggestion, ""],
        ["汇率", "5%回款恶化利润", stressTest.at5PercentDrop.toFixed(2), "1 CNY = N RUB"],
        ["汇率", "10%回款恶化利润", stressTest.at10PercentDrop.toFixed(2), "1 CNY = N RUB"],
        ...(activeTax ? [
          ["税务", "增值税估算", activeTax.vatPayable.toFixed(2), ""],
          ["税务", "企业所得税", activeTax.corporateTax.toFixed(2), ""],
        ] : []),
      ]
    );
  }, [activeRates, effectiveInput, effectiveRubPerCny, effectiveTargetPriceRMB, exchangeRateMode, input, result, selectedChannel, stressTest]);

  const handleCopyOzonPrice = useCallback(async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setUploadToast({ message: `✅ 已复制${label}: ${value}`, type: "success" });
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setUploadToast({ message: `✅ 已复制${label}: ${value}`, type: "success" });
    }
  }, []);
  
  // 🔹 映射确认处理
  const handleMappingConfirm = useCallback(async (mappings: FieldMapping[]) => {
    setMappingDialogOpen(false);
    
    if (pendingMappingFile) {
      try {
        if (mappingDataType === "commission") {
          const mappingRecord = Object.fromEntries(
            mappings.map((m) => [m.systemField, m.columnIndex])
          ) as Record<string, number>;
          updateColumnMapping("commission", mappingRecord);
          const summary = await loadCommissionData(pendingMappingFile, "overwrite", mappingRecord);
          setUploadToast({ message: appendImportWarning(`✅ 佣金表导入成功：${summary.categories || 0} 个类目`, summary), type: 'success' });
        } else {
          const mappingRecord = Object.fromEntries(
            mappings.map((m) => [m.systemField, m.columnIndex])
          ) as Record<string, number>;
          updateColumnMapping("shipping", mappingRecord);
          const summary = await loadShippingData(pendingMappingFile, "overwrite", mappingRecord);
          setUploadToast({ message: appendImportWarning(`✅ 物流表导入成功：${summary.channels || 0} 条渠道，人民币货值 ${summary.valueRMBMapped || 0} 条，卢布货值 ${summary.valueRUBMapped || 0} 条`, summary), type: 'success' });
          
          // 🔹 物流表：提取拦截配置并保存
          const config: Record<string, boolean> = {};
          mappings.forEach(m => {
            if (m.interceptionEnabled !== undefined) {
              config[m.systemField] = m.interceptionEnabled;
            }
          });
          updateInterceptionConfig(config);
        }
      } catch (err) {
        console.error("上传数据失败:", err);
      }
    }
    
    setPendingMappingFile(null);
    setParsedCsvData(null);
  }, [appendImportWarning, pendingMappingFile, mappingDataType, loadCommissionData, loadShippingData, updateColumnMapping, updateInterceptionConfig]);
  
  // 🔹 映射取消处理
  const handleMappingCancel = useCallback(() => {
    setMappingDialogOpen(false);
    setPendingMappingFile(null);
    setParsedCsvData(null);
  }, []);

  // 计算卢布售价
  // 🔴 修复：exchangeRate = 1 CNY 对应的 RUB 数量，RMB → RUB 应使用乘法
  const priceRUB = cnyToRub(input.targetPriceRMB, input.exchangeRate);

  const interceptionBreakdown = useMemo(() => {
    const base = ["货值", "实重", "边长", "尺寸总和", "体积重", "电池", "液体"];
    const counts = new Map<string, number>(base.map((key) => [key, 0]));
    shippingChannels.unavailable.forEach((channel) => {
      channel.interceptionReasons?.forEach((reason) => {
        counts.set(reason.dimension, (counts.get(reason.dimension) || 0) + 1);
      });
    });
    return Array.from(counts.entries()).map(([dimension, count]) => ({ dimension, count }));
  }, [shippingChannels.unavailable]);

  const dataStatus = useMemo(() => {
    const valueCoverage = shippingData.length > 0
      ? Math.round((shippingData.filter((ch) => ch.minValue !== undefined || ch.maxValue !== undefined || ch.minValueRUB !== undefined || ch.maxValueRUB !== undefined).length / shippingData.length) * 100)
      : 0;
    const missingLogisticsFields = shippingData.filter((ch) => ch.volumetricDivisor === undefined || ch.volumetricDivisor === null || !ch.deliveryTime || !ch.maxWeight).length;
    const hasImportedData = Boolean(importedDataMeta.commission || importedDataMeta.shipping || lastImportSummary);
    const usingDefaultData = commissionLoaded && shippingLoaded && !hasImportedData && commissionData.length > 0 && shippingData.length > 0;
    const latestImportAt = [importedDataMeta.commission?.importedAt, importedDataMeta.shipping?.importedAt]
      .filter(Boolean)
      .sort((a, b) => new Date(b as string).getTime() - new Date(a as string).getTime())[0] as string | undefined;
    const officialOrigins = {
      commission: importedDataMeta.commission?.summary?.officialRateOrigin,
      thirdParty: shippingData.find((channel) => getLogisticsMode(channel) === "thirdParty" && channel.officialRateOrigin)?.officialRateOrigin,
      ogl: shippingData.find((channel) => getLogisticsMode(channel) === "OGL" && channel.officialRateOrigin)?.officialRateOrigin,
    };
    return {
      commissionCategories: commissionData.length,
      shippingChannels: shippingData.length,
      valueCoverage,
      missingLogisticsFields,
      usingDefaultData,
      commissionImportedAt: importedDataMeta.commission?.importedAt,
      shippingImportedAt: importedDataMeta.shipping?.importedAt,
      latestImportAt,
      storageError: importedDataMeta.lastPersistenceError,
      officialOrigins,
      label: usingDefaultData ? "默认样例数据" : Object.values(officialOrigins).some(Boolean) ? "含官网同步数据" : "用户最后导入数据",
    };
  }, [commissionData.length, commissionLoaded, importedDataMeta, lastImportSummary, shippingData, shippingLoaded]);

  const operationalStatus = shippingData.length === 0 || commissionData.length === 0
    ? { label: "数据缺失", className: "bg-slate-100 text-slate-700 border-slate-300" }
    : shippingChannels.available.length === 0
      ? { label: "不可发", className: "bg-red-100 text-red-700 border-red-300" }
      : result.netProfit < 0 || result.adRiskControl?.isOverBudget
        ? { label: "高风险", className: "bg-red-100 text-red-700 border-red-300" }
        : result.warnings.length > 0 || result.isVolumetric
          ? { label: "有风险", className: "bg-amber-100 text-amber-700 border-amber-300" }
          : { label: "正常", className: "bg-emerald-100 text-emerald-700 border-emerald-300" };

  // 🔹 预计算渠道运费（仅可用渠道，不可用渠道按需计算）
  const channelCosts = useMemo(() => {
    const map = new Map<string, number>();
    // 🔴 优化：仅计算可用渠道的运费，不可用渠道不参与核心计算
    for (const ch of shippingChannels.available) {
      map.set(ch.id, calculateShippingCost(ch, input.weight, input.length, input.width, input.height, input.weight));
    }
    // 不可用渠道也计算（用于显示参考价格），但延迟到需要时
    for (const ch of shippingChannels.unavailable.slice(0, 20)) {
      map.set(ch.id, calculateShippingCost(ch, input.weight, input.length, input.width, input.height, input.weight));
    }
    return map;
  }, [shippingChannels.available, shippingChannels.unavailable, input.weight, input.length, input.width, input.height]);

  // 🔹 预计算所有渠道的计费模式信息
  const channelBillingInfo = useMemo(() => {
    const map = new Map<string, { 
      mode: string; 
      billingWeight: number; 
      actualWeight: number; 
      volumetricWeight: number; 
      isVolumetric: boolean; 
      divisor: number;
    }>();
    for (const ch of [...shippingChannels.available, ...shippingChannels.unavailable]) {
      const info = parseBillingWeight(ch, input.length, input.width, input.height, input.weight);
      map.set(ch.id, {
        mode: getBillingModeDescription(ch),
        billingWeight: info.billingWeight,
        actualWeight: info.actualWeight,
        volumetricWeight: info.volumetricWeight,
        isVolumetric: info.isVolumetric,
        divisor: info.divisor,
      });
    }
    return map;
  }, [shippingChannels.available, shippingChannels.unavailable, input.weight, input.length, input.width, input.height]);
  
  // 🔹 当前选中渠道的计费信息（用于输入面板计抛预警同步）
  const selectedBillingInfo = useMemo(() => {
    if (!selectedChannel) return null;
    return channelBillingInfo.get(selectedChannel.id) || null;
  }, [selectedChannel, channelBillingInfo]);

  const dimensionOrWeightExceeded = useMemo(() => {
    const dimEx = shippingChannels.available.find(ch =>
      detectShippingDimensionLimits(input.length, input.width, input.height, ch)
        .some((warning) => warning.warning.startsWith("🚫"))
    );
    const weightEx = shippingChannels.available.find(ch => ch.maxWeight && input.weight > ch.maxWeight);
    return Boolean(dimEx || weightEx);
  }, [input.height, input.length, input.weight, input.width, shippingChannels.available]);

  const priceLimitAlertInfo = useMemo(() => {
    if (shippingChannels.available.length > 0) return null;

    const valueBlockedChannel = shippingChannels.unavailable.find(ch => ch.interceptionReasons?.some((reason) => reason.dimension === "货值"));
    if (!valueBlockedChannel) return null;
    const { currency, min: minValue, max: maxValue } = getShippingValueRange(valueBlockedChannel, input.valueLimitCurrency);
    const useRmbLimit = currency === "RMB";
    const currentValue = useRmbLimit ? input.targetPriceRMB : cnyToRub(input.targetPriceRMB, input.exchangeRate);
    const unit = useRmbLimit ? "¥" : "₽";
    const isPriceTooHigh = maxValue !== undefined && compareCurrencyAmount(currentValue, maxValue) > 0;
    const isPriceTooLow = minValue !== undefined && compareCurrencyAmount(currentValue, minValue) < 0;

    if (!valueBlockedChannel || (maxValue === undefined && minValue === undefined) || (!isPriceTooHigh && !isPriceTooLow)) {
      return null;
    }

    return {
      currentValue,
      isPriceTooHigh,
      isPriceTooLow,
      maxValue,
      minValue,
      unit,
      useRmbLimit,
    };
  }, [input.exchangeRate, input.targetPriceRMB, input.valueLimitCurrency, shippingChannels.available.length, shippingChannels.unavailable]);

  const rawTopAlerts = useMemo<TopAlertItem[]>(() => {
    const alerts: TopAlertItem[] = [];

    alerts.push({
      id: `operational-status-${operationalStatus.label}`,
      severity: operationalStatus.label === "正常" ? "success" : operationalStatus.label === "有风险" ? "warning" : "danger",
      label: (
        <span className="inline-flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full bg-current" />
          <span>{operationalStatus.label}</span>
        </span>
      ),
      plainText: `经营状态：${operationalStatus.label}`,
      action: (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setShowDiagnostic((open) => !open);
          }}
          className="ml-1 rounded bg-white/40 px-1.5 py-0.5 text-[10px] font-bold hover:bg-white/70"
        >
          查看诊断
        </button>
      ),
    });

    alerts.push({
      id: `sales-context-${input.valueLimitCurrency}-${input.fulfillmentMode || "RFBS"}-${input.targetPriceRMB}-${input.exchangeRate}`,
      severity: "info",
      label: (
        <>
          货值口径：{input.valueLimitCurrency === "RMB" ? "人民币" : "卢布"}
          <span className="mx-1 opacity-45">|</span>
          模式：{input.fulfillmentMode || "RFBS"}
          <span className="mx-1 opacity-45">|</span>
          售价：{cnyToRub(input.targetPriceRMB, input.exchangeRate).toFixed(0)} RUB
          <span className="mx-1 opacity-45">|</span>
          汇率：1 CNY = {input.exchangeRate.toFixed(2)} RUB
        </>
      ),
      plainText: `货值口径${input.valueLimitCurrency} 模式${input.fulfillmentMode || "RFBS"} 售价${cnyToRub(input.targetPriceRMB, input.exchangeRate).toFixed(0)}RUB 汇率${input.exchangeRate.toFixed(2)}`,
    });

    if (input.importVat?.enabled && result.importCustoms) {
      const vat = result.importCustoms;
      const label = {
        off: "进口税费已关闭",
        "before-start": vat.regime === "legacy" ? "旧规个人邮包 · 关税试算" : "早于新规购买或付款 · VAT未计",
        gross: `俄罗斯 VAT 22% · 新规试算（${vat.effectiveOn}）`,
        customs: "俄罗斯 VAT 22% · 计税基础含关税",
        "missing-rate": "进口税费待估 · 请填写欧元兑卢布汇率",
        "missing-duty": "进口税费待估 · 请填写手动关税",
      }[vat.basis];
      alerts.push({ id: `import-vat-${label}`, severity: "warning", label, plainText: label });
    }

    if (lastImportSummary) {
      const label = lastImportSummary.type === "shipping"
        ? `最近导入物流：${lastImportSummary.channels || 0} 条，人民币货值 ${lastImportSummary.valueRMBMapped || 0} 条，卢布货值 ${lastImportSummary.valueRUBMapped || 0} 条，时效 ${lastImportSummary.deliveryTimeMapped || 0} 条，体积重 ${lastImportSummary.volumetricMapped || 0} 条`
        : `最近导入佣金：${lastImportSummary.categories || 0} 个类目${lastImportSummary.commissionSheetName ? `，${lastImportSummary.commissionSheetName}` : ""}，RFBS ${lastImportSummary.commissionModeMapped?.RFBS || 0} 条，FBP ${lastImportSummary.commissionModeMapped?.FBP || 0} 条`;
      alerts.push({
        id: `last-import-${lastImportSummary.type}-${label}`,
        severity: "success",
        label: (
          <span className="inline-flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            <span>{label}</span>
          </span>
        ),
        plainText: label,
      });
    }

    const dataStatusText = `${dataStatus.label}，佣金 ${dataStatus.commissionCategories}，物流 ${dataStatus.shippingChannels}，货值覆盖 ${dataStatus.valueCoverage}%`;
    alerts.push({
      id: `data-status-${dataStatus.label}-${dataStatus.commissionCategories}-${dataStatus.shippingChannels}-${dataStatus.valueCoverage}`,
      severity: dataStatus.usingDefaultData ? "warning" : "info",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5" />
          <span>{dataStatusText}</span>
        </span>
      ),
      plainText: dataStatusText,
    });

    if (!commission && dataStatus.officialOrigins.commission && input.primaryCategory) {
      alerts.push({
        id: "official-commission-category-missing",
        severity: "warning",
        label: "官网佣金表未匹配当前类目，请重选类目",
        plainText: "官网佣金表未匹配当前类目，请重选类目。当前利润仍按默认佣金估算。",
      });
    }

    if (dataStatus.storageError) {
      alerts.push({
        id: `storage-error-${dataStatus.storageError}`,
        severity: "danger",
        label: `导入数据存储异常：${dataStatus.storageError}`,
        plainText: `导入数据存储异常：${dataStatus.storageError}`,
      });
    }

    if (shippingChannels.available.length === 0 && shippingData.length > 0) {
      alerts.push({
        id: `fatal-no-shipping-${shippingChannels.unavailable.length}`,
        severity: "danger",
        label: "致命：无法匹配物流",
        plainText: `致命：无法匹配物流，${shippingChannels.unavailable.length} 条渠道不可用`,
        action: (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setShowDiagnostic((open) => !open);
            }}
            className="ml-1 rounded bg-white/25 px-1.5 py-0.5 text-[10px] font-bold hover:bg-white/40"
          >
            {showDiagnostic ? "隐藏" : "检查"}
          </button>
        ),
      });
    }

    const pricingBoundary = pricingRecommendations?.boundary;
    const suggested = pricingRecommendations?.recommended;
    const referencePrices = [input.targetPriceRMB, suggested?.priceRMB ?? 0].filter((price) => price > 0);
    const boundaryRelevant = pricingBoundary && referencePrices.length > 0
      && pricingBoundary.before.priceRMB <= Math.max(...referencePrices) * 1.05
      && pricingBoundary.after.priceRMB >= Math.min(...referencePrices) * 0.95;
    if (pricingBoundary && boundaryRelevant && pricingBoundary.shippingIncrease >= 0.01) {
      const message = "物流跳档提醒：" + "¥" + pricingBoundary.after.priceRMB.toFixed(2)
        + " 起物流贵 ¥" + pricingBoundary.shippingIncrease.toFixed(2);
      alerts.push({
        id: "pricing-boundary-" + pricingBoundary.after.channelId + "-" + pricingBoundary.after.priceRMB,
        severity: "warning",
        label: message,
        plainText: message,
        action: (
          <button type="button" onClick={openPricingRecommendations} className="ml-1 rounded px-1.5 py-0.5 text-[10px] font-bold underline underline-offset-2">
            比较方案
          </button>
        ),
      });
    } else if (suggested && input.targetPriceRMB <= 0) {
      const message = "最低达标价 ¥" + suggested.priceRMB.toFixed(2);
      alerts.push({
        id: "pricing-no-current",
        severity: "info",
        label: message,
        plainText: message,
        action: <button type="button" onClick={openPricingRecommendations} className="ml-1 text-[10px] font-bold underline">查看建议</button>,
      });
    }

    if (result.netProfit < 0) {
      alerts.push({
        id: "negative-profit",
        severity: "danger",
        label: `亏损: ¥${Math.abs(result.netProfit).toFixed(2)}`,
        plainText: `亏损 ${Math.abs(result.netProfit).toFixed(2)} 元`,
      });
    }

    if (dimensionOrWeightExceeded) {
      alerts.push({ id: "dimension-weight-exceeded", severity: "danger", label: "超限", plainText: "尺寸或重量超限" });
    }

    if (priceLimitAlertInfo) {
      const title = priceLimitAlertInfo.isPriceTooHigh && !priceLimitAlertInfo.isPriceTooLow
        ? "价格过高"
        : priceLimitAlertInfo.isPriceTooLow && !priceLimitAlertInfo.isPriceTooHigh
          ? "价格过低"
          : "价格不符";
      const formatLimit = (value: number) => priceLimitAlertInfo.useRmbLimit ? value.toFixed(2) : Math.round(value).toLocaleString();

      alerts.push({
        id: `price-limit-${title}-${priceLimitAlertInfo.unit}`,
        severity: "danger",
        label: title,
        plainText: `${title}：当前 ${priceLimitAlertInfo.unit}${formatLimit(priceLimitAlertInfo.currentValue)}，渠道要求 ${priceLimitAlertInfo.minValue !== undefined ? `${priceLimitAlertInfo.unit}${formatLimit(priceLimitAlertInfo.minValue)}` : "无下限"}${priceLimitAlertInfo.minValue !== undefined && priceLimitAlertInfo.maxValue !== undefined ? " 到 " : ""}${priceLimitAlertInfo.maxValue !== undefined ? `${priceLimitAlertInfo.unit}${formatLimit(priceLimitAlertInfo.maxValue)}` : "无上限"}`,
        detail: (
          <details className="group relative ml-1 inline">
            <summary className="inline cursor-help list-none text-xs opacity-75 hover:opacity-100">ⓘ</summary>
            <div className="hidden group-open:block fixed left-1/2 top-[92px] z-[99999] mt-2 min-w-[220px] -translate-x-1/2 whitespace-nowrap rounded-lg border-2 border-red-200 bg-white p-3 text-xs text-slate-700 shadow-xl">
              <div className="mb-1 font-bold text-red-600">渠道价格限制说明</div>
              <div className="text-[11px] text-slate-600">该物流渠道对商品售价有限制，您的售价超出了允许范围。</div>
              <div className="mt-2 space-y-1 rounded bg-red-50 p-2">
                <div className="flex justify-between gap-4 text-[11px]">
                  <span className="text-slate-500">您的售价:</span>
                  <span className="font-semibold text-red-600">{priceLimitAlertInfo.unit}{formatLimit(priceLimitAlertInfo.currentValue)}</span>
                </div>
                <div className="flex justify-between gap-4 text-[11px]">
                  <span className="text-slate-500">渠道要求:</span>
                  <span className="font-semibold">
                    {priceLimitAlertInfo.minValue !== undefined ? `${priceLimitAlertInfo.unit}${formatLimit(priceLimitAlertInfo.minValue)}` : "无下限"}
                    {priceLimitAlertInfo.minValue !== undefined && priceLimitAlertInfo.maxValue !== undefined ? " ~ " : ""}
                    {priceLimitAlertInfo.maxValue !== undefined ? `${priceLimitAlertInfo.unit}${formatLimit(priceLimitAlertInfo.maxValue)}` : "无上限"}
                  </span>
                </div>
              </div>
            </div>
          </details>
        ),
      });
    }

    if (selectedBillingInfo?.isVolumetric && selectedBillingInfo.billingWeight > selectedBillingInfo.actualWeight) {
      alerts.push({
        id: "volumetric-billing",
        severity: "warning",
        label: (
          <span className="inline-flex items-center gap-1">
            <span>计抛:</span>
            <WeightWithKg weightG={selectedBillingInfo.billingWeight} kgClassName="text-amber-700/75" />
          </span>
        ),
        plainText: `计抛 ${formatWeightWithKg(selectedBillingInfo.billingWeight)}`,
      });
    }

    if (result.adRiskControl?.isOverBudget) {
      alerts.push({ id: "ad-over-budget", severity: "warning", label: "广告超支", plainText: "广告超支" });
    }

    if (input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined && isProfitMarginBelowThreshold(result.profitMargin, input.profitWarningThreshold)) {
      alerts.push({
        id: "profit-threshold",
        severity: "danger",
        label: `利润 ${result.profitMargin.toFixed(1)}% < 阈值 ${input.profitWarningThreshold}%`,
        plainText: `利润 ${result.profitMargin.toFixed(1)}% 低于阈值 ${input.profitWarningThreshold}%`,
      });
    }

    Array.from(new Set(result.suggestions.slice(0, 2))).forEach((suggestion, index) => {
      alerts.push({ id: `suggestion-${index}-${suggestion}`, severity: "info", label: suggestion, plainText: suggestion });
    });

    const weightSaved = (selectedBillingInfo?.volumetricWeight || 0) - input.weight;
    if (selectedBillingInfo?.isVolumetric && weightSaved > 50) {
      alerts.push({
        id: `weight-save-${Math.round(weightSaved)}`,
        severity: "success",
        label: (
          <span className="inline-flex items-center gap-1">
            <span>体积重需减少</span>
            <WeightWithKg weightG={weightSaved} kgClassName="text-emerald-700/75" />
            <span>才能按实重计费</span>
          </span>
        ),
        plainText: `体积重需减少 ${formatWeightWithKg(weightSaved)} 才能按实重计费`,
      });
    }

    if (alerts.length === 0 && !result.warnings.length && result.netProfit >= 0 && !selectedBillingInfo?.isVolumetric) {
      alerts.push({ id: "all-good", severity: "success", label: "参数正常", plainText: "参数正常" });
    }

    return alerts;
  }, [
    commission,
    dataStatus.commissionCategories,
    dataStatus.label,
    dataStatus.shippingChannels,
    dataStatus.storageError,
    dataStatus.usingDefaultData,
    dataStatus.officialOrigins.commission,
    dataStatus.valueCoverage,
    dimensionOrWeightExceeded,
    input.exchangeRate,
    input.fulfillmentMode,
    input.importVat,
    input.profitWarningThreshold,
    input.primaryCategory,
    input.targetPriceRMB,
    input.valueLimitCurrency,
    input.weight,
    lastImportSummary,
    operationalStatus.label,
    priceLimitAlertInfo,
    pricingRecommendations,
    openPricingRecommendations,
    result.adRiskControl?.isOverBudget,
    result.netProfit,
    result.importCustoms,
    result.profitMargin,
    result.suggestions,
    result.warnings.length,
    selectedBillingInfo,
    shippingChannels.available.length,
    shippingChannels.unavailable.length,
    shippingData.length,
    showDiagnostic,
  ]);

  const activeTopAlertIdKey = useMemo(
    () => rawTopAlerts.map((item) => item.id).join("|"),
    [rawTopAlerts]
  );

  useEffect(() => {
    const activeIds = new Set(activeTopAlertIdKey ? activeTopAlertIdKey.split("|") : []);
    setDismissedAlertIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (activeIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [activeTopAlertIdKey]);

  const topAlerts = useMemo(
    () => rawTopAlerts.filter((item) => !dismissedAlertIds.has(item.id)),
    [dismissedAlertIds, rawTopAlerts]
  );

  const handleDismissTopAlert = useCallback((id: string) => {
    setDismissedAlertIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // 🔹 推荐物流排序：按费用/时效/评分排序
  const sortedAvailableChannels = useMemo(() => {
    const channels = [...shippingChannels.available];
    switch (sortMode) {
      case 'cost':
        // 按运费从低到高排序
        channels.sort((a, b) => {
          const costA = channelCosts.get(a.id) ?? Infinity;
          const costB = channelCosts.get(b.id) ?? Infinity;
          return costA - costB;
        });
        break;
      case 'time':
        // 按时效从快到慢排序（deliveryTime 越小越快）
        channels.sort((a, b) => a.deliveryTime - b.deliveryTime);
        break;
      case 'rating':
        // 按评分从高到低排序
        channels.sort((a, b) => (b.ozonRating || 0) - (a.ozonRating || 0));
        break;
    }
    return channels;
  }, [shippingChannels.available, sortMode, channelCosts]);

  // 🔹 不可用渠道排序：统一按名称排序
  const sortedUnavailableChannels = useMemo(() => {
    return [...shippingChannels.unavailable].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }, [shippingChannels.unavailable]);

  const unavailableReasonSummary = useMemo(() => {
    const counts = new Map<string, number>();
    shippingChannels.unavailable.forEach((channel) => {
      const reason = (channel.reason || "未说明").split(/[，,。；;]/)[0]?.trim() || "未说明";
      counts.set(reason, (counts.get(reason) || 0) + 1);
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => ({ reason, count }));
  }, [shippingChannels.unavailable]);

  const successfulBatchResults = useMemo(() => {
    const riskRank = { "高": 3, "中": 2, "低": 1 };
    const rows = batchResults.filter((item) => item.status === "success");
    return [...rows].sort((a, b) => {
      if (batchSortMode === "roi") return (b.roi ?? -Infinity) - (a.roi ?? -Infinity);
      if (batchSortMode === "risk") return riskRank[b.riskLevel] - riskRank[a.riskLevel];
      if (batchSortMode === "available") return b.availableChannelCount - a.availableChannelCount;
      if (batchSortMode === "volumetric") return Number(b.hasVolumetric) - Number(a.hasVolumetric);
      return (b.netProfit ?? -Infinity) - (a.netProfit ?? -Infinity);
    });
  }, [batchResults, batchSortMode]);

  const failedBatchResults = useMemo(
    () => batchResults.filter((item) => item.status === "failed"),
    [batchResults]
  );

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* 🔹 顶部控制台 - 极致扁平化 */}
      <header className="sticky top-0 z-[100] w-full bg-card border-b border-border shadow-panel h-11">
        {/* 外部容器 */}
        <div className="relative mx-auto flex h-full w-full max-w-[1480px] items-center justify-between px-3">
          {/* 左侧：品牌标题 */}
          <div className="min-w-0 flex-shrink-0">
            <div className="flex items-center gap-2" title="Ozon 跨境利润精算工作台">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-primary/20 bg-accent text-primary">
                <WalletCards className="h-4 w-4" />
              </span>
              <span className="min-w-0 truncate text-xs font-bold tracking-normal text-foreground">
                <span className="hidden sm:inline">Ozon 跨境利润精算工作台</span>
                <span className="sm:hidden">Ozon 精算</span>
              </span>
            </div>
          </div>
          
          {/* 右侧：功能聚合 - 扁平紧凑 */}
          <div className="ml-auto flex min-w-0 items-center gap-2 overflow-hidden pr-1 sm:overflow-visible">
            {/* 数据管理下拉菜单 */}
            <div className="relative" ref={dataManagementRef}>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setDataManagementOpen((open) => !open)}
                      className="flex h-7 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      aria-expanded={dataManagementOpen}
                    >
                      <Settings className="h-3 w-3" />
                      <span>数据</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent><p className="text-xs">数据管理</p></TooltipContent>
                </Tooltip>
              </TooltipProvider>
              {/* 下拉内容 */}
              {dataManagementOpen && (
              <div className="fixed inset-x-2 top-11 z-50 mt-1 max-h-[calc(100dvh-3.5rem)] overflow-y-auto rounded-md border bg-card shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-72">
                <div className="space-y-2 border-b px-3 py-2">
                  <Button type="button" size="compact" disabled={syncingOfficialRates || mappingDialogOpen} onClick={syncOfficialRates} className="w-full gap-1.5">
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingOfficialRates ? "animate-spin" : ""}`} aria-hidden="true" />
                    {syncingOfficialRates ? "正在获取官网费率…" : "获取最新费率"}
                  </Button>
                  <div aria-live="polite" className="space-y-1 text-[11px]">
                    {OFFICIAL_RATE_KINDS.map((kind) => {
                      const status = officialRateStatus[kind];
                      const origin = dataStatus.officialOrigins[kind];
                      return (
                        <div key={kind} className="flex flex-wrap items-baseline justify-between gap-x-2 text-muted-foreground">
                          <span>{OFFICIAL_RATE_LABELS[kind]}</span>
                          <span className={status?.ok === false ? "font-medium text-amber-800" : status?.ok ? "font-medium text-emerald-700" : ""}>
                            {status ? (status.ok ? status.message : "未更新，沿用原有费率") : syncingOfficialRates ? "等待处理" : origin ? "已从官网同步" : "当前数据"}
                          </span>
                          {status?.ok === false && <span className="basis-full break-words">{status.message}</span>}
                          {origin && <a href={origin.articleUrl} target="_blank" rel="noreferrer" className="basis-full text-primary underline underline-offset-2">
                            官网来源 · 同步于 {new Date(origin.checkedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}
                          </a>}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="px-3 py-2 border-b text-xs font-medium text-slate-600">手动上传</div>
                <label className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 cursor-pointer">
                  <Upload className="h-3 w-3 text-blue-600" />
                  <span>导入佣金表</span>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" disabled={syncingOfficialRates} onChange={handleCommissionFileUpload} />
                </label>
                <label className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 cursor-pointer">
                  <Truck className="h-3 w-3 text-green-600" />
                  <span>导入物流表（第三方 / OGL）</span>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" disabled={syncingOfficialRates} onChange={handleShippingFileUpload} />
                </label>
                <label className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 cursor-pointer">
                  <FileText className="h-3 w-3 text-purple-600" />
                  <span>{isBatchCalculating ? "批量计算中..." : "导入批量计算表"}</span>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleBatchFileUpload} disabled={isBatchCalculating} />
                </label>
                <button onClick={handleExportSingleReport} className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50">
                  <FileText className="h-3 w-3 text-slate-600" />
                  导出单品报告
                </button>
                <div className="px-3 py-2 border-t text-xs font-medium text-slate-600">数据状态</div>
                <div className="px-3 py-2 text-[11px] text-slate-600 space-y-1 bg-slate-50">
                  <div className="flex justify-between gap-3"><span>口径</span><b>{dataStatus.label}</b></div>
                  <div className="flex justify-between gap-3"><span>佣金类目</span><b>{dataStatus.commissionCategories}</b></div>
                  <div className="flex justify-between gap-3"><span>物流渠道</span><b>{dataStatus.shippingChannels}</b></div>
                  <div className="flex justify-between gap-3"><span>货值覆盖</span><b>{dataStatus.valueCoverage}%</b></div>
                  <div className="flex justify-between gap-3"><span>字段缺失</span><b>{dataStatus.missingLogisticsFields}</b></div>
                  <div className="flex justify-between gap-3"><span>佣金导入</span><b>{dataStatus.commissionImportedAt ? new Date(dataStatus.commissionImportedAt).toLocaleString("zh-CN", { hour12: false }) : "无"}</b></div>
                  <div className="flex justify-between gap-3"><span>物流导入</span><b>{dataStatus.shippingImportedAt ? new Date(dataStatus.shippingImportedAt).toLocaleString("zh-CN", { hour12: false }) : "无"}</b></div>
                  <div className="flex justify-between gap-3"><span>存储状态</span><b className={dataStatus.storageError ? "text-red-600" : dataStatus.usingDefaultData ? "text-amber-600" : "text-emerald-600"}>{dataStatus.storageError ? "异常" : dataStatus.usingDefaultData ? "样例数据" : "已保存"}</b></div>
                  {dataStatus.storageError && <div className="rounded border border-red-100 bg-red-50 px-2 py-1 text-red-700">{dataStatus.storageError}</div>}
                </div>
                <div className="px-3 py-2 border-t border-b text-xs font-medium text-slate-600">模板</div>
                <button onClick={downloadCommissionTemplate} className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50">佣金表模板</button>
                <button onClick={downloadShippingTemplate} className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50">第三方物流表模板</button>
                <a href="/data/OGL_2026-08-24.xlsx" download className="block w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50">OGL官方费率表（2026-08-24）</a>
                <button onClick={downloadBatchTemplate} className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50">批量计算模板</button>
                <div className="px-3 py-2 border-t text-xs font-medium text-slate-600">配置</div>
                <button onClick={() => exportConfig(input)} className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50">导出配置</button>
                <label className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 cursor-pointer">
                  <FileText className="h-3 w-3" />
                  <span>导入配置</span>
                  <input type="file" accept=".json" className="hidden" onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                      try {
                        const config = JSON.parse(evt.target?.result as string);
                        if (config.input) {
                          localStorage.setItem("ozon-calculator-input", config.input);
                          window.location.reload();
                        }
                      } catch (err) { alert(`导入失败: ${err}`); }
                    };
                    reader.readAsText(file);
                  }} />
                </label>
              </div>
              )}
            </div>
            
            {/* 经营模式 - 平台佣金口径 */}
            <div className="hidden h-8 flex-shrink-0 items-center gap-1 rounded-md border border-border bg-secondary p-1 sm:flex">
              {(["RFBS", "FBP"] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  variant="segmented"
                  size="xs"
                  data-active={(input.fulfillmentMode || "RFBS") === mode}
                  aria-pressed={(input.fulfillmentMode || "RFBS") === mode}
                  onClick={() => setInput((prev) => ({ ...prev, fulfillmentMode: mode }))}
                  className="h-6 px-2 text-[11px] font-bold"
                  title={`${mode} 佣金模式`}
                >
                  {mode}
                </Button>
              ))}
            </div>
            
            <ExchangeRateControl
              open={exchangeRatesOpen}
              onOpenChange={setExchangeRatesOpen}
              mode={exchangeRateMode}
              onModeChange={changeExchangeRateMode}
              rates={activeRates}
              onManualChange={changeManualRates}
              quote={exchangeQuote.quote}
              loading={exchangeQuote.loading}
              failed={exchangeQuote.failed}
              onRefresh={() => void exchangeQuote.refresh(true)}
            />

            {/* 提现/支付手续费 - 扁平紧凑 */}
            <div className="hidden h-8 flex-shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 md:flex">
              <span className="text-[11px] text-slate-500 whitespace-nowrap">提现</span>
              <Input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={input.withdrawalFee}
                onChange={(e) => setInput(prev => ({ ...prev, withdrawalFee: parseFloat(e.target.value) || 0 }))}
                className="h-6 w-[50px] bg-white px-2 text-xs"
              />
              <span className="text-[10px] text-slate-400">%</span>
              <span className="ml-1 text-[11px] text-slate-500 whitespace-nowrap">支付</span>
              <Input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={input.paymentFee}
                onChange={(e) => setInput(prev => ({ ...prev, paymentFee: parseFloat(e.target.value) || 0 }))}
                className="h-6 w-[44px] bg-white px-2 text-xs"
              />
              <span className="text-[10px] text-slate-400">%</span>
            </div>
            
            <ThemeToggle />
            {/* 重置按钮 */}
            <div className="hidden border-l border-slate-300 pl-2 sm:block">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="dangerSoft" size="iconXs" onClick={handleReset} className="p-0">
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent><p className="text-xs">重置全部</p></TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          </div>
        </div>
      </header>
      
      {/* 🔹 上传成功/失败提示 - 浮动Toast */}
      {uploadToast && (
        <div className={`fixed top-14 right-4 z-[100] px-4 py-3 rounded-lg shadow-xl border-2 text-sm font-medium transition-all animate-slide-in ${
          uploadToast.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-300' 
            : 'bg-red-50 text-red-800 border-red-300'
        }`}>
          {uploadToast.message}
          <button onClick={() => setUploadToast(null)} className="ml-2 opacity-50 hover:opacity-100">✕</button>
        </div>
      )}
      
      {/* 🔹 全局诊断通栏 - 无阻断时可折叠 */}
      <div 
        id="global-diagnostic-bar"
        className={`mx-auto flex w-full max-w-[1480px] items-center overflow-hidden border-b border-slate-200 bg-slate-50 px-3 transition-all duration-200 ${
          diagnosticBarCollapsed && topAlerts.length === 0
            ? "h-1 cursor-pointer hover:bg-slate-200"
            : "h-9 py-1"
        }`}
        style={{ minHeight: diagnosticBarCollapsed && topAlerts.length === 0 ? '4px' : '36px' }}
        onClick={() => {
          if (diagnosticBarCollapsed && topAlerts.length === 0) {
            setDiagnosticBarCollapsed(false);
          }
        }}
      >
        {diagnosticBarCollapsed && topAlerts.length === 0 ? (
          <div className="flex w-full items-center justify-center">
            <span className="text-[9px] text-slate-300">•</span>
          </div>
        ) : (
          <>
            <TopAlertBar items={topAlerts} onDismiss={handleDismissTopAlert} />
            {topAlerts.length === 0 && (
              <button
                type="button"
                onClick={() => setDiagnosticBarCollapsed(true)}
                className="ml-auto text-[10px] text-slate-400 hover:text-slate-600 shrink-0"
                title="折叠诊断栏"
              >
                ✕
              </button>
            )}
          </>
        )}

        {showDiagnostic && (
          <>
            <div className="fixed inset-0 z-[70] bg-black/20" onClick={() => setShowDiagnostic(false)} />
            <div className="fixed left-1/2 top-[96px] z-[75] w-[520px] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <div className="font-bold text-slate-800">经营状态诊断</div>
                <button onClick={() => setShowDiagnostic(false)} className="rounded px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">关闭</button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded border bg-slate-50 p-2">
                  <div className="text-slate-500">可用物流</div>
                  <div className="mt-1 text-lg font-bold text-slate-800">{shippingChannels.available.length}</div>
                </div>
                <div className="rounded border bg-slate-50 p-2">
                  <div className="text-slate-500">不可用物流</div>
                  <div className="mt-1 text-lg font-bold text-slate-800">{shippingChannels.unavailable.length}</div>
                </div>
                <div className="rounded border bg-slate-50 p-2">
                  <div className="text-slate-500">当前净利</div>
                  <div className={`mt-1 text-lg font-bold ${getFinanceTextClass(result.netProfit)}`}>¥{result.netProfit.toFixed(2)}</div>
                </div>
                <div className="rounded border bg-slate-50 p-2">
                  <div className="text-slate-500">数据口径</div>
                  <div className="mt-1 text-sm font-bold text-slate-800">{dataStatus.label}</div>
                </div>
              </div>
              {shippingChannels.unavailable.length > 0 && (
                <div className="mt-3">
                  <div className="mb-2 font-semibold text-slate-700">拦截拆解</div>
                  <div className="grid grid-cols-7 gap-1">
                    {interceptionBreakdown.map((item) => (
                      <div key={item.dimension} className="rounded border bg-white p-1.5 text-center">
                        <div className="text-[10px] text-slate-500">{item.dimension}</div>
                        <div className={`mt-1 font-bold ${item.count > 0 ? "text-red-700" : "text-slate-400"}`}>{item.count}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-3 rounded bg-blue-50 p-2 text-blue-800">
                {result.netProfit < 0
                  ? "首要动作：先提高售价或降低采购/物流成本，恢复单件正利润。"
                  : selectedBillingInfo?.isVolumetric
                    ? "首要动作：当前触发计抛，优先优化包装尺寸。"
                    : "当前没有严重阻断，可继续做批量 SKU 对比或导出单品报告。"}
              </div>
            </div>
          </>
        )}

      </div>
      
      {/* 🔹 主内容区 - 四区紧凑经营工作台 */}
      <main className="mx-auto flex-1 w-full max-w-[1480px] overflow-y-auto px-3 py-2 xl:overflow-hidden">
        <section className="-mx-3 mb-2 flex min-h-14 flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-panel">
          {([
            { label: "净利", value: `¥${result.netProfit.toFixed(1)}`, className: getFinanceTextClass(result.netProfit), important: true },
            { label: "ROI", value: `${result.roi.toFixed(1)}%`, className: getFinanceTextClass(result.roi), important: true },
            { label: "利润率", value: `${result.profitMargin.toFixed(1)}%`, className: getFinanceTextClass(result.profitMargin), important: true },
          ] as const).map((item) => (
            <div
              key={item.label}
              className="flex h-11 items-center justify-center gap-2 rounded-md border border-border bg-secondary px-3 min-w-0 sm:min-w-[120px]"
            >
              <span className="text-[11px] font-semibold text-slate-500">{item.label}</span>
              <span className={`text-xl font-black leading-none tabular-nums ${item.className}`}>{item.value}</span>
            </div>
          ))}
          <div className="mx-1 h-8 w-px bg-slate-200 shrink-0 hidden sm:block" />
          {([
            { label: "总成本", value: `¥${result.costs.total.toFixed(1)}`, className: "text-slate-800" },
            { label: "佣金", value: `¥${result.costs.commission.toFixed(1)} (${result.commissionRate}%)`, className: "text-slate-800" },
            { label: "售价", value: `¥${input.targetPriceRMB.toFixed(0)}`, className: "text-primary" },
            { label: "可发渠道", value: `${shippingChannels.available.length}/${shippingChannels.available.length + shippingChannels.unavailable.length}`, className: shippingChannels.available.length > 0 ? "text-emerald-700" : "text-red-700" },
          ] as const).map((item) => (
            <div
              key={item.label}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg px-2.5"
            >
              <span className="text-[10px] font-medium text-muted-foreground">{item.label}</span>
              <span className={`text-sm font-bold leading-none tabular-nums ${item.className}`}>{item.value}</span>
            </div>
          ))}
        </section>

        <div className="-mx-3 grid h-auto grid-cols-1 gap-2 overflow-visible lg:grid-cols-[350px_minmax(500px,1fr)] xl:h-[calc(100vh-9.25rem)] xl:grid-cols-[350px_minmax(480px,1fr)_390px] xl:overflow-hidden">
          {/* 左侧输入区 */}
          {/* 🔹 重构：Flex 纵向锁定 - 父容器撑满高度，内部独立滚动 */}
          <div className="col-span-1 flex min-h-0 flex-col xl:h-full">
            {/* 🔹 上部：参数输入区 - 独立滚动区域 */}
            <div className="min-h-0 flex-1 overflow-y-auto pb-2 pr-1 scrollbar-thin">
              <InputPanel
                input={input}
                onInputChange={handleInputChange}
                rivalPrice={input.rivalPrice}
                rivalCurrency={input.rivalCurrency}
                currentProfitMargin={result.profitMargin}
                pricingTargetMargin={targetMargin}
                onPricingTargetChange={updateTargetMargin}
                onApplyTwentyPercent={applyTwentyPercentTarget}
                onOpenPricingRecommendations={openPricingRecommendations}
                adRiskControl={result.adRiskControl}
                shippingData={shippingData}
                selectedBillingInfo={selectedBillingInfo}
                lockedMargin={lockedMargin}
                onToggleMarginLock={handleToggleMarginLock}
                onCopyOzonPrice={handleCopyOzonPrice}
                onOpenExchangeRates={() => setExchangeRatesOpen(true)}
              />
            </div>
          </div>

          {/* 中间财务看板 */}
          <div className="col-span-1 min-h-0 overflow-y-visible pr-1 scrollbar-thin xl:overflow-y-auto xl:max-h-[calc(100vh-9.25rem)]">
            <Dashboard
              result={result}
              input={input}
              rivalPrice={input.rivalPrice}
              rivalCurrency={input.rivalCurrency}
              profitWarningThreshold={input.profitWarningThreshold}
              shippingChannels={shippingChannels}
              allShippingChannels={shippingData}
              selectedChannel={selectedChannel}
              onSelectChannel={handleSelectChannel}
              profitCurve={profitCurve}
              multiItemProfit={multiItemProfit}
              sixTierPricing={displaySixTierPricing}
              pricingRecommendations={pricingRecommendations}
              pricingRecommendationIssue={recommendationIssue}
              commission={commission}
              onCopyOzonPrice={handleCopyOzonPrice}
              onApplyPrice={applyPricingOption}
            />
          </div>

          {/* 右侧物流列表 */}
          <div className="col-span-1 flex min-h-0 flex-col gap-2 overflow-visible xl:h-full xl:overflow-hidden">
            {/* 物流筛选区 */}
            <div className="rounded-lg border border-border bg-card p-2 shadow-panel">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Truck className="h-4 w-4 text-primary" />
                  物流渠道
                </h3>
                <span className="text-[10px] text-muted-foreground">
                  可用 {shippingChannels.available.length} / 总计 {shippingChannels.available.length + shippingChannels.unavailable.length}
                </span>
              </div>
              <div role="group" aria-label="物流类型" className="mb-2 grid grid-cols-2 gap-2">
                {([{ value: "thirdParty", label: "第三方物流" }, { value: "OGL", label: "官方 OGL 物流" }] as const).map(mode => (
                  <Button key={mode.value} type="button" variant="segmented" className="min-h-11 px-2 text-xs"
                    data-active={(input.logisticsMode || "thirdParty") === mode.value}
                    aria-pressed={(input.logisticsMode || "thirdParty") === mode.value}
                    onClick={() => { setSelectedChannelId(null); handleInputChange({ ...input, logisticsMode: mode.value, designatedProviders: [] }); }}>
                    {mode.label}
                  </Button>
                ))}
              </div>
              {input.logisticsMode === "OGL" && (
                <div className="mb-2 rounded-md border border-primary/15 bg-accent p-2 text-xs leading-5 text-foreground">
                  <p>费用 = 运输费（固定费 + 每克运费）+ 电子服务费（货值2%，每票15–200卢布）。Big / Premium Big计抛，其余按实重。</p>
                  <p>{dataStatus.officialOrigins.ogl
                    ? "当前使用从官网同步的费率。"
                    : shippingData.some((channel) => getLogisticsMode(channel) === "OGL" && channel.rateImportFileName) || importedDataMeta.shipping?.summary?.shippingModes?.includes("OGL")
                      ? "当前使用导入的费率。"
                      : `内置费率生效日：${OGL_RATE_DATE}。`}服务可用性以卖家账户为准。</p>
                  <a href={OGL_SOURCE_URL} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">官方费用规则</a>
                </div>
              )}
              {/* 物流多选筛选 */}
              <div className="flex w-full flex-wrap gap-0.5 sm:gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="segmented"
                  data-active={(input.designatedProviders || []).length === 0}
                  onClick={() => handleInputChange({ ...input, designatedProviders: [] })}
                >
                  全部
                </Button>
                {/* 🔹 收藏夹筛选 */}
                {favoriteChannels.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="segmented"
                    data-active={(input.designatedProviders || []).includes("__favorites__")}
                    onClick={() => {
                      const current = input.designatedProviders || [];
                      const newProviders = current.includes("__favorites__")
                        ? current.filter(p => p !== "__favorites__")
                        : [...current.filter(p => p !== "__favorites__"), "__favorites__"];
                      handleInputChange({ ...input, designatedProviders: newProviders });
                    }}
                  >
                    <Star className="h-3 w-3" />
                    收藏
                  </Button>
                )}
                {[...new Set(shippingData.filter(ch => getLogisticsMode(ch) === (input.logisticsMode || "thirdParty")).map(ch => ch.thirdParty).filter(Boolean))].sort().map(provider => (
                  <Button
                    key={provider}
                    type="button"
                    size="xs"
                    variant="segmented"
                    data-active={(input.designatedProviders || []).includes(provider)}
                    onClick={() => {
                      const current = input.designatedProviders || [];
                      const newProviders = current.includes(provider)
                        ? current.filter(p => p !== provider)
                        : [...current, provider];
                      handleInputChange({ ...input, designatedProviders: newProviders });
                    }}
                  >
                    {provider}
                  </Button>
                ))}
              </div>
              {/* 🔹 推荐排序切换 */}
              <div className="flex items-center gap-1 mt-2">
                <span className="text-[10px] text-slate-400 mr-1">推荐:</span>
                {[
                  { key: 'cost' as const, label: '费用', icon: WalletCards },
                  { key: 'time' as const, label: '时效', icon: Clock },
                  { key: 'rating' as const, label: '评分', icon: Star },
                ].map(({ key, label, icon: Icon }) => (
                  <Button
                    key={key}
                    type="button"
                    size="xs"
                    variant="segmented"
                    data-active={sortMode === key}
                    onClick={() => setSortMode(key)}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-1 mt-2">
                <span className="text-[10px] text-slate-400 mr-1">货值:</span>
                {[
                  { key: "RMB" as const, label: "人民币货值" },
                  { key: "RUB" as const, label: "卢布货值" },
                ].map(({ key, label }) => (
                  <Button
                    key={key}
                    type="button"
                    size="xs"
                    variant="segmented"
                    data-active={input.valueLimitCurrency === key}
                    onClick={() => handleInputChange({ ...input, valueLimitCurrency: key })}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            
              {/* 🔹 唯一物流列表（唯一物流模块） */}
            {selectedChannel && (
              <div className="sticky top-0 z-10 overflow-hidden rounded-lg border-2 border-primary/35 bg-accent px-3 py-2 text-xs text-foreground shadow-panel">
                <div className="absolute inset-y-0 left-0 w-1 bg-primary" aria-hidden="true" />
                <div className="flex items-center justify-between gap-2 pl-1">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-black">
                      <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-primary">当前计算物流</span>
                      <span className="truncate">{selectedChannel.thirdParty || "Ozon"} / {selectedChannel.name}</span>
                    </div>
                    <div className="mt-1 truncate text-muted-foreground">
                      物流总费 ¥{((channelCosts.get(selectedChannel.id) ?? 0) + (result.costs.oglServiceFee || 0)).toFixed(2)}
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
              {/* 🔹 智能推荐提示 */}
              {(!input.designatedProviders || input.designatedProviders.length === 0) && shippingChannels.available.length > 0 && (
                <div className="rounded-lg border border-border bg-card p-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">
                      根据您的商品属性，已为您
                      {sortMode === 'cost' ? '按费用推荐' : sortMode === 'time' ? '按时效推荐' : '按评分推荐'}
                      ，前 <strong>{Math.min(shippingChannels.available.length, 10)}</strong> 条渠道
                    </span>
                  </div>
                </div>
              )}
              
              {/* 可用渠道 - 高密度信息卡片 */}
              {sortedAvailableChannels.slice(0, showAllAvailable ? undefined : 10).map((channel) => {
                const cost = channelCosts.get(channel.id) ?? 0;
                const billing = channelBillingInfo.get(channel.id);
                const isSelected = selectedChannel?.id === channel.id;
                
                return (
                  <LogisticsCard
                    key={channel.id}
                    channel={channel}
                    cost={cost}
                    billing={billing}
                    isSelected={isSelected}
                    onClick={() => handleSelectChannel(channel)}
                    input={input}
                  />
                );
              })}
              
              {/* 🔹 可用渠道查看更多/收起 */}
              {shippingChannels.available.length > 10 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={() => setShowAllAvailable(!showAllAvailable)}
                  className="w-full text-blue-600"
                >
                  {showAllAvailable ? (
                    <>收起渠道</>
                  ) : (
                    <>查看全部 {shippingChannels.available.length} 条可用渠道</>
                  )}
                </Button>
              )}
              
              {/* 不可用渠道（灰色卡片 + 红色拦截原因，下沉底部） */}
              {shippingChannels.unavailable.length > 0 && (
                <div className="mt-3 border-t border-dashed border-slate-300 pt-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex items-center gap-2 font-semibold">
                    <AlertCircle className="h-4 w-4" />
                    不可用渠道 ({shippingChannels.unavailable.length})
                    </div>
                    {!showAllUnavailable && unavailableReasonSummary.length > 0 && (
                      <div className="flex min-w-0 flex-wrap justify-end gap-1">
                        {unavailableReasonSummary.map((item) => (
                          <span key={item.reason} className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">
                            {item.reason} {item.count}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="space-y-2">
                    {showAllUnavailable && sortedUnavailableChannels.map((channel) => (
                      <div key={channel.id} className="rounded-lg border border-slate-200 bg-slate-100/60 p-2 opacity-70 transition-opacity hover:opacity-90">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-slate-600 truncate">
                              {channel.thirdParty} - {channel.name}
                            </div>
                          </div>
                        </div>
                        {/* 红色拦截原因 */}
                        <div className="flex items-start gap-2 bg-red-50 border border-red-100 p-2 rounded">
                          <AlertCircle className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
                          <span className="text-[10px] text-red-600 font-medium leading-relaxed">{channel.reason}</span>
                        </div>
                      </div>
                    ))}
                    {/* 🔹 不可用渠道查看更多/收起 */}
                    {shippingChannels.unavailable.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="compact"
                        onClick={() => setShowAllUnavailable(!showAllUnavailable)}
                        className="w-full text-slate-500"
                      >
                        {showAllUnavailable ? (
                          <>收起不可用渠道</>
                        ) : (
                          <>查看全部 {shippingChannels.unavailable.length} 条不可用渠道</>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {(batchResults.length > 0 || batchError) && (
        <div className="fixed bottom-4 left-4 z-[90] w-[720px] max-w-[calc(100vw-2rem)] max-h-[54vh] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-800">批量计算结果</div>
              <div className="text-[11px] text-slate-500">
                成功 {successfulBatchResults.length} 行 / 失败 {failedBatchResults.length + (batchError ? 1 : 0)} 项
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex h-7 items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                {[
                  { key: "profit" as BatchSortMode, label: "净利" },
                  { key: "roi" as BatchSortMode, label: "ROI" },
                  { key: "risk" as BatchSortMode, label: "风险" },
                  { key: "available" as BatchSortMode, label: "渠道" },
                  { key: "volumetric" as BatchSortMode, label: "计抛" },
                ].map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBatchSortMode(key)}
                    className={`h-6 rounded px-2 text-[11px] font-bold transition-colors ${
                      batchSortMode === key
                        ? "bg-white text-indigo-700 shadow-sm border border-slate-200"
                        : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleExportBatchResults}
                className="rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              >
                导出
              </button>
              <button
                type="button"
                onClick={handleClearBatchResults}
                className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50"
              >
                清空
              </button>
            </div>
          </div>
          <div className="max-h-[42vh] overflow-y-auto p-3 space-y-3">
            {batchError && (
              <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800 whitespace-pre-line">
                {batchError}
              </div>
            )}
            {successfulBatchResults.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold text-emerald-700">成功结果</div>
                <div className="overflow-x-auto rounded border border-slate-200">
                  <table className="min-w-[850px] w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="p-2 text-left">行/SKU</th>
                        <th className="p-2 text-left">类目</th>
                        <th className="p-2 text-right">售价</th>
                        <th className="p-2 text-right">佣金</th>
                        <th className="p-2 text-right">净利</th>
                        <th className="p-2 text-right">ROI</th>
                        <th className="p-2 text-right">利润率</th>
                        <th className="p-2 text-center">风险</th>
                        <th className="p-2 text-center">可发</th>
                        <th className="p-2 text-left">推荐物流</th>
                      </tr>
                    </thead>
                    <tbody>
                      {successfulBatchResults.slice(0, 20).map((item) => (
                        <tr key={`success-${item.rowIndex}`} className={`border-t transition-colors hover:bg-slate-50 ${
                          (item.netProfit ?? 0) < 0
                            ? "bg-red-50/40"
                            : (item.roi ?? 0) < 10
                              ? "bg-amber-50/30"
                              : ""
                        }`}>
                          <td className="p-2 font-medium text-slate-700">#{item.rowIndex} {item.sku || ""}</td>
                          <td className="p-2 text-slate-600">{item.input.secondaryCategory}</td>
                          <td className="p-2 text-right font-semibold text-indigo-700">¥{((item.displayTargetPriceRMB ?? item.input.targetPriceRMB) || 0).toFixed(0)}</td>
                          <td className="p-2 text-right font-semibold text-slate-700">
                            {item.result ? `¥${item.result.costs.commission.toFixed(2)} (${item.result.commissionRate}%)` : "-"}
                          </td>
                          <td className={`p-2 text-right font-bold ${getFinanceTextClass(item.netProfit)}`}>¥{(item.netProfit ?? 0).toFixed(2)}</td>
                          <td className={`p-2 text-right font-semibold ${getFinanceTextClass(item.roi)}`}>{(item.roi ?? 0).toFixed(1)}%</td>
                          <td className={`p-2 text-right font-semibold ${getFinanceTextClass(item.profitMargin)}`}>{(item.profitMargin ?? 0).toFixed(1)}%</td>
                          <td className="p-2 text-center">
                            <span className={`rounded-full px-2 py-0.5 font-bold ${
                              item.riskLevel === "高" ? "bg-red-50 text-red-700" : item.riskLevel === "中" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                            }`}>{item.riskLevel}</span>
                          </td>
                          <td className="p-2 text-center">{item.availableChannelCount}{item.hasVolumetric ? " / 计抛" : ""}</td>
                          <td className="p-2 text-slate-600 truncate max-w-[180px]">{item.selectedChannel?.thirdParty} / {item.selectedChannel?.name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {failedBatchResults.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold text-red-700">失败行</div>
                <div className="space-y-2">
                  {failedBatchResults.slice(0, 8).map((item) => (
                    <div key={`failed-${item.rowIndex}`} className="rounded border border-red-100 bg-red-50/70 px-3 py-2 text-[11px] text-red-700">
                      第 {item.rowIndex} 行{item.sku ? ` / ${item.sku}` : ""}：{item.errorReason}
                      {item.suggestedPriceRMB && (
                        <span className="ml-2 font-bold">建议售价 ≥ ¥{Math.ceil(item.suggestedPriceRMB)}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      
      {/* 🔹 CSV 列映射弹窗 */}
      {parsedCsvData && (
        <PreviewMappingDialog
          open={mappingDialogOpen}
          onOpenChange={(open) => {
            setMappingDialogOpen(open);
            if (!open) {
              setPendingMappingFile(null);
              setParsedCsvData(null);
            }
          }}
          parsedData={parsedCsvData}
          dataType={mappingDataType}
          onConfirm={handleMappingConfirm}
          onCancel={handleMappingCancel}
        />
      )}
      
      {/* 🔹 多件装确认对话框 */}
      <MultiItemConfirmDialog
        open={multiItemDialogOpen && pendingMultiItemForm !== null}
        initialInput={pendingMultiItemForm}
        onConfirm={handleMultiItemConfirm}
        onCancel={handleMultiItemCancel}
        onFormChange={setPendingMultiItemForm}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 🔹 多件装确认对话框组件
// ─────────────────────────────────────────────────────────────
function MultiItemConfirmDialog({
  open,
  initialInput,
  onConfirm,
  onCancel,
  onFormChange,
}: {
  open: boolean;
  initialInput: CalculationInput | null;
  onConfirm: () => void;
  onCancel: () => void;
  onFormChange: (input: CalculationInput) => void;
}) {
  if (!open || !initialInput) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/30" onClick={onCancel}>
      <div
        className="mx-2 w-[480px] max-w-[calc(100vw-1rem)] rounded-xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题 */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 text-xs font-bold">×</span>
            <span className="text-sm font-bold text-slate-800">多件装参数确认</span>
          </div>
          <button onClick={onCancel} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            ✕
          </button>
        </div>

        <div className="space-y-4 px-4 py-3">
          <p className="text-xs leading-relaxed text-amber-700 bg-amber-50 rounded-md p-2.5">
            多件装模式下运费按总重计费再均摊，每件运费更低。请确认以下参数是否适用于多件装：
          </p>

          {/* 多件装数量 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">多件装数量</label>
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={initialInput.multiItemCount}
              onChange={(e) => onFormChange({ ...initialInput, multiItemCount: Math.max(1, parseInt(e.target.value) || 1) })}
              className="h-8 w-full rounded-md border border-slate-200 px-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
            <p className="text-[10px] text-slate-500">客户单次购买多件时，运费可按总重计费再均摊，每件运费更低。</p>
          </div>

          <div className="h-px bg-slate-100" />

          {/* 采购成本 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">采购成本 (¥)</label>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">¥</span>
              <input
                type="number"
                min={0}
                step={0.01}
                value={initialInput.purchaseCost}
                onChange={(e) => onFormChange({ ...initialInput, purchaseCost: parseFloat(e.target.value) || 0 })}
                className="h-8 w-full rounded-md border border-slate-200 pl-6 pr-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <p className="text-[10px] text-amber-600">批量采购可能有议价空间，建议重新评估。</p>
          </div>

          {/* 包装尺寸 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">包装尺寸 (cm)</label>
            <div className="grid grid-cols-3 gap-2">
              {([
                { key: "length" as const, label: "长" },
                { key: "width" as const, label: "宽" },
                { key: "height" as const, label: "高" },
              ] as const).map(({ key, label }) => (
                <div key={key} className="relative">
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={initialInput[key]}
                    onChange={(e) => onFormChange({ ...initialInput, [key]: parseFloat(e.target.value) || 0 })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2.5 pr-6 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    placeholder="0"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">{label}</span>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-amber-600">多件装可能会改变包装尺寸，影响计抛。</p>
          </div>

          {/* 单件重量 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">单件物理重量 (g)</label>
            <input
              type="number"
              min={0}
              step={1}
              value={initialInput.weight}
              onChange={(e) => onFormChange({ ...initialInput, weight: parseFloat(e.target.value) || 0 })}
              className="h-8 w-full rounded-md border border-slate-200 px-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
            <p className="text-[10px] text-slate-500">
              当前单件：<WeightWithKg weightG={initialInput.weight} />。多件装总运费 = 单件计费重 × 件数。
            </p>
          </div>

          <div className="h-px bg-slate-100" />

          {/* 目标售价 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">目标售价 (RMB)</label>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">¥</span>
              <input
                type="number"
                min={0}
                step={1}
                value={initialInput.targetPriceRMB}
                onChange={(e) => onFormChange({ ...initialInput, targetPriceRMB: parseFloat(e.target.value) || 0 })}
                className="h-8 w-full rounded-md border border-slate-200 pl-6 pr-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <p className="text-[10px] text-slate-500">多件装可能单独定价，此处为单件售价。</p>
          </div>
        </div>

        {/* 操作按钮 */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button
            onClick={onCancel}
            className="h-8 rounded-md border border-slate-200 px-4 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            取消，退回之前
          </button>
          <button
            onClick={onConfirm}
            className="h-8 rounded-md bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700"
          >
            确认重新计算
          </button>
        </div>
      </div>
    </div>
  );
}
