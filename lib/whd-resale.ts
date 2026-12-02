import { compareCurrencyAmount, normalizeRubPerCny } from "./currency";
import { getWhdDiscount, WHD_DISCOUNTS, type WhdMarkdown } from "./whd-markdown";

export const WHD_RETURNS_RULES_URL = "https://global-help.ozonru.cn/zh/commissions/ozon-fees/returns-expenses?region=CHN";
export const WHD_COMMISSION_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/global-education/ru/commissions/ozon-fees/comissions/China_WHD_06_05_2026_1777031658.xlsx";
export const WHD_LOGISTICS_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/Partner_Delivery/Logistics_06_04_2026_1774594690.xlsx";
export const WHD_FREE_STORAGE_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/Partner_Delivery/terms_of_placement_01_03_2026_1773823956.xlsx";
export const WHD_NONSTANDARD_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/global-education/zh/commissions/ozon-fees/returns-expenses/non_standard_items_CHN_1779443737.xlsx";
export const WHD_RESALE_VAT_RATE = 22;
export const WHD_OZON_DELIVERY_RUB = 25;
export const WHD_PARTNER_DELIVERY_CAP_BEFORE_VAT_RUB = 25;
export const WHD_MAX_STORAGE_DAYS = 120;
export const WHD_STORAGE_RATES_RUB = [
  { id: "regular", label: "普通商品", rate: 2.5 },
  { id: "oversize", label: "超大货物", rate: 0.1 },
  { id: "flammable", label: "易燃商品", rate: 0.6 },
  { id: "tire", label: "轮胎仓库商品", rate: 0.14 },
] as const;

// Ozon WHD 通用含税物流工作表。合并连续同价档，按最大体积查价。费率生效于 2026-05-06。
const WHD_GENERAL_LOGISTICS_RUB = [
  [0.2, 56], [0.4, 63], [1, 67], [1.25, 71], [3, 74], [4, 78],
  [6, 89], [8, 99], [10, 100], [13, 102], [14, 106], [15, 111],
  [17, 119], [20, 131], [25, 143], [30, 162], [35, 177], [40, 195],
  [45, 209], [50, 228], [60, 244], [70, 279], [80, 299], [90, 344],
  [100, 371], [125, 436], [150, 503], [175, 578], [200, 692],
  [400, 1026], [600, 1457], [800, 1891], [Infinity, 2232],
] as const;

export function getWhdEstimateVolumeLiters(length: number, width: number, height: number) {
  if (![length, width, height].every((value) => Number.isFinite(value) && value > 0)) return undefined;
  const liters = length * width * height / 1000;
  return Number.isFinite(liters) && liters > 0 ? liters : undefined;
}

/** 只预选类目路径中唯一同名的官方折扣组，同时匹配多个组时留给用户选择。 */
export function matchWhdMarkdownCategory(...categoryPath: (string | undefined)[]) {
  const names = new Set(categoryPath.map((name) => name?.trim()).filter((name): name is string =>
    Boolean(name && Object.hasOwn(WHD_DISCOUNTS, name))));
  return names.size === 1 ? Array.from(names)[0] : undefined;
}

export function estimateWhdGeneralLogisticsRUB(liters?: number) {
  if (liters === undefined || !Number.isFinite(liters) || liters <= 0) return undefined;
  return WHD_GENERAL_LOGISTICS_RUB.find(([upper]) => compareCurrencyAmount(liters, upper) <= 0)?.[1];
}

export function estimateWhdStorageRUB(liters: number | undefined, rate: number, freeDays: number | undefined, storedDays: number | undefined) {
  if (liters === undefined || !Number.isFinite(liters) || liters <= 0 || !validAmount(rate)) return undefined;
  if (!validAmount(freeDays) || !validAmount(storedDays) || !Number.isInteger(freeDays) || !Number.isInteger(storedDays)
    || storedDays > WHD_MAX_STORAGE_DAYS) return undefined;
  return liters * rate * Math.max(0, storedDays - freeDays);
}

