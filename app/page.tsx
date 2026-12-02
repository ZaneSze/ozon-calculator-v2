"use client";

import { useState, useMemo, useCallback, useEffect, useRef, type ReactNode } from "react";
import * as XLSX from "xlsx";
import { InputPanel } from "@/components/input-panel";
import { Dashboard } from "@/components/dashboard";
import { PRICING_RECOMMENDATION_ID } from "@/components/pricing-recommendation-panel";
import { ThemeToggle } from "@/components/theme-toggle";
import { ProfitPaletteToggle, useProfitPalette } from "@/components/profit-palette-toggle";
import { LogisticsQuickStrip } from "@/components/logistics-quick-strip";
import { LogisticsSidePanel } from "@/components/logistics-side-panel";
import { getProfitTextClass } from "@/lib/profit-color";
import { useDataHub } from "@/lib/data-hub-context";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Calculator,
  Database,
  FileText,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Truck,
  Upload,
  X,
} from "lucide-react";
import { ExchangeRateControl } from "@/components/exchange-rate-control";
import { Button } from "@/components/ui/button";
import { CalculationInput, ShippingChannel, CalculationResult, UnavailableShippingChannel } from "@/lib/types";
import {
  performFullCalculation,
  calculatePriceQuote,
  calculateSettlementScenario,
  calculateMultiItemProfit,
  getMultiItemParcel,
  getPlanningCommission,
  getChargeableWeight,
  calculateSixTierPricing,
  reversePriceFromMargin,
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
import { getBatchProductFields, parseBatchInput as parseBatchCsvInput } from "@/lib/batch-parsing";
import { getWhdEstimateVolumeLiters } from "@/lib/whd-resale";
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
import { calculateImportVat, importTaxPendingMessage, isImportTaxPending, resolveCustomsDutyEnabled, resolveCustomsDutyMode } from "@/lib/import-vat";
import { convertCurrency, positiveRate, type ExchangeRateMode, type ExchangeRates } from "@/lib/exchange-rates";
import { useExchangeQuote } from "@/lib/use-exchange-quote";
import { OFFICIAL_RATE_KINDS, OFFICIAL_RATE_LABELS, type OfficialRateKind, type OfficialRateOrigin } from "@/lib/official-rate-types";
import { calculatePricingRecommendations } from "@/lib/pricing-recommendations";
import { DEFAULT_AFTER_SALES, getAfterSalesIssue } from "@/lib/after-sales";
import { calculateListingElectronicFee, usesBackendShippingValue } from "@/lib/listing-fees";
import { CUSTOMS_EXCHANGE_RATE_PATH, parseCustomsExchangeRates, type CustomsExchangeRates } from "@/lib/customs-exchange-rates";

function normalizePricingTarget(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(-99, Math.min(99, value)) : 20;
}

function withElectronicFee(channel: ShippingChannel, overrides: CalculationInput["logisticsFeeOverrides"]): ShippingChannel {
  const fee = overrides?.[channel.id];
  return fee === undefined ? channel : { ...channel, electronicFee: fee };
}

// 默认输入：售价为 RMB（1500 RUB ÷ 12 = 125 RMB）
const DEFAULT_INPUT: CalculationInput = {
  logisticsMode: "OGL",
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
  afterSales: DEFAULT_AFTER_SALES,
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
  importVat: { enabled: true, dutyEnabled: true, regime: "planned2027", valueBand: "auto" },
  taxEnabled: false, // 税务核算默认关闭
  vatRate: 13, // 增值税率 13%
  corporateTaxRate: 25, // 企业所得税率 25%
};

const EMPTY_INPUT: CalculationInput = {
  ...DEFAULT_INPUT,
  purchaseCostMissing: true,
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
  estimatedTargetMargin?: number;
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
  return getProfitTextClass(value);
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
  danger: "border-red-300 bg-red-50 text-red-800 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-200",
  warning: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200",
  info: "border-primary/25 bg-accent text-primary",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200",
};

function getRiskLevel(result: CalculationResult | null, availableCount: number, hasVolumetric: boolean): "低" | "中" | "高" {
  if (!result || availableCount === 0 || (result.afterSales?.netProfit ?? result.netProfit) < 0 || result.adRiskControl?.isOverBudget) return "高";
  if (hasVolumetric || (result.afterSales?.profitMargin ?? result.profitMargin) < 10 || result.warnings.length > 0) return "中";
  return "低";
}

function getPlanningMetrics(result: CalculationResult) {
  const profit = result.afterSales?.netProfit ?? result.netProfit;
  const margin = result.afterSales?.profitMargin ?? result.profitMargin;
  const cost = result.afterSales ? result.afterSales.expectedRevenue - profit : result.costs.total;
  return { profit, margin, roi: cost > 0 ? profit / cost * 100 : 0 };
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
  const [customsReferenceRates, setCustomsReferenceRates] = useState<CustomsExchangeRates>();
  useEffect(() => {
    if (!inputRestored) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch(CUSTOMS_EXCHANGE_RATE_PATH, { signal: controller.signal });
        const reference = response.ok ? parseCustomsExchangeRates(await response.json()) : undefined;
        if (reference && !controller.signal.aborted) setCustomsReferenceRates(reference);
      } catch { /* 无央行参考值时沿用报价估算，保留手填。 */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15 * 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [inputRestored]);
  const exchangeRateMode = storedInput.exchangeRateMode ?? "auto";
  const exchangeQuote = useExchangeQuote(inputRestored && exchangeRateMode === "auto");
  const savedRates = useMemo<ExchangeRates>(() => ({
    rubPerCny: positiveRate(storedInput.exchangeRate) ?? DEFAULT_INPUT.exchangeRate,
    rubPerEur: positiveRate(storedInput.importVat?.rubPerEur),
  }), [storedInput.exchangeRate, storedInput.importVat?.rubPerEur]);
  const usingCbrQuote = exchangeRateMode === "auto" && !exchangeQuote.quote && Boolean(customsReferenceRates);
  const activeRates = exchangeRateMode === "manual"
    ? (storedInput.manualExchangeRates ?? savedRates)
    : (exchangeQuote.quote?.rates ?? customsReferenceRates ?? savedRates);
  const activeImportVat = useMemo(() => storedInput.importVat && { ...storedInput.importVat, rubPerEur: activeRates.rubPerEur }, [activeRates.rubPerEur, storedInput.importVat]);
  const input = useMemo<CalculationInput>(() => ({
    ...storedInput,
    exchangeRate: activeRates.rubPerCny,
    importVat: activeImportVat,
    customsReferenceRates,
  }), [storedInput, activeRates, activeImportVat, customsReferenceRates]);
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
  const [activeWorkspace, setActiveWorkspace] = useState<"single" | "batch" | "data">("single");
  const [singleSubTab, setSingleSubTab] = useState<"overview" | "charts">("overview");
  const [logisticsPanelOpen, setLogisticsPanelOpen] = useState(false);
  const [logisticsPanelRestored, setLogisticsPanelRestored] = useState(false);
  const [profitPalette, setProfitPalette] = useProfitPalette();
  const [syncingOfficialRates, setSyncingOfficialRates] = useState(false);
  const [officialRateStatus, setOfficialRateStatus] = useState<Partial<Record<OfficialRateKind, { ok: boolean; message: string }>>>({});
  const officialSyncRunning = useRef(false);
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
  
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ozon-logistics-panel-open");
      if (saved === "true") setLogisticsPanelOpen(true);
    } catch { /* 忽略 */ }
    setLogisticsPanelRestored(true);
  }, []);
  useEffect(() => {
    if (!logisticsPanelRestored) return;
    try {
      localStorage.setItem("ozon-logistics-panel-open", String(logisticsPanelOpen));
    } catch { /* 忽略 */ }
  }, [logisticsPanelOpen, logisticsPanelRestored]);
  
  // 🔹 ESC 键关闭诊断面板 / 移动端物流抽屉
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showDiagnostic) {
        setShowDiagnostic(false);
      }
      if (e.key === 'Escape' && logisticsPanelOpen && window.innerWidth < 1280) {
        setLogisticsPanelOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showDiagnostic, logisticsPanelOpen]);
  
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
          afterSales: parsedData.afterSales,
          exchangeRateMode: parsedData.exchangeRateMode === "manual" ? "manual" : "auto",
          manualExchangeRates: parsedData.manualExchangeRates || parsedData.exchangeRateMode === "manual" ? {
            rubPerCny: positiveRate(parsedData.manualExchangeRates?.rubPerCny ?? parsedData.exchangeRate) ?? DEFAULT_INPUT.exchangeRate,
            rubPerEur: positiveRate(parsedData.manualExchangeRates ? parsedData.manualExchangeRates.rubPerEur : parsedData.importVat?.rubPerEur),
          } : undefined,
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
    () => getPlanningCommission(input, getCommissionByCategory(input.primaryCategory, input.secondaryCategory, input.tertiaryCategory)),
    [input, getCommissionByCategory]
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
  ).map((channel) => withElectronicFee(channel, input.logisticsFeeOverrides)),
  [favoriteChannels, input.logisticsMode, input.logisticsFeeOverrides, isFavoritesFilter, providers, shippingData]);
  
  const baseShippingChannels = useMemo(() => {
    // 转换为逗号分隔的字符串（空表示全部）
    const providerStr = providers.length > 0 ? providers.join(",") : "";
    const eligible = getShippingChannels(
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
      input.logisticsMode || "thirdParty",
      input.listingFees?.backendPriceRMB,
    );
    return {
      available: eligible.available.map((channel) => withElectronicFee(channel, input.logisticsFeeOverrides)),
      unavailable: eligible.unavailable.map((channel) => ({ ...channel, electronicFee: input.logisticsFeeOverrides?.[channel.id] ?? channel.electronicFee })),
    };
  }, [input.length, input.width, input.height, input.weight, input.targetPriceRMB, input.exchangeRate, input.valueLimitCurrency, input.hasBattery, input.hasLiquid, input.logisticsMode, input.listingFees?.backendPriceRMB, input.logisticsFeeOverrides, providers, getShippingChannels]);
  
  // 🔹 应用收藏夹筛选
  const shippingChannels = useMemo(() => {
    if (isFavoritesFilter) {
      // 收藏夹：合并所有渠道后显示
      const allFavorites = baseShippingChannels.available.filter(ch => favoriteChannels.includes(ch.id));
      return {
        available: allFavorites,
        unavailable: baseShippingChannels.unavailable.filter(ch => favoriteChannels.includes(ch.id)),
      };
    }
    return baseShippingChannels;
  }, [baseShippingChannels, isFavoritesFilter, favoriteChannels, shippingData]);

  // 🔹 推荐物流排序：按费用/时效/评分排序（定义在 channelCosts 之后，见下方）

  const sortAvailableChannels = useCallback((channels: ShippingChannel[]) => {
    const sorted = [...channels];
    switch (sortMode) {
      case "cost":
        sorted.sort((a, b) => {
          const backendRub = cnyToRub(input.listingFees?.backendPriceRMB ?? input.targetPriceRMB, input.exchangeRate);
          const costA = calculateShippingCost(a, input.weight, input.length, input.width, input.height, input.weight)
            + calculateListingElectronicFee(a, backendRub, effectiveRubPerCny);
          const costB = calculateShippingCost(b, input.weight, input.length, input.width, input.height, input.weight)
            + calculateListingElectronicFee(b, backendRub, effectiveRubPerCny);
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
    return sorted;
  }, [input.height, input.length, input.weight, input.width, input.listingFees?.backendPriceRMB, input.targetPriceRMB, input.exchangeRate, effectiveRubPerCny, sortMode]);
  const sortedAvailableChannels = useMemo(() => sortAvailableChannels(shippingChannels.available), [shippingChannels.available, sortAvailableChannels]);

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
    return sortedAvailableChannels[0] ?? null;
  }, [selectedChannelId, shippingChannels.available, sortedAvailableChannels]);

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
  const { profit: planningProfit, margin: planningMargin, roi: planningRoi } = getPlanningMetrics(result);
  const productSizeMissing = [input.length, input.width, input.height, input.weight].some((value) => !positiveRate(value));
  const saleEstimateVolume = getWhdEstimateVolumeLiters(input.length, input.width, input.height);
  const signedEstimateIssue = input.purchaseCostMissing ? "请填写采购成本，确认为零时填 0" : productSizeMissing ? "请填写商品实重和包装长宽高"
    : !positiveRate(input.targetPriceRMB) ? "请填写目标售价或按目标利润率反推"
    : !commission ? "佣金费率待确认"
    : !selectedChannel ? "暂无匹配物流，运费待估"
      : result.importCustoms && isImportTaxPending(result.importCustoms.basis)
        ? importTaxPendingMessage(result.importCustoms.basis) ?? "进口税费待估"
        : null;
  const profitEstimateIssue = signedEstimateIssue ?? result.afterSalesIssue ?? getAfterSalesIssue(input.afterSales, input.weight, saleEstimateVolume);
  
  const recommendationChannels = useMemo(() => {
    // 尺寸、重量和禁运条件保持不变，只纳入当前可发或仅因货值被拦截的渠道。
    const visibleIds = new Set(pricingChannels.map(({ id }) => id));
    const blockedByValue = baseShippingChannels.unavailable.filter(({ interceptionReasons }) =>
      interceptionReasons.length > 0 && interceptionReasons.every(({ dimension }) => dimension === "货值")
    );
    return [...baseShippingChannels.available, ...blockedByValue].filter(({ id }) => visibleIds.has(id));
  }, [baseShippingChannels, pricingChannels]);
  const targetMargin = lockedMargin ?? normalizePricingTarget(input.pricingTargetMargin);
  const recommendationIssue = (input.purchaseCostMissing ? "请先填写采购成本，确认为零时填 0。" : null) ?? getAfterSalesIssue(input.afterSales, input.weight, saleEstimateVolume) ?? (!commission
    ? "请先选定已匹配佣金的类目。"
    : productSizeMissing
      ? "请先填写包装尺寸和实重。"
      : recommendationChannels.length === 0
        ? "在当前物流类型和筛选范围内，没有符合重量、尺寸及商品属性的渠道。"
        : null);
  const pricingRecommendations = useMemo(() => commission && !recommendationIssue
    ? calculatePricingRecommendations(input, commission, recommendationChannels, targetMargin, selectedChannel?.id)
    : null, [commission, input, recommendationChannels, recommendationIssue, selectedChannel?.id, targetMargin]);

  const openPricingRecommendations = useCallback(() => {
    setActiveWorkspace("single");
    setSingleSubTab("overview");
    requestAnimationFrame(() => {
      const panel = document.getElementById(PRICING_RECOMMENDATION_ID);
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, []);


  // 计算六档定价推荐矩阵（使用实际汇率）
  const sixTierPricing = useMemo(() => {
    if (!commission || recommendationIssue) return [];
    return calculateSixTierPricing(effectiveInput, commission, selectedChannel || undefined, recommendationChannels);
  }, [effectiveInput, commission, selectedChannel, recommendationChannels, recommendationIssue]);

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
      const backend = usesBackendShippingValue(selectedChannel) ? input.listingFees?.backendPriceRMB : undefined;
      const cargoValue = range.currency === "RUB" ? (backend ? cnyToRub(backend, input.exchangeRate) : priceRUB) : backend ?? priceRMB;
      const canShip = (range.min === undefined || compareCurrencyAmount(cargoValue, range.min) >= 0)
        && (range.max === undefined || compareCurrencyAmount(cargoValue, range.max) <= 0);
      const quote = canShip ? calculatePriceQuote({
        ...effectiveInput,
        targetPriceRMB: getRiskAdjustedRevenueRMB(priceRMB, input.exchangeRateBuffer),
      }, commission, selectedChannel) : null;
      const pending = quote && (isImportTaxPending(quote.importVat.basis) || quote.afterSalesIssue);
      return { priceRMB, priceRUB, profit: pending ? null : quote?.afterSales?.netProfit ?? quote?.netProfit ?? null, commissionRate: quote?.commissionRate ?? null };
    });
  }, [commission, effectiveInput, input.exchangeRate, input.exchangeRateBuffer, input.listingFees?.backendPriceRMB, input.targetPriceRMB, input.valueLimitCurrency, selectedChannel]);

  const stressTest = useMemo(() => ({
    at5PercentDrop: calculateSettlementScenario(effectiveInput, commission, selectedChannel, effectiveRubPerCny * 1.05),
    at10PercentDrop: calculateSettlementScenario(effectiveInput, commission, selectedChannel, effectiveRubPerCny * 1.10),
  }), [commission, effectiveInput, effectiveRubPerCny, selectedChannel]);

  // 多件装利润
  const multiItemProfit = useMemo(() => {
    const count = Math.floor(input.multiItemCount || 1);
    if (count < 2) return null;
    if (!commission) return { issue: "请先确认佣金费率。", profit: null };
    if (input.targetPriceRMB <= 0 || input.weight <= 0) return { issue: "请填写有效售价和商品实重。", profit: null };
    const { length, width, height, weight } = getMultiItemParcel(input, count);
    const backend = positiveRate(input.listingFees?.backendPriceRMB);
    const eligible = getShippingChannels(length, width, height, weight, input.targetPriceRMB * count,
      input.exchangeRate, input.valueLimitCurrency, input.hasBattery, input.hasLiquid, providers.join(","),
      input.logisticsMode || "thirdParty", backend === undefined ? undefined : backend * count).available;
    const billable = (channel: ShippingChannel) => getChargeableWeight(length, width, height, weight, channel).chargeable;
    const eligibleIds = new Set(pricingChannels.map(({ id }) => id));
    const channels = eligible.filter((channel) => eligibleIds.has(channel.id) && (!(channel.maxWeight > 0) || billable(channel) <= channel.maxWeight))
      .map((channel) => withElectronicFee(channel, input.logisticsFeeOverrides));
    const backendRub = cnyToRub((backend ?? input.targetPriceRMB) * count, input.exchangeRate);
    const totalFee = (channel: ShippingChannel) => calculateShippingCost(channel, billable(channel))
      + calculateListingElectronicFee(channel, backendRub, effectiveInput.exchangeRate);
    const preferred = channels.find(({ id }) => id === selectedChannel?.id);
    const ordered = channels.filter(({ id }) => id !== preferred?.id).sort((a, b) => totalFee(a) - totalFee(b));
    if (preferred) ordered.unshift(preferred);
    let issue = "暂无符合整单货值、尺寸和重量的渠道。";
    for (const channel of ordered) {
      const calculated = calculateMultiItemProfit(count, effectiveInput, channel, commission);
      if ("error" in calculated) {
        issue = calculated.error ?? issue;
        continue;
      }
      return { issue: null, profit: { ...calculated, channelName: channel.name } };
    }
    return { issue, profit: null };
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
      input.exchangeRate, input.valueLimitCurrency, input.hasBattery, input.hasLiquid, providers.join(","),
      input.logisticsMode || "thirdParty", input.listingFees?.backendPriceRMB);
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
    newInput = { ...newInput, customsReferenceRates: undefined };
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
      let rawPrice = row.targetPrice ? convertCurrency(row.targetPrice.amount, row.targetPrice.currency, "CNY", rates) : row.targetPriceRMB;
      const rowInput: CalculationInput = {
        ...baseInput,
        ...row,
        ...getBatchProductFields(row),
        purchaseCostMissing: row.purchaseCost === undefined,
        targetPriceRMB: getRiskAdjustedRevenueRMB(rawPrice ?? 0, baseInput.exchangeRateBuffer),
        exchangeRate: batchRubPerCny,
        quoteExchangeRate: rates.rubPerCny,
        customsReferenceRates,
        listingFees: { ...baseInput.listingFees, backendPriceRMB: row.listingFees?.backendPriceRMB },
        importVat: baseInput.importVat && {
          ...baseInput.importVat, rubPerEur: rates.rubPerEur,
          customsValueEUR: undefined, customsWeightGrams: undefined,
          dutyMode: row.customsDutyRMB === undefined ? resolveCustomsDutyMode(baseInput.importVat) : "manual",
          customsDutyRMB: row.customsDutyRMB,
        },
        valueLimitCurrency: row.valueLimitCurrency || baseInput.valueLimitCurrency,
        designatedProviders: baseInput.designatedProviders || [],
      };
      const rowCommission = getPlanningCommission(rowInput, getCommissionByCategory(rowInput.primaryCategory, rowInput.secondaryCategory, rowInput.tertiaryCategory));
      const rowTargetMargin = normalizePricingTarget(baseInput.pricingTargetMargin);
      let suggestedChannelId: string | undefined;
      let solveError: string | undefined;
      if (row.estimateTargetPrice && rowCommission && !row.productInputError && !row.backendPriceError && !row.customsDutyError) {
        const specified = rowInput.designatedProviders.filter((provider) => provider !== "__favorites__");
        const candidates = shippingData.filter((channel) => getLogisticsMode(channel) === (rowInput.logisticsMode ?? "thirdParty")
          && (!specified.length || specified.includes(channel.thirdParty))
          && (!rowInput.designatedProviders.includes("__favorites__") || favoriteChannels.includes(channel.id)))
          .map((channel) => withElectronicFee(channel, rowInput.logisticsFeeOverrides));
        const solved = reversePriceFromMargin(rowTargetMargin, rowInput, rowCommission, undefined, candidates);
        if (solved.error || !solved.channelId) solveError = solved.error ?? "当前条件下没有达标建议价";
        else {
          rawPrice = Math.round(solved.priceRMB * displayFactor * 100) / 100;
          rowInput.targetPriceRMB = getRiskAdjustedRevenueRMB(rawPrice, baseInput.exchangeRateBuffer);
          suggestedChannelId = solved.channelId;
        }
      }
      const priceError = row.targetPriceError || solveError || (!rawPrice && !row.estimateTargetPrice
        ? (row.targetPrice?.currency === "EUR" ? "缺少欧元汇率，无法折算目标售价" : "缺少有效目标售价") : undefined);
      const taxError = importTaxPendingMessage(calculateImportVat(rowInput, rowInput.targetPriceRMB).basis);
      const commissionError = !rowCommission ? `未匹配佣金类目：${rowInput.primaryCategory || "空"} / ${rowInput.secondaryCategory || "空"}` : undefined;
      const afterSalesError = getAfterSalesIssue(rowInput.afterSales, rowInput.weight, getWhdEstimateVolumeLiters(rowInput.length, rowInput.width, rowInput.height));
      if (priceError || row.backendPriceError || row.customsDutyError || row.productInputError || taxError || afterSalesError || !rowCommission) {
        return {
          rowIndex: index + 2,
          sku: row.sku,
          input: rowInput,
          displayTargetPriceRMB: rawPrice,
          selectedChannel: null,
          result: null,
          status: "failed",
          errorReason: [priceError, row.backendPriceError, row.customsDutyError, row.productInputError, taxError, afterSalesError, commissionError].filter(Boolean).join("；"),
          availableChannelCount: 0,
          unavailableChannelCount: 0,
          riskLevel: "高",
          hasVolumetric: false,
        };
      }

      const providerStr = (rowInput.designatedProviders || [])
        .filter((provider) => provider && provider !== "__favorites__")
        .join(",");
      const matchedChannels = getShippingChannels(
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
        rowInput.logisticsMode || "thirdParty",
        rowInput.listingFees?.backendPriceRMB,
      );
      const favoritesOnly = rowInput.designatedProviders?.includes("__favorites__");
      const rowChannels = {
        available: matchedChannels.available.filter(({ id }) => !favoritesOnly || favoriteChannels.includes(id)),
        unavailable: matchedChannels.unavailable
          .filter(({ id }) => !favoritesOnly || favoriteChannels.includes(id))
          .map((channel) => ({ ...channel, electronicFee: rowInput.logisticsFeeOverrides?.[channel.id] ?? channel.electronicFee })),
      };
      const backendRub = cnyToRub(rowInput.listingFees?.backendPriceRMB ?? rawPrice ?? 0, rates.rubPerCny);
      const quoteShipping = (channel: ShippingChannel) =>
        calculateShippingCost(channel, rowInput.weight, rowInput.length, rowInput.width, rowInput.height, rowInput.weight)
        + calculateListingElectronicFee(channel, backendRub, batchRubPerCny);
      const options = rowChannels.available.map((channel) => withElectronicFee(channel, rowInput.logisticsFeeOverrides));
      const selected = suggestedChannelId ? options.find((channel) => channel.id === suggestedChannelId)
        : options.sort((a, b) => quoteShipping(a) - quoteShipping(b))[0];
      if (!selected) {
        const suggestedPrice = calculateSuggestedPrice(rowChannels.unavailable, batchRubPerCny, rowInput.valueLimitCurrency, rowInput, rowCommission, rowTargetMargin);
        const displaySuggestedPriceRMB = Math.ceil(suggestedPrice.suggestedPriceRMB * displayFactor * 100) / 100;
        return {
          rowIndex: index + 2,
          sku: row.sku,
          input: rowInput,
          displayTargetPriceRMB: rawPrice,
          selectedChannel: null,
          result: null,
          status: "failed",
          errorReason: favoritesOnly && rowChannels.unavailable.length === 0 ? "当前收藏夹没有符合筛选条件的渠道。" : summarizeInterceptionReasons(rowChannels.unavailable),
          availableChannelCount: 0,
          unavailableChannelCount: rowChannels.unavailable.length,
          riskLevel: "高",
          hasVolumetric: false,
          suggestedPriceRMB: displaySuggestedPriceRMB || undefined,
        };
      }

      const calculation = performFullCalculation(rowInput, rowCommission, selected);
      if (calculation.afterSalesIssue) {
        return {
          rowIndex: index + 2,
          sku: row.sku,
          input: rowInput,
          displayTargetPriceRMB: rawPrice,
          selectedChannel: selected,
          result: null,
          status: "failed",
          errorReason: calculation.afterSalesIssue,
          availableChannelCount: rowChannels.available.length,
          unavailableChannelCount: rowChannels.unavailable.length,
          riskLevel: "高",
          hasVolumetric: calculation.isVolumetric,
        };
      }
      const metrics = getPlanningMetrics(calculation);
      const hasVolumetric = calculation.isVolumetric;
      return {
        rowIndex: index + 2,
        sku: row.sku,
        input: rowInput,
        displayTargetPriceRMB: rawPrice,
        selectedChannel: selected,
        result: calculation,
        status: "success",
        estimatedTargetMargin: row.estimateTargetPrice ? rowTargetMargin : undefined,
        netProfit: metrics.profit,
        roi: metrics.roi,
        profitMargin: metrics.margin,
        availableChannelCount: rowChannels.available.length,
        unavailableChannelCount: rowChannels.unavailable.length,
        riskLevel: getRiskLevel(calculation, rowChannels.available.length, hasVolumetric),
        hasVolumetric,
      };
    });
  }, [customsReferenceRates, favoriteChannels, getCommissionByCategory, getShippingChannels, shippingData]);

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
        setActiveWorkspace("batch");
        setUploadToast({ message: `❌ 批量导入失败：${message.split("\n")[0]}`, type: "error" });
        return;
      }

      const batchInput = { ...input, pricingTargetMargin: targetMargin };
      const nextResults = calculateBatchRows(parsed.rows, batchInput, activeRates);
      setBatchSource({ rows: parsed.rows, input: batchInput });
      setActiveWorkspace("batch");

      const successCount = nextResults.filter((item) => item.status === "success").length;
      const failedCount = nextResults.length - successCount;
      setUploadToast({
        message: `批量计算完成，成功 ${successCount} 行，失败 ${failedCount} 行${parsed.errors.length ? `，导入提示 ${parsed.errors.length} 条` : ""}`,
        type: successCount > 0 ? "success" : "error",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "未知错误";
      setBatchError(message);
      setActiveWorkspace("batch");
      setUploadToast({ message: `❌ 批量导入失败：${message}`, type: "error" });
    } finally {
      setIsBatchCalculating(false);
      e.target.value = "";
    }
  }, [activeRates, calculateBatchRows, input, targetMargin]);

  const handleLoadBatchRowToSingle = useCallback((row: BatchResultItem) => {
    const restoredPrice = row.displayTargetPriceRMB ?? row.input.targetPriceRMB;
    setInput((prev) => ({
      ...prev,
      ...row.input,
      targetPriceRMB: restoredPrice,
      exchangeRate: prev.exchangeRate,
      exchangeRateMode: prev.exchangeRateMode,
      manualExchangeRates: prev.manualExchangeRates,
      exchangeRateBuffer: prev.exchangeRateBuffer,
      customsReferenceRates: undefined,
    }));
    setSelectedChannelId(row.selectedChannel?.id ?? null);
    setActiveWorkspace("single");
    setSingleSubTab("overview");
    setUploadToast({
      message: `✅ 已载入第 ${row.rowIndex} 行${row.sku ? ` (${row.sku})` : ""} 至单品精算`,
      type: "success",
    });
  }, []);

  const handleClearBatchResults = useCallback(() => {
    setBatchSource(null);
    setBatchError(null);
  }, []);

  const handleExportBatchResults = useCallback(() => {
    if (batchResults.length === 0) return;
    downloadCsv(
      `ozon_batch_results_${new Date().toISOString().slice(0, 10)}.csv`,
      ["行号", "SKU", "状态", "一级类目", "二级类目", "售价RMB", "净利", "ROI", "利润率", "风险", "可用渠道", "计抛", "推荐物流", "失败/建议", "进口增值税RMB", "进口关税RMB", "卖家承担关税RMB", "计税提示", "正常签收净利RMB", "售后预留RMB", "后台最高价格RMB", "测算说明"],
      batchResults.map((item) => [
        item.rowIndex,
        item.sku || "",
        item.status === "success" ? "成功" : "失败",
        item.input.primaryCategory,
        item.input.secondaryCategory,
        item.displayTargetPriceRMB,
        item.netProfit?.toFixed(2),
        item.roi?.toFixed(1),
        item.profitMargin?.toFixed(1),
        item.riskLevel,
        item.availableChannelCount,
        item.hasVolumetric ? "是" : "否",
        item.selectedChannel ? `${item.selectedChannel.thirdParty}-${item.selectedChannel.name}` : "",
        item.errorReason || (item.suggestedPriceRMB ? `建议售价>=${Math.ceil(item.suggestedPriceRMB)}` : ""),
        item.result?.costs.importVat?.toFixed(2),
        item.result?.importCustoms?.assessedDutyRMB.toFixed(2),
        item.result?.costs.importDuty?.toFixed(2),
        item.result?.warnings.filter((warning) => warning.startsWith("进口税费待估")).join(" | "),
        item.result?.netProfit.toFixed(2),
        item.result?.afterSales?.expectedLoss.toFixed(2),
        item.input.listingFees?.backendPriceRMB,
        item.result ? [item.estimatedTargetMargin === undefined ? "按填入的售价" : `按 ${item.estimatedTargetMargin}% 反推建议售价`,
          item.result.afterSales ? "净利、ROI及利润率含售后" : "按正常签收", ...item.result.warnings].join(" | ") : "",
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
    const rateSource = exchangeRateMode === "manual" ? "手填" : exchangeQuote.quote
      ? `${exchangeQuote.failed ? "自动刷新失败，沿用缓存" : "在线报价"} · ${new Date(exchangeQuote.quote.fetchedAt).toISOString()}`
      : usingCbrQuote ? `俄罗斯央行日汇率 · ${customsReferenceRates?.effectiveDate}` : "在线报价待获取，沿用此前设置或默认值";
    const describeStress = (scenario: typeof stressTest.at5PercentDrop) => {
      const issue = profitEstimateIssue ?? scenario.afterSalesIssue ?? (scenario.pendingTax ? "进口税费待估" : null);
      return [issue ? "" : scenario.profit.toFixed(2), issue ?? "1 CNY = N RUB"];
    };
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
        ["汇率", "1 CNY 兑 RUB", activeRates.rubPerCny.toFixed(6), rateSource],
        ["汇率", "1 EUR 兑 RUB", activeRates.rubPerEur?.toFixed(6), rateSource],
        ["汇率", "海关参考 EUR/RUB", input.importVat?.customsRubPerEur ?? customsReferenceRates?.rubPerEur ?? activeRates.rubPerEur,
          input.importVat?.customsRubPerEur ? "手填海关汇率" : customsReferenceRates ? `俄罗斯央行 ${customsReferenceRates.effectiveDate}` : "按报价参考汇率估算"],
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
        ["定价", "实际用于计费的后台最高价格", input.listingFees?.backendPriceRMB ?? input.targetPriceRMB, input.listingFees?.backendPriceRMB ? "据手填最高价格" : "按目标售价估算"],
        ["结果", "测算状态", profitEstimateIssue ? "部分成本待估" : "已完成当前情景测算", profitEstimateIssue ?? ""],
        ["结果", "正常签收净利润", signedEstimateIssue ? "" : result.netProfit.toFixed(2), signedEstimateIssue ?? ""],
        ["结果", "正常签收ROI", signedEstimateIssue ? "" : result.roi.toFixed(1), signedEstimateIssue ?? "%"],
        ["结果", "正常签收利润率", signedEstimateIssue ? "" : result.profitMargin.toFixed(1), signedEstimateIssue ?? "%"],
        ...(result.afterSales ? [
          ["售后测算", "每笔下单预计净利", profitEstimateIssue ? "" : result.afterSales.netProfit.toFixed(2), profitEstimateIssue ?? "已计入售后发生概率"],
          ["售后测算", "每笔下单预计成交回款", result.afterSales.expectedRevenue.toFixed(2), "售价按正常签收占比加权"],
          ["售后测算", "售后调整后利润率", profitEstimateIssue ? "" : result.afterSales.profitMargin.toFixed(2), profitEstimateIssue ?? "%，定价参考"],
          ["售后测算", "售后调整后ROI", profitEstimateIssue ? "" : planningRoi.toFixed(1), profitEstimateIssue ?? "%"],
          ...(profitEstimateIssue ? [] : result.afterSales.caseLosses).map((entry) =>
            ["售后测算", `${entry.label}每笔预计损失`, entry.lossPerOrder.toFixed(2), `${entry.rate.toFixed(2)}% × 单次损失，分摊 ¥${entry.expectedLoss.toFixed(2)}`]),
          ...(profitEstimateIssue ? [] : result.afterSales.overallScenarios).map((entry) =>
            ["售后情景", `${entry.label}（${entry.rate}%）预计净利`, entry.netProfit.toFixed(2), `利润率 ${entry.profitMargin.toFixed(2)}%`]),
          ...result.afterSales.whdResales.flatMap((resale) => [
            [`WHD · ${resale.label}`, "预计成功再售率", resale.resaleRate, "%"],
            ...(resale.resaleRate > 0 ? [
              [`WHD · ${resale.label}`, "二次成交价", resale.salePriceRUB.toFixed(2), "RUB，含税"],
              [`WHD · ${resale.label}`, "代缴 VAT", resale.vatRUB.toFixed(2), "RUB，含税成交价 × 22 ÷ 122"],
              [`WHD · ${resale.label}`, "销售佣金", resale.commissionRUB.toFixed(2), "RUB"],
              [`WHD · ${resale.label}`, "转售物流", resale.resaleLogisticsRUB.toFixed(2), "RUB"],
              [`WHD · ${resale.label}`, "配送至取货点", resale.pickupRUB.toFixed(2), "RUB"],
              [`WHD · ${resale.label}`, "售出时仓储费", resale.storageRUB.toFixed(2), "RUB"],
              [`WHD · ${resale.label}`, "非标准商品处理", resale.nonstandardRUB.toFixed(2), "RUB"],
            ] : []),
            [`WHD · ${resale.label}`, "逆向入仓", resale.reverseLogisticsRUB.toFixed(2), "RUB，含收货及检查"],
            [`WHD · ${resale.label}`, "未售出仓储及销毁", (resale.unsoldStorageRUB + resale.disposalRUB).toFixed(2), "RUB，未售出时适用"],
            [`WHD · ${resale.label}`, "每件预计净回收", resale.netRecoveryRUB.toFixed(2), `RUB，折合 ¥${resale.netRecoveryRMB.toFixed(2)}`],
          ]),
        ] : result.afterSalesIssue ? [["售后测算", "售后调整待估", "", result.afterSalesIssue]] : []),
        ...(result.settlement ? [
          ["回款", "平台结算扣费", result.settlement.platformDeductions.toFixed(2), "佣金、线上物流、退单运费摊销、广告、支付及代扣进口税费"],
          ["回款", "平台结算回款（提现前）", result.settlement.platformPayout.toFixed(2), "订单收入扣除平台结算扣费"],
          ["回款", "退单运费摊销（平台扣）", result.settlement.platformReturnLoss.toFixed(2), "按退货率分摊不可退国际运费"],
          ["回款", "国内退货货损", result.settlement.domesticReturnLoss.toFixed(2), "按退货率分摊国内采购与头程损失"],
          ["回款", "提现手续费", result.settlement.withdrawalFee.toFixed(2), `按平台结算回款 × ${input.withdrawalFee}%`],
          ["回款", "提现到手人民币", result.settlement.netPayout.toFixed(2), "平台结算回款扣除提现费"],
        ] : []),
        ["成本", "总成本", result.costs.total.toFixed(2), ""],
        ["成本", "FBP 仓库费用", result.costs.fbpWarehouse?.toFixed(2), "每件"],
        ["成本", "进口增值税", taxPending ? "" : importVat.amount.toFixed(2), importVatNote],
        ["成本", "卖家承担的进口关税", taxPending ? "" : importVat.sellerDutyRMB.toFixed(2), "计入卖家总成本"],
        ["税务", "应付进口关税", taxPending ? "" : importVat.assessedDutyRMB.toFixed(2),
          !resolveCustomsDutyEnabled(input.importVat) ? "关税不计入成本，适用时仍进入 VAT 税基" : input.importVat?.dutyPayer === "seller" ? "卖家承担" : "买家承担"],
        ["税务", "估算申报货值EUR", importVat.goodsValueEUR?.toFixed(2), ""],
        ["税务", "进口税制情景", !input.importVat?.enabled && !resolveCustomsDutyEnabled(input.importVat) ? "未启用" : importVat.regime === "legacy" ? "旧规个人邮包" : "2027新规试算", `假设切换日 ${importVat.effectiveOn}`],
        ["成本", "支付手续费", result.costs.paymentFee.toFixed(2), `${input.paymentFee || 0}%`],
        ["成本", "星星计划", (result.costs.starPlanFee || 0).toFixed(2), input.starPlanEnabled ? `${input.starPlanRate || 1.5}%` : "关闭"],
        ["成本", "Ozon Premium", (result.costs.ozonPremiumFee || 0).toFixed(2), input.ozonPremiumEnabled ? `${input.ozonPremiumRate || 2.5}%` : "关闭"],
        ["物流", "选中渠道", selectedChannel ? `${selectedChannel.thirdParty}-${selectedChannel.name}` : "无", ""],
        ["物流", "类型", input.logisticsMode === "OGL" ? "官方OGL物流" : "第三方物流", ""],
        ["物流", "物流平台电子服务费", result.costs.oglServiceFee || 0, "RMB，已计入总成本"],
        ["物流", "计费重", formatWeightWithKg(result.chargeableWeight), "计算单位仍为 g"],
        ["风险", "警告", result.warnings.join(" | "), ""],
        ["建议", "首要建议", firstSuggestion, ""],
        ["汇率", "5%回款恶化利润", ...describeStress(stressTest.at5PercentDrop)],
        ["汇率", "10%回款恶化利润", ...describeStress(stressTest.at10PercentDrop)],
        ...(activeTax ? [
          ["税务", "增值税估算", activeTax.vatPayable.toFixed(2), ""],
          ["税务", "企业所得税", activeTax.corporateTax.toFixed(2), ""],
        ] : []),
      ]
    );
  }, [activeRates, customsReferenceRates, effectiveInput, effectiveRubPerCny, effectiveTargetPriceRMB, exchangeQuote.failed, exchangeQuote.quote, exchangeRateMode, input, planningRoi, profitEstimateIssue, result, selectedChannel, signedEstimateIssue, stressTest]);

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
      : profitEstimateIssue
        ? { label: "部分成本待估", className: "bg-amber-100 text-amber-700 border-amber-300" }
      : planningProfit < 0 || result.adRiskControl?.isOverBudget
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
    const backendPrice = usesBackendShippingValue(valueBlockedChannel) ? input.listingFees?.backendPriceRMB : undefined;
    const amount = backendPrice ?? input.targetPriceRMB;
    const currentValue = useRmbLimit ? amount : cnyToRub(amount, input.exchangeRate);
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

    if ((input.importVat?.enabled || resolveCustomsDutyEnabled(input.importVat)) && result.importCustoms) {
      const vat = result.importCustoms;
      const label = {
        off: "进口关税试算 · VAT 已关闭",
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

    if (!profitEstimateIssue && planningProfit < 0) {
      alerts.push({
        id: "negative-profit",
        severity: "danger",
        label: `预计亏损 ¥${Math.abs(planningProfit).toFixed(2)}`,
        plainText: `预计亏损 ${Math.abs(planningProfit).toFixed(2)} 元`,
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

    if (!profitEstimateIssue && input.profitWarningThreshold !== null && input.profitWarningThreshold !== undefined && isProfitMarginBelowThreshold(planningMargin, input.profitWarningThreshold)) {
      alerts.push({
        id: "profit-threshold",
        severity: "danger",
        label: `利润 ${planningMargin.toFixed(1)}% < 阈值 ${input.profitWarningThreshold}%`,
        plainText: `利润 ${planningMargin.toFixed(1)}% 低于阈值 ${input.profitWarningThreshold}%`,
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

    if (alerts.length === 0 && !result.warnings.length && planningProfit >= 0 && !selectedBillingInfo?.isVolumetric) {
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
    planningProfit,
    profitEstimateIssue,
    result.importCustoms,
    planningMargin,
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

  const actionableAlerts = topAlerts.filter((item) => item.id !== "all-good");
  const dangerOrWarnCount = actionableAlerts.filter(
    (item) => item.severity === "danger" || item.severity === "warning"
  ).length;
  const hasBlockingCondition =
    (!profitEstimateIssue && planningProfit < 0) || (shippingChannels.available.length === 0 && shippingData.length > 0);
  const hasImportedOgl =
    shippingData.some((channel) => getLogisticsMode(channel) === "OGL" && channel.rateImportFileName) ||
    Boolean(importedDataMeta.shipping?.summary?.shippingModes?.includes("OGL"));
  const jsonConfigInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* 🔹 顶部导航栏 - Direction B 单行工作区切换 + 全局高频控制 */}
      <header className="sticky top-0 z-[100] w-full border-b border-border bg-card/95 backdrop-blur shadow-panel">
        <div className="mx-auto flex min-h-14 w-full max-w-[1520px] items-center justify-between gap-2 px-3">
          {/* 左侧：品牌 + 3工作区切换 */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex shrink-0 items-center gap-2" title="Ozon 跨境利润精算工作台">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-primary/25 bg-accent text-primary shadow-xs">
                <Calculator className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="text-sm font-extrabold tracking-tight text-foreground">
                <span className="hidden sm:inline">Ozon 精算工作台</span>
                <span className="sm:hidden">Ozon 精算</span>
              </span>
            </div>

            <nav aria-label="工作区切换" className="seg-tray hidden lg:inline-flex">
              {([
                { id: "single" as const, label: "单品精算", icon: Calculator },
                { id: "batch" as const, label: "批量核算", icon: Layers, count: batchResults.length },
                { id: "data" as const, label: "数据与费率中心", icon: Database },
              ]).map((ws) => {
                const Icon = ws.icon;
                const active = activeWorkspace === ws.id;
                return (
                  <Button
                    key={ws.id}
                    type="button"
                    variant="segmented"
                    size="sm"
                    data-active={active}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setActiveWorkspace(ws.id)}
                    className="gap-1.5"
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{ws.label}</span>
                    {typeof ws.count === "number" && ws.count > 0 && (
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums ${
                        active ? "bg-primary text-primary-foreground" : "bg-card text-primary border border-primary/25"
                      }`}>
                        {ws.count}
                      </span>
                    )}
                  </Button>
                );
              })}
            </nav>
          </div>

          {/* 右侧：经营模式 + 汇率 + 告警弹窗 + 盈亏配色 + 主题 + 重置 */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div role="group" aria-label="平台佣金模式" className="seg-tray hidden sm:inline-flex">
              {(["RFBS", "FBP"] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  variant="segmented"
                  size="xs"
                  data-active={(input.fulfillmentMode || "RFBS") === mode}
                  aria-pressed={(input.fulfillmentMode || "RFBS") === mode}
                  onClick={() => setInput((prev) => ({ ...prev, fulfillmentMode: mode }))}
                  className="font-bold"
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
              exchangeRateBuffer={input.exchangeRateBuffer}
              onExchangeRateBufferChange={handleExchangeRateBufferChange}
              customsReferenceRates={customsReferenceRates}
              usingCbrQuote={usingCbrQuote}
              customsOverrideRubPerEur={input.importVat?.customsRubPerEur}
            />

            <Button
              type="button"
              variant={dangerOrWarnCount > 0 ? "dangerSoft" : "outline"}
              size="compact"
              onClick={() => setShowDiagnostic((v) => !v)}
              aria-expanded={showDiagnostic}
              className="gap-1"
              title="查看经营诊断与异常提醒"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">告警</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums ${
                dangerOrWarnCount > 0 ? "bg-red-600 text-white" : "bg-secondary text-muted-foreground"
              }`}>
                {actionableAlerts.length}
              </span>
            </Button>

            <div className="hidden md:inline-flex">
              <ProfitPaletteToggle />
            </div>

            <ThemeToggle />

            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={handleReset}
              className="gap-1 border-red-200 text-red-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
              title="重置全部参数为默认值"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">重置</span>
            </Button>
          </div>
        </div>

        {/* 小屏工作区导航条 */}
        <div className="border-t border-border bg-secondary/45 px-3 py-1.5 lg:hidden">
          <nav aria-label="移动端工作区切换" className="seg-tray grid w-full grid-cols-3">
            {([
              { id: "single" as const, label: "单品精算", count: 0 },
              { id: "batch" as const, label: "批量核算", count: batchResults.length },
              { id: "data" as const, label: "数据中心", count: 0 },
            ]).map((ws) => (
              <Button
                key={ws.id}
                type="button"
                variant="segmented"
                size="xs"
                data-active={activeWorkspace === ws.id}
                onClick={() => setActiveWorkspace(ws.id)}
                className="justify-center gap-1"
              >
                <span>{ws.label}</span>
                {ws.count > 0 && <span className="tabular-nums">({ws.count})</span>}
              </Button>
            ))}
          </nav>
        </div>
      </header>

      {/* 🔹 上传成功/失败提示 - 浮动Toast */}
      {uploadToast && (
        <div className={`fixed top-16 right-4 z-[120] flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-semibold shadow-xl transition-all animate-slide-in ${
          uploadToast.type === "success"
            ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200"
            : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/90 dark:text-red-200"
        }`}>
          <span>{uploadToast.message}</span>
          <button
            type="button"
            onClick={() => setUploadToast(null)}
            aria-label="关闭提示"
            className="rounded p-0.5 opacity-65 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 🔹 经营诊断弹窗（替代原跑马灯，按需点击或由阻断横幅触发） */}
      {showDiagnostic && (
        <>
          <div className="fixed inset-0 z-[130] bg-black/30 backdrop-blur-[1px]" onClick={() => setShowDiagnostic(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="经营状态与告警诊断"
            className="fixed left-1/2 top-20 z-[135] max-h-[calc(100dvh-6.5rem)] w-[580px] max-w-[calc(100vw-1.5rem)] -translate-x-1/2 overflow-y-auto rounded-2xl border border-border bg-card p-4 text-xs text-foreground shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
              <div className="flex items-center gap-2 text-sm font-extrabold">
                <ShieldAlert className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>经营状态与风险诊断</span>
              </div>
              <Button type="button" variant="outline" size="xs" onClick={() => setShowDiagnostic(false)}>
                关闭
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-border bg-secondary/50 p-2.5">
                <div className="text-[11px] text-muted-foreground">可用物流</div>
                <div className="mt-1 text-lg font-extrabold text-foreground tabular-nums">{shippingChannels.available.length}</div>
              </div>
              <div className="rounded-xl border border-border bg-secondary/50 p-2.5">
                <div className="text-[11px] text-muted-foreground">不可用物流</div>
                <div className="mt-1 text-lg font-extrabold text-foreground tabular-nums">{shippingChannels.unavailable.length}</div>
              </div>
              <div className="rounded-xl border border-border bg-secondary/50 p-2.5">
                <div className="text-[11px] text-muted-foreground" title={profitEstimateIssue ?? undefined}>{profitEstimateIssue ? "净利（部分成本待估）" : result.afterSales ? "每笔下单预计净利" : "正常签收净利"}</div>
                <div className={`mt-1 text-lg font-extrabold tabular-nums ${getFinanceTextClass(profitEstimateIssue ? undefined : planningProfit)}`}>
                  {profitEstimateIssue ? "待估" : `¥${planningProfit.toFixed(2)}`}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-secondary/50 p-2.5">
                <div className="text-[11px] text-muted-foreground">数据口径</div>
                <div className="mt-1 truncate text-sm font-bold text-foreground">{dataStatus.label}</div>
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-2 flex items-center justify-between font-bold text-foreground">
                <span>实时告警与经营提示 ({actionableAlerts.length})</span>
                {dismissedAlertIds.size > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setDismissedAlertIds(new Set())}
                  >
                    恢复已忽略提示
                  </Button>
                )}
              </div>
              {actionableAlerts.length > 0 ? (
                <div className="space-y-1.5">
                  {actionableAlerts.map((item) => (
                    <div
                      key={item.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${topAlertClassBySeverity[item.severity]}`}
                    >
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <span className="break-words">{item.label}</span>
                        {item.detail}
                        {item.action}
                      </div>
                      <button
                        type="button"
                        aria-label="忽略此提示"
                        onClick={() => handleDismissTopAlert(item.id)}
                        className="rounded p-1 opacity-65 hover:bg-white/60 hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-profit-pos-soft px-3 py-2 font-medium text-profit-pos">
                  当前参数、税费与物流状态正常，暂无异常告警。
                </div>
              )}
            </div>

            {shippingChannels.unavailable.length > 0 && (
              <div className="mt-3">
                <div className="mb-2 font-bold text-foreground">物流拦截拆解</div>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                  {interceptionBreakdown.map((item) => (
                    <div key={item.dimension} className="rounded-lg border border-border bg-secondary/50 p-1.5 text-center">
                      <div className="text-[10px] text-muted-foreground">{item.dimension}</div>
                      <div className={`mt-1 font-bold tabular-nums ${item.count > 0 ? "text-red-600" : "text-muted-foreground"}`}>{item.count}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-3 rounded-xl border border-primary/20 bg-accent p-2.5 text-primary">
              {!profitEstimateIssue && planningProfit < 0
                ? "首要动作：先提高售价或降低采购/物流成本，恢复单件正利润。"
                : selectedBillingInfo?.isVolumetric
                  ? "首要动作：当前触发计抛，优先优化包装尺寸。"
                  : "当前没有严重阻断，可继续对比方案、做批量 SKU 核算或导出单品报告。"}
            </div>
          </div>
        </>
      )}
      {/* 🔹 主内容区 - 三工作区切换（单品精算 / 批量核算 / 数据与费率中心） */}
      <main className="mx-auto flex-1 w-full max-w-[1520px] px-3 py-3">
        {activeWorkspace === "single" && (
          <div className="flex flex-col gap-3 xl:flex-row xl:items-start">
            {/* 左侧参数输入栏 */}
            <aside className="w-full shrink-0 xl:sticky xl:top-[68px] xl:h-[calc(100vh-5.25rem)] xl:w-[368px]">
              <div className="h-full overflow-y-visible pr-0.5 scrollbar-thin xl:overflow-y-auto xl:pr-1">
                <InputPanel
                  input={input}
                  onInputChange={handleInputChange}
                  rivalPrice={input.rivalPrice}
                  rivalCurrency={input.rivalCurrency}
                  currentProfitMargin={profitEstimateIssue ? undefined : planningMargin}
                  pricingTargetMargin={targetMargin}
                  onPricingTargetChange={updateTargetMargin}
                  onApplyTwentyPercent={applyTwentyPercentTarget}
                  suggestedPriceRMB={pricingRecommendations?.recommended?.priceRMB}
                  onUseSuggestedPrice={() => {
                    const option = pricingRecommendations?.recommended;
                    if (option?.meetsTarget) applyPricingOption(option.priceRMB, option.channelId);
                  }}
                  onOpenPricingRecommendations={openPricingRecommendations}
                  adRiskControl={result.adRiskControl}
                  calculatedCosts={result.costs}
                  afterSalesSentLossReady={!input.purchaseCostMissing && !productSizeMissing && input.targetPriceRMB > 0 && Boolean(selectedChannel)
                    && Boolean(result.importCustoms && !isImportTaxPending(result.importCustoms.basis))}
                  shippingData={shippingData}
                  selectedBillingInfo={selectedBillingInfo}
                  lockedMargin={lockedMargin}
                  onToggleMarginLock={handleToggleMarginLock}
                  onCopyOzonPrice={handleCopyOzonPrice}
                  onOpenExchangeRates={() => setExchangeRatesOpen(true)}
                />
              </div>
            </aside>

            {/* 中间主财务精算区 */}
            <div className="min-w-0 flex-1 flex flex-col gap-3">
              {/* 阻断级横幅：仅在亏损或零可用物流渠道时显示 */}
              {hasBlockingCondition && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-[1.5px] border-red-300 bg-red-50/90 px-3.5 py-2.5 text-xs text-red-800 shadow-xs dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-200"
                >
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                    <span>
                      {shippingChannels.available.length === 0 && shippingData.length > 0
                        ? `当前商品无可用物流渠道（共 ${shippingChannels.unavailable.length} 条被拦截：${summarizeInterceptionReasons(shippingChannels.unavailable)}）`
                        : `当前定价处于亏损状态（预计净亏 ¥${Math.abs(planningProfit).toFixed(2)}），建议先调价或核查成本及税费。`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {shippingChannels.available.length === 0 && shippingData.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setLogisticsPanelOpen(true)}
                        className="border-red-300 bg-card text-red-700 hover:bg-red-100"
                      >
                        查看拦截物流
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="dangerSoft"
                      size="xs"
                      onClick={() => setShowDiagnostic(true)}
                    >
                      查看完整诊断
                    </Button>
                  </div>
                </div>
              )}

              {/* 核心 KPI 条 */}
              <section
                aria-label="核心财务指标"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-panel"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {([
                    { label: result.afterSales ? "预计净利" : "签收净利", value: profitEstimateIssue ? "待估" : `¥${planningProfit.toFixed(1)}`, className: getFinanceTextClass(profitEstimateIssue ? undefined : planningProfit) },
                    { label: "ROI", value: profitEstimateIssue ? "—" : `${planningRoi.toFixed(1)}%`, className: getFinanceTextClass(profitEstimateIssue ? undefined : planningRoi) },
                    { label: "利润率", value: profitEstimateIssue ? "—" : `${planningMargin.toFixed(1)}%`, className: getFinanceTextClass(profitEstimateIssue ? undefined : planningMargin) },
                  ] as const).map((item) => (
                    <div
                      key={item.label}
                      className="flex h-11 items-center gap-2 rounded-lg border border-border bg-secondary/70 px-3"
                    >
                      <span className="text-[11px] font-semibold text-muted-foreground">{item.label}</span>
                      <span className={`text-lg font-black leading-none tabular-nums sm:text-xl ${item.className}`}>{item.value}</span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <div className="flex items-center gap-1">
                    <span className="text-muted-foreground">签收总成本</span>
                    <span className="font-bold text-foreground tabular-nums" title={signedEstimateIssue ?? undefined}>{signedEstimateIssue ? "待估" : `¥${result.costs.total.toFixed(1)}`}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-muted-foreground">佣金</span>
                    <span className="font-bold text-foreground tabular-nums">{commission && input.targetPriceRMB > 0 ? `¥${result.costs.commission.toFixed(2)} (${result.commissionRate}%)` : "待估"}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-muted-foreground">售价</span>
                    <span className="font-bold text-primary tabular-nums">{input.targetPriceRMB > 0 ? `¥${input.targetPriceRMB.toFixed(2)}` : "待填"}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-muted-foreground">可发渠道</span>
                    <span className={`font-bold tabular-nums ${shippingChannels.available.length > 0 ? "text-profit-pos" : "text-profit-neg"}`}>
                      {shippingChannels.available.length}/{shippingChannels.available.length + shippingChannels.unavailable.length}
                    </span>
                  </div>
                  <div className="sm:hidden">
                    <div role="group" aria-label="移动端平台佣金模式" className="seg-tray">
                      {(["RFBS", "FBP"] as const).map((mode) => (
                        <Button
                          key={mode}
                          type="button"
                          variant="segmented"
                          size="xs"
                          data-active={(input.fulfillmentMode || "RFBS") === mode}
                          aria-pressed={(input.fulfillmentMode || "RFBS") === mode}
                          onClick={() => setInput((prev) => ({ ...prev, fulfillmentMode: mode }))}
                          className="font-bold"
                        >
                          {mode}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              {selectedChannel && (
                <ChannelElectronicFee
                  channel={selectedChannel}
                  value={input.logisticsFeeOverrides?.[selectedChannel.id]}
                  onChange={(electronicFee) => setInput((prev) => ({
                    ...prev,
                    logisticsFeeOverrides: { ...prev.logisticsFeeOverrides, [selectedChannel.id]: electronicFee },
                  }))}
                />
              )}
              {/* 物流方案 2 + 3 联动：收起右侧时平滑显示顶部 3 卡速选 */}
              <div
                aria-hidden={logisticsPanelOpen}
                className={`grid logistics-morph-transition transition-[grid-template-rows,opacity,transform,margin] duration-300 ease-out ${
                  logisticsPanelOpen
                    ? "grid-rows-[0fr] opacity-0 -translate-y-2 pointer-events-none -mb-3"
                    : "grid-rows-[1fr] opacity-100 translate-y-0"
                }`}
              >
                <div className="overflow-hidden">
                  <LogisticsQuickStrip
                    availableChannels={sortedAvailableChannels}
                    unavailableChannels={shippingChannels.unavailable}
                    selectedChannel={selectedChannel}
                    channelCosts={channelCosts}
                    channelBillingInfo={channelBillingInfo}
                    input={input}
                    logisticsMode={input.logisticsMode || "thirdParty"}
                    onModeChange={(mode) => {
                      setSelectedChannelId(null);
                      handleInputChange({ ...input, logisticsMode: mode, designatedProviders: [] });
                    }}
                    onSelectChannel={handleSelectChannel}
                    onExpandPanel={() => setLogisticsPanelOpen(true)}
                  />
                </div>
              </div>

              {/* 单品工作区子页签 + 右侧物流抽屉开关 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="tablist" aria-label="财务分析子视图" className="seg-tray">
                  <Button
                    type="button"
                    role="tab"
                    aria-selected={singleSubTab === "overview"}
                    variant="segmented"
                    size="sm"
                    data-active={singleSubTab === "overview"}
                    onClick={() => setSingleSubTab("overview")}
                    className="gap-1.5"
                  >
                    <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>总览与智能定价</span>
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    aria-selected={singleSubTab === "charts"}
                    variant="segmented"
                    size="sm"
                    data-active={singleSubTab === "charts"}
                    onClick={() => setSingleSubTab("charts")}
                    className="gap-1.5"
                  >
                    <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>图表与压测</span>
                  </Button>
                </div>

                {logisticsPanelOpen && (
                  <Button
                    type="button"
                    variant="tint"
                    size="compact"
                    onClick={() => setLogisticsPanelOpen(false)}
                    className="gap-1.5"
                  >
                    <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>收起侧边物流面板</span>
                  </Button>
                )}
              </div>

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
                profitEstimateIssue={profitEstimateIssue}
                signedEstimateIssue={signedEstimateIssue}
                sixTierPricing={displaySixTierPricing}
                pricingRecommendations={pricingRecommendations}
                pricingRecommendationIssue={recommendationIssue}
                commission={commission}
                onCopyOzonPrice={handleCopyOzonPrice}
                onApplyPrice={applyPricingOption}
                activeSubTab={singleSubTab}
                onExchangeRateBufferChange={handleExchangeRateBufferChange}
              />
            </div>

            {/* 右侧物流侧边面板：桌面端平滑宽度/位移展开 */}
            <aside
              aria-hidden={!logisticsPanelOpen}
              className={`hidden xl:block shrink-0 logistics-morph-transition transition-[width,opacity,transform] duration-300 ease-out ${
                logisticsPanelOpen
                  ? "w-[368px] opacity-100 translate-x-0"
                  : "w-0 opacity-0 translate-x-6 overflow-hidden pointer-events-none"
              }`}
            >
              <div className="w-[368px] xl:sticky xl:top-[68px] xl:h-[calc(100vh-5.25rem)]">
                <LogisticsSidePanel
                  shippingData={shippingData}
                  availableChannels={shippingChannels.available}
                  sortedAvailableChannels={sortedAvailableChannels}
                  unavailableChannels={shippingChannels.unavailable}
                  sortedUnavailableChannels={sortedUnavailableChannels}
                  unavailableReasonSummary={unavailableReasonSummary}
                  selectedChannel={selectedChannel}
                  selectedBillingInfo={selectedBillingInfo}
                  channelCosts={channelCosts}
                  channelBillingInfo={channelBillingInfo}
                  oglServiceFee={result.costs.oglServiceFee || 0}
                  input={input}
                  favoriteChannels={favoriteChannels}
                  sortMode={sortMode}
                  showAllAvailable={showAllAvailable}
                  showAllUnavailable={showAllUnavailable}
                  hasOfficialOglOrigin={Boolean(dataStatus.officialOrigins.ogl)}
                  hasImportedOgl={hasImportedOgl}
                  onSortModeChange={setSortMode}
                  onToggleShowAllAvailable={() => setShowAllAvailable((v) => !v)}
                  onToggleShowAllUnavailable={() => setShowAllUnavailable((v) => !v)}
                  onInputChange={handleInputChange}
                  onSelectChannel={handleSelectChannel}
                  onResetChannel={() => setSelectedChannelId(null)}
                  onCollapsePanel={() => setLogisticsPanelOpen(false)}
                />
              </div>
            </aside>

            {/* 窄屏 (<xl) 侧滑物流抽屉 */}
            {logisticsPanelOpen && (
              <>
                <div
                  className="fixed inset-0 z-[110] bg-black/35 backdrop-blur-[1px] xl:hidden"
                  onClick={() => setLogisticsPanelOpen(false)}
                />
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="物流比选面板"
                  className="fixed inset-y-0 right-0 z-[115] w-[368px] max-w-[92vw] overflow-y-auto border-l border-border bg-background p-3 shadow-2xl xl:hidden"
                >
                  <LogisticsSidePanel
                    shippingData={shippingData}
                    availableChannels={shippingChannels.available}
                    sortedAvailableChannels={sortedAvailableChannels}
                    unavailableChannels={shippingChannels.unavailable}
                    sortedUnavailableChannels={sortedUnavailableChannels}
                    unavailableReasonSummary={unavailableReasonSummary}
                    selectedChannel={selectedChannel}
                    selectedBillingInfo={selectedBillingInfo}
                    channelCosts={channelCosts}
                    channelBillingInfo={channelBillingInfo}
                    oglServiceFee={result.costs.oglServiceFee || 0}
                    input={input}
                    favoriteChannels={favoriteChannels}
                    sortMode={sortMode}
                    showAllAvailable={showAllAvailable}
                    showAllUnavailable={showAllUnavailable}
                    hasOfficialOglOrigin={Boolean(dataStatus.officialOrigins.ogl)}
                    hasImportedOgl={hasImportedOgl}
                    onSortModeChange={setSortMode}
                    onToggleShowAllAvailable={() => setShowAllAvailable((v) => !v)}
                    onToggleShowAllUnavailable={() => setShowAllUnavailable((v) => !v)}
                    onInputChange={handleInputChange}
                    onSelectChannel={handleSelectChannel}
                    onResetChannel={() => setSelectedChannelId(null)}
                    onCollapsePanel={() => setLogisticsPanelOpen(false)}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {/* 工作区 2：批量核算全屏工作台 */}
        {activeWorkspace === "batch" && (
          <section aria-label="批量核算工作台" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-panel">
              <div>
                <h1 className="flex items-center gap-2 text-base font-extrabold text-foreground">
                  <Layers className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>批量 SKU 核算工作台</span>
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  每行填写商品类目、尺寸、实重和采购价。售价列留空时按导入时的目标利润率反推建议价。头程与包装费留空沿用当前设置，填 0 按零计算。带电或含液商品请标明。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer">
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border-[1.5px] border-primary bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isBatchCalculating ? "批量计算中…" : "导入批量计算表"}</span>
                  </span>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    className="hidden"
                    onChange={handleBatchFileUpload}
                    disabled={isBatchCalculating}
                  />
                </label>
                <Button type="button" variant="outline" size="compact" onClick={downloadBatchTemplate}>
                  下载批量模板
                </Button>
                <Button
                  type="button"
                  variant="tint"
                  size="compact"
                  disabled={batchResults.length === 0}
                  onClick={handleExportBatchResults}
                >
                  导出结果 CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="compact"
                  disabled={batchResults.length === 0 && !batchError}
                  onClick={handleClearBatchResults}
                >
                  清空记录
                </Button>
              </div>
            </div>

            {batchError && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900 whitespace-pre-line dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                {batchError}
              </div>
            )}

            {batchResults.length > 0 ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
                    <div className="text-[11px] text-muted-foreground">成功核算行数</div>
                    <div className="mt-1 text-2xl font-black text-foreground tabular-nums">{successfulBatchResults.length}</div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
                    <div className="text-[11px] text-muted-foreground">正利润 SKU</div>
                    <div className="mt-1 text-2xl font-black text-profit-pos tabular-nums">
                      {successfulBatchResults.filter((item) => (item.netProfit ?? 0) >= 0).length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
                    <div className="text-[11px] text-muted-foreground">高风险 / 亏损 SKU</div>
                    <div className="mt-1 text-2xl font-black text-profit-neg tabular-nums">
                      {successfulBatchResults.filter((item) => item.riskLevel === "高" || (item.netProfit ?? 0) < 0).length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
                    <div className="text-[11px] text-muted-foreground">失败 / 拦截行</div>
                    <div className="mt-1 text-2xl font-black text-amber-600 tabular-nums">{failedBatchResults.length}</div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-card p-3 shadow-panel">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold text-foreground">核算明细列表（最多显示前 200 行，导出包含全部行）</div>
                    <div role="group" aria-label="批量排序方式" className="seg-tray">
                      {[
                        { key: "profit" as BatchSortMode, label: "按净利" },
                        { key: "roi" as BatchSortMode, label: "按 ROI" },
                        { key: "risk" as BatchSortMode, label: "按风险" },
                        { key: "available" as BatchSortMode, label: "按可用渠道" },
                        { key: "volumetric" as BatchSortMode, label: "按计抛" },
                      ].map(({ key, label }) => (
                        <Button
                          key={key}
                          type="button"
                          variant="segmented"
                          size="xs"
                          data-active={batchSortMode === key}
                          onClick={() => setBatchSortMode(key)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {successfulBatchResults.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="min-w-[980px] w-full text-xs">
                        <thead className="bg-secondary/75 text-muted-foreground">
                          <tr>
                            <th className="p-2.5 text-left font-semibold">行 / SKU</th>
                            <th className="p-2.5 text-left font-semibold">二级类目</th>
                            <th className="p-2.5 text-right font-semibold">售价</th>
                            <th className="p-2.5 text-right font-semibold">佣金</th>
                            <th className="p-2.5 text-right font-semibold">净利</th>
                            <th className="p-2.5 text-right font-semibold">ROI</th>
                            <th className="p-2.5 text-right font-semibold">利润率</th>
                            <th className="p-2.5 text-center font-semibold">风险</th>
                            <th className="p-2.5 text-center font-semibold">可发渠道</th>
                            <th className="p-2.5 text-left font-semibold">推荐物流</th>
                            <th className="p-2.5 text-right font-semibold">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {successfulBatchResults.slice(0, 200).map((item) => (
                            <tr
                              key={`success-${item.rowIndex}`}
                              className={`border-t border-border transition-colors hover:bg-accent/35 ${
                                (item.netProfit ?? 0) < 0
                                  ? "bg-profit-neg-soft/50"
                                  : (item.roi ?? 0) < 10
                                    ? "bg-amber-50/40 dark:bg-amber-950/20"
                                    : ""
                              }`}
                            >
                              <td className="p-2.5 font-semibold text-foreground">#{item.rowIndex} {item.sku || "未命名"}</td>
                              <td className="p-2.5 text-muted-foreground">{item.input.secondaryCategory}</td>
                              <td className="p-2.5 text-right font-bold text-primary tabular-nums">
                                ¥{((item.displayTargetPriceRMB ?? item.input.targetPriceRMB) || 0).toFixed(2)}
                                {item.estimatedTargetMargin !== undefined && <small className="block text-muted-foreground">{item.estimatedTargetMargin}% 建议价</small>}
                              </td>
                              <td className="p-2.5 text-right text-foreground tabular-nums">
                                {item.result ? `¥${item.result.costs.commission.toFixed(2)} (${item.result.commissionRate}%)` : "-"}
                              </td>
                              <td className={`p-2.5 text-right font-extrabold tabular-nums ${getFinanceTextClass(item.netProfit)}`}>
                                ¥{(item.netProfit ?? 0).toFixed(2)}
                              </td>
                              <td className={`p-2.5 text-right font-bold tabular-nums ${getFinanceTextClass(item.roi)}`}>
                                {(item.roi ?? 0).toFixed(1)}%
                              </td>
                              <td className={`p-2.5 text-right font-bold tabular-nums ${getFinanceTextClass(item.profitMargin)}`}>
                                {(item.profitMargin ?? 0).toFixed(1)}%
                              </td>
                              <td className="p-2.5 text-center">
                                <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                  item.riskLevel === "高"
                                    ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                                    : item.riskLevel === "中"
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                      : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                }`}>
                                  {item.riskLevel}
                                </span>
                              </td>
                              <td className="p-2.5 text-center tabular-nums">
                                {item.availableChannelCount}{item.hasVolumetric ? " / 计抛" : ""}
                              </td>
                              <td className="max-w-[200px] truncate p-2.5 text-muted-foreground">
                                {item.selectedChannel?.thirdParty} / {item.selectedChannel?.name}
                              </td>
                              <td className="p-2.5 text-right">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => handleLoadBatchRowToSingle(item)}
                                >
                                  载入单品精算
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {failedBatchResults.length > 0 && (
                    <div className="mt-4">
                      <div className="mb-2 text-xs font-bold text-red-700 dark:text-red-300">失败 / 无法核算行 ({failedBatchResults.length})</div>
                      <div className="grid gap-2 md:grid-cols-2">
                        {failedBatchResults.slice(0, 20).map((item) => (
                          <div
                            key={`failed-${item.rowIndex}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/75 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                          >
                            <span>
                              第 {item.rowIndex} 行{item.sku ? ` / ${item.sku}` : ""}：{item.errorReason}
                              {item.suggestedPriceRMB && (
                                <strong className="ml-2">建议售价 ≥ ¥{Math.ceil(item.suggestedPriceRMB)}</strong>
                              )}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => handleLoadBatchRowToSingle(item)}
                            >
                              载入单品排查
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-card px-6 py-16 text-center shadow-panel">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/25 bg-accent text-primary">
                  <Layers className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="mt-3 text-base font-bold text-foreground">尚未导入批量计算表</h2>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  先下载标准批量 CSV 模板填入商品 SKU、类目、长宽高重量与成本价，或直接上传您的 CSV / Excel 表格进行多商品联动测算。
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <label className="inline-flex cursor-pointer">
                    <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border-[1.5px] border-primary bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      <span>立即导入批量表格</span>
                    </span>
                    <input
                      type="file"
                      accept=".csv,.xlsx,.xls"
                      className="hidden"
                      onChange={handleBatchFileUpload}
                      disabled={isBatchCalculating}
                    />
                  </label>
                  <Button type="button" variant="outline" size="default" onClick={downloadBatchTemplate}>
                    下载批量计算模板
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* 工作区 3：数据与费率中心 */}
        {activeWorkspace === "data" && (
          <section aria-label="数据与费率中心" className="grid gap-4 lg:grid-cols-2">
            {/* 卡片 1：官网费率同步 */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-panel space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-foreground">1. Ozon 官方费率在线同步</h2>
                  <p className="text-xs text-muted-foreground">一键抓取并更新最新官方佣金类目表与 OGL 官方物流费率。</p>
                </div>
                <Button
                  type="button"
                  variant="default"
                  size="compact"
                  disabled={syncingOfficialRates || mappingDialogOpen}
                  onClick={syncOfficialRates}
                  className="gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingOfficialRates ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{syncingOfficialRates ? "正在同步…" : "获取最新官网费率"}</span>
                </Button>
              </div>
              <div aria-live="polite" className="space-y-2">
                {OFFICIAL_RATE_KINDS.map((kind) => {
                  const status = officialRateStatus[kind];
                  const origin = dataStatus.officialOrigins[kind];
                  return (
                    <div key={kind} className="rounded-lg border border-border bg-secondary/50 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-foreground">{OFFICIAL_RATE_LABELS[kind]}</span>
                        <span className={status?.ok === false ? "font-semibold text-amber-700" : status?.ok ? "font-semibold text-profit-pos" : "text-muted-foreground"}>
                          {status ? (status.ok ? status.message : "未更新，沿用原有费率") : syncingOfficialRates ? "等待处理" : origin ? "已从官网同步" : "当前本地数据"}
                        </span>
                      </div>
                      {status?.ok === false && <p className="mt-1 text-[11px] text-amber-800">{status.message}</p>}
                      {origin && (
                        <a
                          href={origin.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-block text-[11px] text-primary underline underline-offset-2"
                        >
                          官网来源 · 同步于 {new Date(origin.checkedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 卡片 2：表格导入、单品导出与模板下载 */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-panel space-y-3">
              <div>
                <h2 className="text-sm font-extrabold text-foreground">2. 本地费率导入与报告模板</h2>
                <p className="text-xs text-muted-foreground">导入自定义佣金表、第三方/OGL 物流表，或下载标准化表格模板。</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="cursor-pointer">
                  <div className="flex items-center justify-between rounded-lg border-[1.5px] border-slate-300 bg-card px-3 py-2 text-xs font-semibold text-foreground hover:border-primary hover:bg-accent/40 dark:border-slate-600">
                    <span className="flex items-center gap-2"><Upload className="h-3.5 w-3.5 text-primary" />导入佣金表</span>
                    <span className="text-[10px] text-muted-foreground">{commissionFileName || "CSV/XLSX"}</span>
                  </div>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" disabled={syncingOfficialRates} onChange={handleCommissionFileUpload} />
                </label>

                <label className="cursor-pointer">
                  <div className="flex items-center justify-between rounded-lg border-[1.5px] border-slate-300 bg-card px-3 py-2 text-xs font-semibold text-foreground hover:border-primary hover:bg-accent/40 dark:border-slate-600">
                    <span className="flex items-center gap-2"><Truck className="h-3.5 w-3.5 text-emerald-600" />导入物流表</span>
                    <span className="text-[10px] text-muted-foreground">{shippingFileName || "第三方/OGL"}</span>
                  </div>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" disabled={syncingOfficialRates} onChange={handleShippingFileUpload} />
                </label>

                <label className="cursor-pointer">
                  <div className="flex items-center justify-between rounded-lg border-[1.5px] border-slate-300 bg-card px-3 py-2 text-xs font-semibold text-foreground hover:border-primary hover:bg-accent/40 dark:border-slate-600">
                    <span className="flex items-center gap-2"><Layers className="h-3.5 w-3.5 text-primary" />{isBatchCalculating ? "计算中…" : "导入批量计算表"}</span>
                    <span className="text-[10px] text-muted-foreground">跳转批量</span>
                  </div>
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleBatchFileUpload} disabled={isBatchCalculating} />
                </label>

                <Button type="button" variant="tint" size="default" onClick={handleExportSingleReport} className="justify-start gap-2">
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>导出当前单品精算报告 CSV</span>
                </Button>
              </div>

              <div className="border-t border-border pt-3">
                <div className="mb-2 text-xs font-bold text-muted-foreground">标准模板与参考费率文件</div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="xs" onClick={downloadCommissionTemplate}>佣金表模板</Button>
                  <Button type="button" variant="outline" size="xs" onClick={downloadShippingTemplate}>第三方物流表模板</Button>
                  <Button type="button" variant="outline" size="xs" onClick={downloadBatchTemplate}>批量计算模板</Button>
                  <a
                    href="/data/OGL_2026-08-24.xlsx"
                    download
                    className="inline-flex h-7 items-center rounded-md border-[1.5px] border-slate-300 bg-card px-2.5 text-xs font-semibold text-foreground hover:border-primary hover:bg-accent dark:border-slate-600"
                  >
                    OGL 官方费率表 (2026-08-24)
                  </a>
                </div>
              </div>
            </div>

            {/* 卡片 3：当前数据健康度与存储状态 */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-panel space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-foreground">3. 数据健康度与本地存储</h2>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  dataStatus.storageError
                    ? "bg-red-100 text-red-700"
                    : dataStatus.usingDefaultData
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-700"
                }`}>
                  {dataStatus.storageError ? "存储异常" : dataStatus.usingDefaultData ? "内置样例数据" : "已持久化保存"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">数据口径</div>
                  <div className="mt-0.5 font-bold text-foreground">{dataStatus.label}</div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">佣金类目数</div>
                  <div className="mt-0.5 font-bold text-foreground tabular-nums">{dataStatus.commissionCategories}</div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">物流渠道数</div>
                  <div className="mt-0.5 font-bold text-foreground tabular-nums">{dataStatus.shippingChannels}</div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">货值范围覆盖率</div>
                  <div className="mt-0.5 font-bold text-foreground tabular-nums">{dataStatus.valueCoverage}%</div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">物流字段缺失</div>
                  <div className="mt-0.5 font-bold text-foreground tabular-nums">{dataStatus.missingLogisticsFields}</div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5">
                  <div className="text-[11px] text-muted-foreground">最近导入</div>
                  <div className="mt-0.5 truncate font-semibold text-foreground">
                    {dataStatus.shippingImportedAt
                      ? new Date(dataStatus.shippingImportedAt).toLocaleString("zh-CN", { hour12: false })
                      : dataStatus.commissionImportedAt
                        ? new Date(dataStatus.commissionImportedAt).toLocaleString("zh-CN", { hour12: false })
                        : "内置默认"}
                  </div>
                </div>
              </div>
              {dataStatus.storageError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {dataStatus.storageError}
                </div>
              )}
            </div>

            {/* 卡片 4：界面偏好与 JSON 配置备份 */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-panel space-y-3">
              <div>
                <h2 className="text-sm font-extrabold text-foreground">4. 显示偏好与配置备份</h2>
                <p className="text-xs text-muted-foreground">切换盈亏配色习惯、明暗主题，或导出/恢复完整计算参数配置。</p>
              </div>

              <div className="space-y-2.5 rounded-xl border border-border bg-secondary/40 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-foreground">盈亏颜色习惯</div>
                    <div className="text-[11px] text-muted-foreground">覆盖 KPI、六档定价、推荐方案、批量表等全部盈亏数值</div>
                  </div>
                  <div role="group" aria-label="盈亏颜色切换" className="seg-tray">
                    <Button
                      type="button"
                      variant="segmented"
                      size="xs"
                      data-active={profitPalette === "intl"}
                      onClick={() => setProfitPalette("intl")}
                    >
                      绿盈红亏
                    </Button>
                    <Button
                      type="button"
                      variant="segmented"
                      size="xs"
                      data-active={profitPalette === "cn"}
                      onClick={() => setProfitPalette("cn")}
                    >
                      红盈绿亏
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                  <div>
                    <div className="font-bold text-foreground">界面主题</div>
                    <div className="text-[11px] text-muted-foreground">浅色 Ozon 现代风 / 夜间深海灰护眼模式</div>
                  </div>
                  <ThemeToggle />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="button" variant="outline" size="compact" onClick={() => exportConfig(input)}>
                  导出配置 JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="compact"
                  onClick={() => jsonConfigInputRef.current?.click()}
                >
                  导入配置 JSON
                </Button>
                <input
                  ref={jsonConfigInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                      try {
                        const config = JSON.parse(evt.target?.result as string);
                        if (config.input) {
                          localStorage.setItem(STORAGE_KEY, config.input);
                          window.location.reload();
                        }
                      } catch (err) {
                        alert(`导入失败: ${err}`);
                      }
                    };
                    reader.readAsText(file);
                  }}
                />
              </div>
            </div>
          </section>
        )}
      </main>
      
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
function ChannelElectronicFee({ channel, value, onChange }: {
  channel: ShippingChannel;
  value: ShippingChannel["electronicFee"];
  onChange: (value: ShippingChannel["electronicFee"]) => void;
}) {
  const confirmed = usesBackendShippingValue(channel);
  return (
    <details className="rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs">
      <summary className="cursor-pointer py-0.5 font-medium">当前渠道电子服务费</summary>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="min-w-0 space-y-1">
          <span className="block">计费方式 · {channel.name}</span>
          <select className="h-9 max-w-full rounded-md border border-input bg-card px-2"
            value={typeof value === "object" ? "fixed" : value ?? "auto"}
            onChange={(event) => {
              const mode = event.target.value;
              onChange(mode === "auto" ? undefined : mode === "fixed" ? { amountRUB: 0 }
                : mode === "official" ? "official" : mode === "included" ? "included" : "none");
            }}>
            <option value="auto">{confirmed ? "按渠道规则自动核算" : "按渠道规则（电子费待确认）"}</option>
            <option value="official">按 2%（每票 ₽15–200）</option>
            <option value="included">已含在运输报价</option>
            <option value="none">不适用电子服务费</option>
            <option value="fixed">手填每票电子费</option>
          </select>
        </label>
        {typeof value === "object" && (
          <label className="space-y-1">
            <span className="block">每票电子费（₽）</span>
            <input type="number" min="0" step="0.01" className="h-9 w-28 rounded-md border border-input bg-card px-2"
              value={value.amountRUB} onChange={(event) => onChange({ amountRUB: Math.max(0, event.target.valueAsNumber || 0) })} />
          </label>
        )}
      </div>
    </details>
  );
}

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
        role="dialog" aria-modal="true" aria-label="多件装参数确认"
        className="mx-2 max-h-[calc(100dvh-1rem)] w-[480px] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-card text-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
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
            多件装先按整票货值、外箱和重量选择渠道，再分摊运费与进口税费。
          </p>

          {/* 多件装数量 */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700">多件装数量</label>
            <input
              type="number"
              autoFocus
              min={1}
              max={100}
              step={1}
              value={initialInput.multiItemCount}
              onChange={(e) => onFormChange({ ...initialInput, multiItemCount: Math.max(1, parseInt(e.target.value) || 1) })}
              className="h-8 w-full rounded-md border border-slate-200 px-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([["length", "整箱长（cm）"], ["width", "整箱宽（cm）"], ["height", "整箱高（cm）"], ["weight", "整箱重（g）"]] as const).map(([key, label]) => (
              <label className="space-y-1 text-xs" key={key}>
                <span>{label}</span>
                <input type="number" min="0.01" step="0.01" value={initialInput.multiItemParcel?.[key] ?? ""}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm"
                  onChange={(event) => {
                    const value = event.target.valueAsNumber;
                    onFormChange({ ...initialInput, multiItemParcel: { ...initialInput.multiItemParcel, [key]: Number.isFinite(value) && value > 0 ? value : undefined } });
                  }} />
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">优先使用已填的整箱尺寸和重量。缺少的边长按单件短边叠放估算，重量按件数估算。</p>
          {(initialInput.importVat?.dutyMode === "manual" || initialInput.importVat?.customsDutyRMB !== undefined) && (
            <label className="block space-y-1 text-xs">
              <span>整票手填关税（¥，免税填 0）</span>
              <input type="number" min="0" step="0.01" className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm"
                value={initialInput.multiItemParcel?.customsDutyRMB ?? ""}
                onChange={(event) => {
                  const value = event.target.valueAsNumber;
                  onFormChange({ ...initialInput, multiItemParcel: { ...initialInput.multiItemParcel, customsDutyRMB: Number.isFinite(value) && value >= 0 ? value : undefined } });
                }} />
            </label>
          )}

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
                value={initialInput.purchaseCostMissing ? "" : initialInput.purchaseCost}
                onChange={(e) => {
                  const price = e.currentTarget.valueAsNumber;
                  const missing = !Number.isFinite(price) || price < 0;
                  onFormChange({ ...initialInput, purchaseCost: missing ? 0 : price, purchaseCostMissing: missing });
                }}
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
