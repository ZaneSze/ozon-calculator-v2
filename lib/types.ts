import type { ValueLimitCurrency } from "./currency";
import type { PricingSettings } from "./ozon-pricing";
import type { ImportCustomsBreakdown, ImportVatSettings } from "./import-vat";
import type { AfterSalesEstimate, AfterSalesSettings } from "./after-sales";
import type { ExchangeRateMode, ExchangeRates } from "./exchange-rates";
import type { OfficialRateOrigin } from "./official-rate-types";
import type { ListingFeeSettings } from "./listing-fees";
import type { CustomsExchangeRates } from "./customs-exchange-rates";

export type FulfillmentMode = "RFBS" | "FBP";
export type LogisticsMode = "thirdParty" | "OGL";

// 佣金阶梯定义
export interface CommissionTier {
  min: number; // 最小金额（RUB）
  max: number; // 最大金额（RUB）
  rate: number; // 佣金率（百分比）
}

// 类目佣金配置
export interface CategoryCommission {
  primaryCategory: string;
  secondaryCategory: string;
  tertiaryCategory?: string;
  categoryPath?: string[];
  tiers: CommissionTier[]; // 通常有3个阶梯
  modeTiers?: Partial<Record<FulfillmentMode, CommissionTier[]>>;
  sourceMeta?: {
    sheetName?: string;
    rowNumber?: number;
    marketplaceCategory?: string;
    descriptiveCategory?: string;
    descriptiveType?: string;
    brand?: string;
    rfbsRates?: number[];
    fbpRates?: number[];
  };
}

// 物流渠道定义
export interface ShippingChannel {
  logisticsMode?: LogisticsMode;   // 旧数据未标记时按第三方物流处理
  sourceSheet?: string;
  rateImportFileName?: string;
  officialRateOrigin?: OfficialRateOrigin;
  electronicFee?: "official" | "included" | "none" | { amountRUB: number };
  id: string;
  name: string;                    // 配送方式名称
  thirdParty: string;              // 第三方物流 (RETS, ZTO, GUOO, etc.)
  serviceTier: string;             // 评分组 (Extra Small, Small, Big, etc.)
  serviceLevel: string;            // 服务等级 (Economy, Express, Standard, etc.)
  fixFee: number;                  // 固定费 (RMB)
  varFeePerGram: number;           // 每克变动费 (RMB/g)
  pricePerKg: number;              // 每公斤参考价 (RMB) = fixFee + varFeePerGram * 1000 (⚠️ 仅供参考，实际运费由 fixFee + varFeePerGram * 计费重 计算)
  pricePerCubic: number;           // 每立方价格 (RMB)
  minWeight: number;               // 最小重量限制 (g)
  maxWeight: number;               // 最大重量限制 (g)
  maxLength: number;               // 最大长度限制 (cm) - 长边
  maxWidth: number;                // 最大宽度限制 (cm)
  maxHeight: number;               // 最大高度限制 (cm)
  maxSumDimension: number;         // 边长总和限制 (cm)
  deliveryTimeMin: number;         // 最短时效 (天)
  deliveryTimeMax: number;         // 最长时效 (天)
  deliveryTime: number;            // 预计平均时效 (天) = (min+max)/2
  maxValueRUB?: number;            // 最大货值限制 (RUB)
  minValueRUB?: number;             // 最小货值限制 (RUB) - 评分组货值区间下限
  maxValue?: number;               // 最大货值限制 (RMB)
  minValue?: number;               // 最小货值限制 (RMB)
  billingType: string;             // 计费类型 (实际重量/体积重量)
  volumetricDivisor: number;       // 体积重量除数 (如 5000, 6000 等, 0 表示不适用)
  ozonRating: number;              // Ozon评级
  batteryAllowed: boolean;         // 是否允许电池
  liquidAllowed: boolean;          // 是否允许液体
}

// 物流拦截原因类型
export interface ShippingInterceptionReason {
  dimension: "货值" | "实重" | "边长" | "尺寸总和" | "体积重" | "电池" | "液体";
  code: string;
  message: string;
  details?: string;
}