export interface WhdResaleSettings {
  resaleRate?: number;
  /** 新建测算默认启用。手填的实际线路费用优先，未填写时按单件包装体积查通用费率。 */
  autoLogistics?: boolean;
  salePriceRUB?: number;
  markdown?: WhdMarkdown;
  commissionRUB?: number;
  reverseLogisticsRUB?: number;
  resaleLogisticsRUB?: number;
  pickup?: "ozon" | "partner";
  partnerPickupRUB?: number;
  storageRUB?: number;
  unsoldStorageRUB?: number;
  disposalRUB?: number;
  nonstandard?: boolean;
  sellerPriceRUB?: number;
}

export const DEFAULT_WHD_SETTINGS: WhdResaleSettings = { resaleRate: 0, autoLogistics: true };

export function resolveWhdLogisticsRUB(settings: WhdResaleSettings, field: "reverseLogisticsRUB" | "resaleLogisticsRUB", itemVolumeLiters?: number) {
  return settings[field] ?? (settings.autoLogistics === true ? estimateWhdGeneralLogisticsRUB(itemVolumeLiters) : undefined);
}

function validAmount(value?: number): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

export function getWhdResaleRate(settings?: WhdResaleSettings) {
  // 旧版已填的二次成交价代表成功再售；新设置在界面中显式填 0%。
  return settings?.resaleRate ?? ((settings?.salePriceRUB ?? 0) > 0 ? 100 : 0);
}

export function estimateWhdDisposalRUB(itemWeightGrams?: number, special = false) {
  if (!itemWeightGrams || !Number.isFinite(itemWeightGrams) || itemWeightGrams < 0) return undefined;
  const rate = special ? 75 : 25;
  return Math.min(rate * 5, Math.max(1, itemWeightGrams / 1000) * rate);
}

export function getWhdResaleIssue(settings: WhdResaleSettings = {}, itemWeightGrams?: number, itemVolumeLiters?: number): string | null {
  const resaleRate = getWhdResaleRate(settings);
  if (!validAmount(resaleRate) || resaleRate > 100) return "WHD 成功再售率须介于 0% 和 100%";
  if (!validAmount(resolveWhdLogisticsRUB(settings, "reverseLogisticsRUB", itemVolumeLiters))) {
    return settings.autoLogistics ? "请补全单件包装尺寸或手填 WHD 逆向入仓费，无扣费时填 0" : "请填写 WHD 逆向入仓费，无扣费时填 0";
  }
  if (resaleRate < 100) {
    if (settings.unsoldStorageRUB !== undefined && !validAmount(settings.unsoldStorageRUB)) return "未售出仓储费不能为负";
    if (settings.disposalRUB !== undefined && !validAmount(settings.disposalRUB)) return "销毁费不能为负";
    if (settings.disposalRUB === undefined && estimateWhdDisposalRUB(itemWeightGrams) === undefined) {
      return "请填写商品实重或未售出销毁费，无销毁扣费时填 0";
    }
  }
  if (resaleRate === 0) return null;
  if (settings.markdown) {
    if (getWhdDiscount(settings.markdown) === undefined) return "请确认 WHD 减价类目和成色";
  } else if (!validAmount(settings.salePriceRUB) || settings.salePriceRUB === 0) return "请填写大于 0 的二次成交价";
  if (!validAmount(settings.commissionRUB)) return "请填写 WHD 销售佣金金额，无扣费时填 0";
  if (!validAmount(resolveWhdLogisticsRUB(settings, "resaleLogisticsRUB", itemVolumeLiters))) {
    return settings.autoLogistics ? "请补全单件包装尺寸或手填 WHD 转售物流费，无扣费时填 0" : "请填写 WHD 转售物流费，无扣费时填 0";
  }
  if (settings.pickup !== "ozon" && settings.pickup !== "partner") return "请选择配送至取货点的执行方";
  if (settings.pickup === "partner" && !validAmount(settings.partnerPickupRUB)) return "请填写合作伙伴配送扣款，无扣费时填 0";
  if (settings.storageRUB !== undefined && !validAmount(settings.storageRUB)) return "仓储费不能为负";
  if (settings.nonstandard && (!validAmount(settings.sellerPriceRUB) || settings.sellerPriceRUB === 0)) return "请填写用于非标准商品处理计费的后台商品价";
  return null;
}

/** 逆向入仓属于两个分支的共同成本，按每件只计一次。 */
export function calculateWhdResale(settings: WhdResaleSettings | undefined, rubPerCny: number, itemWeightGrams?: number, originalPriceRUB?: number, itemVolumeLiters?: number) {
  if (!settings || getWhdResaleIssue(settings, itemWeightGrams, itemVolumeLiters)) return undefined;
  const resaleRate = getWhdResaleRate(settings);
  const soldShare = resaleRate / 100;
  const discount = getWhdDiscount(settings.markdown);
  if (soldShare > 0 && discount !== undefined && !validAmount(originalPriceRUB)) return undefined;
  const salePriceRUB = soldShare ? (discount === undefined ? settings.salePriceRUB ?? 0 : (originalPriceRUB ?? 0) * (1 - discount / 100)) : 0;
  const vatRUB = salePriceRUB * (WHD_RESALE_VAT_RATE / (100 + WHD_RESALE_VAT_RATE));
  const commissionRUB = soldShare ? settings.commissionRUB ?? 0 : 0;
  const reverseLogisticsRUB = resolveWhdLogisticsRUB(settings, "reverseLogisticsRUB", itemVolumeLiters)!;
  const resaleLogisticsRUB = soldShare ? resolveWhdLogisticsRUB(settings, "resaleLogisticsRUB", itemVolumeLiters)! : 0;
  const pickupRUB = soldShare ? (settings.pickup === "ozon" ? WHD_OZON_DELIVERY_RUB : settings.partnerPickupRUB ?? 0) : 0;
  const storageRUB = soldShare ? settings.storageRUB ?? 0 : 0;
  const nonstandardRUB = soldShare && settings.nonstandard ? Math.min((settings.sellerPriceRUB ?? 0) * 0.03, 280) : 0;
  const unsoldStorageRUB = soldShare < 1 ? settings.unsoldStorageRUB ?? 0 : 0;
  const disposalRUB = soldShare < 1 ? settings.disposalRUB ?? estimateWhdDisposalRUB(itemWeightGrams) ?? 0 : 0;
  const soldNetRecoveryRUB = salePriceRUB - vatRUB - commissionRUB - reverseLogisticsRUB - resaleLogisticsRUB - pickupRUB - storageRUB - nonstandardRUB;
  const unsoldNetRecoveryRUB = -reverseLogisticsRUB - unsoldStorageRUB - disposalRUB;
  const netRecoveryRUB = soldShare * soldNetRecoveryRUB + (1 - soldShare) * unsoldNetRecoveryRUB;
  const netRecoveryRMB = netRecoveryRUB / normalizeRubPerCny(rubPerCny);
  // 反推时再售收入随候选售价变化，只将扣完本地 VAT 的预计收入计入斜率。
  const recoveryRate = discount === undefined ? 0 : soldShare * (1 - discount / 100) / (1 + WHD_RESALE_VAT_RATE / 100);
  const fixedRecoveryRMB = discount === undefined ? netRecoveryRMB
    : (soldShare * (-commissionRUB - reverseLogisticsRUB - resaleLogisticsRUB - pickupRUB - storageRUB - nonstandardRUB)
      + (1 - soldShare) * unsoldNetRecoveryRUB) / normalizeRubPerCny(rubPerCny);
  return { resaleRate, salePriceRUB, vatRUB, commissionRUB, reverseLogisticsRUB, resaleLogisticsRUB, pickupRUB, storageRUB, nonstandardRUB, recoveryRate, fixedRecoveryRMB,
    unsoldStorageRUB, disposalRUB, soldNetRecoveryRUB, unsoldNetRecoveryRUB, netRecoveryRUB, netRecoveryRMB };
}