// 不可用的物流渠道（含拦截原因）
export interface UnavailableShippingChannel extends ShippingChannel {
  reason: string;                  // 拦截原因（多维度用分号分隔）
  interceptionReasons: ShippingInterceptionReason[];
}

// 输入参数
export interface CalculationInput {
  logisticsMode?: LogisticsMode;
  logisticsFeeOverrides?: Record<string, ShippingChannel["electronicFee"]>;
  // 商品参数
  primaryCategory: string;
  secondaryCategory: string;
  tertiaryCategory?: string;
  length: number; // cm
  width: number; // cm
  height: number; // cm
  weight: number; // g
  hasBattery: boolean; // 🔹 是否带电
  hasLiquid: boolean; // 🔹 是否带液体
  designatedProviders: string[]; // 🔹 指定物流商数组，为空表示全部
  
  // 成本参数
  purchaseCost: number; // RMB
  purchaseCostMissing?: boolean; // 清空采购价后等待输入；显式 0 表示已知零成本
  domesticShipping: number; // RMB
  packagingFee: number; // RMB
  listingFees?: ListingFeeSettings & {
    manualCommissionPercent?: number;
    fbpHandlingRMB?: number;
    fbpInboundRMB?: number;
    fbpStorageRMB?: number;
    fbpStorageDays?: number;
    cpcCostPerOrderRMB?: number;
    advertisingOrderSharePercent?: number;
    cpaAttributedSharePercent?: number;
  };
  
  // 退货参数
  returnRate: number; // 百分比
  returnHandling: 'destroy' | 'resell' | 'productOnly'; // 处理方式
  afterSales?: AfterSalesSettings;
  
  // 广告参数
  cpaEnabled: boolean;
  cpaRate: number; // 百分比
  cpcEnabled: boolean;
  cpcBillingMode: "bidCvr" | "salesPercent"; // CPC 计费方式
  cpcBid: number; // RUB
  cpcConversionRate: number; // 百分比
  cpcSalesPercent: number; // 按销售额目标百分比计费
  starPlanEnabled: boolean; // 星星计划：信用卡分期/积分购买支持
  starPlanRate: number; // 星星计划平台扣点百分比
  ozonPremiumEnabled: boolean; // Ozon Premium 订阅扣点
  ozonPremiumRate: number; // Ozon Premium 平台扣点百分比
  
  // 定价参数
  targetPriceRMB: number; // RMB (用户以人民币思维输入售价)
  pricingTargetMargin?: number; // 智能推荐使用的目标利润率
  pricingSettings?: PricingSettings; // 兼容未保存价格系数的历史配置
  promotionDiscount: number; // 百分比
  
  // 全局设置
  exchangeRate: number; // 计算使用的汇率：1 CNY = X RUB
  quoteExchangeRate?: number; // 原始报价汇率。回款模拟时仍用它核验人民币货值
  customsReferenceRates?: CustomsExchangeRates;
  exchangeRateMode?: ExchangeRateMode;
  manualExchangeRates?: ExchangeRates;
  withdrawalFee: number; // 百分比
  paymentFee: number; // 支付手续费百分比
  exchangeRateBuffer: number; // 汇率安全缓冲百分比（默认0，用于规避结汇风险）
  valueLimitCurrency: ValueLimitCurrency; // 物流货值限制口径
  fulfillmentMode: FulfillmentMode; // 经营模式：RFBS/FBP
  
// 经营模拟
  rivalPrice?: number; // 竞品售价
  rivalCurrency?: 'RMB' | 'RUB'; // 竞品售价货币模式
  profitWarningThreshold?: number | null; // 利润率预警阈值
  multiItemCount: number; // 单单购买数量，默认1
  multiItemParcel?: { length?: number; width?: number; height?: number; weight?: number; customsDutyRMB?: number };
  
  // 税务设置（⚠️ 暂未实现计算逻辑，仅预留字段）
  importVat?: ImportVatSettings; // Ozon Global 进口增值税场景
  taxEnabled: boolean; // 是否开启其他税务模拟
  vatRate: number; // 增值税率 (%)
  corporateTaxRate: number; // 企业所得税率 (%)
  businessTaxRMB?: number; // 每件自填营业税费，填写时覆盖模拟国内 VAT
}

// 计算结果
export interface CalculationResult {
  // 核心KPI
  netProfit: number; // RMB
  roi: number; // 百分比
  profitMargin: number; // 百分比
  commissionRate: number; // 当前生效佣金率（百分比），如 12、15、18
  
  // 成本分解
  costs: {
    purchase: number;
    domesticShipping: number;
    packaging: number;
    fbpWarehouse?: number;
    internationalShipping: number;
    oglServiceFee?: number; // OGL物流平台电子服务费，人民币
    importVat?: number; // Ozon 代扣进口增值税，人民币
    importDuty?: number; // 仅卖家承担的关税计入成本
    commission: number;
    cpaCost: number;
    cpcCost: number;
    returnCost: number;
    withdrawalFee: number;
    paymentFee: number;
    starPlanFee: number;
    ozonPremiumFee: number;
    total: number;
  };

  // 资金流向与平台结算回款拆解
  settlement?: {
    grossRevenue: number;
    platformDeductions: number;
    platformPayout: number;
    withdrawalFee: number;
    netPayout: number;
    sellerSelfPaid: number;
    platformReturnLoss: number;
    domesticReturnLoss: number;
  };

  // 税务模拟（仅在 taxEnabled 开启时影响税后展示，不改变默认净利口径）
  taxes?: {
    enabled: boolean;
    vatRate: number;
    corporateTaxRate: number;
    outputVat: number;
    inputVatCredit: number;
    vatPayable: number;
    corporateTax: number;
    preTaxNetProfit: number;
    afterTaxNetProfit: number;
    afterTaxProfitMargin: number;
  };
  
  // 定价策略
  pricingStrategies: {
    breakEven: number; // RMB
    lowProfit: number; // RMB
    mediumProfit: number; // RMB
    highProfit: number; // RMB
  };
  
  // 物流推荐
  recommendedShipping: ShippingChannel | null;
  importCustoms?: ImportCustomsBreakdown;
  afterSales?: AfterSalesEstimate;
  afterSalesIssue?: string | null;
  shippingAlternatives: ShippingChannel[];
  
  // 警告和提示
  warnings: string[];
  suggestions: string[];
  
  // 体积重信息
  volumetricWeight: number;
  chargeableWeight: number;
  isVolumetric: boolean;
  
  // 广告风控
  adRiskControl?: {
    breakEvenACOS: number; // 保本 ACOS (%)
    currentACOS: number; // 当前 ACOS (%)
    isOverBudget: boolean; // 是否超预算（广告费超过毛利）
    cvrSensitivity?: { // CVR 灵敏度
      costReduction: number; // 成本下降 (RMB)
      profitIncreasePercent: number; // 利润提升 (%)
      currentCost: number; // 当前成本
      newCost: number; // 新成本
    };
  };
  
  // 智能提醒
  smartAdvisor?: {
    commissionTierBoundary?: { // 佣金跳档提醒
      isNearBoundary: boolean;
      suggestion?: string;
      lowerPriceRUB?: number;
      profitIncrease?: number;
    };
    shippingWeightBoundary?: { // 物流阶梯提醒
      isNearBoundary: boolean;
      suggestion?: string;
      weightToReduce?: number;
      costSaving?: number;
    };
  };
}

export interface ImportSummary {
  type: "commission" | "shipping";
  officialRateOrigin?: OfficialRateOrigin;
  rows: number;
  channels?: number;
  shippingModes?: LogisticsMode[];
  shippingSheets?: string[];
  categories?: number;
  commissionTierMapped?: number;
  commissionSheetName?: string;
  commissionModeMapped?: Partial<Record<FulfillmentMode, number>>;
  valueRMBMapped?: number;
  valueRUBMapped?: number;
  deliveryTimeMapped?: number;
  volumetricMapped?: number;
  deliveryDateCorrections?: number;
  warnings?: string[];
}
