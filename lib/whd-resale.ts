import { normalizeRubPerCny } from "./currency";

export const WHD_RETURNS_RULES_URL = "https://global-help.ozonru.cn/zh/commissions/ozon-fees/returns-expenses?region=CHN";
export const WHD_COMMISSION_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/global-education/ru/commissions/ozon-fees/comissions/China_WHD_06_05_2026_1777031658.xlsx";
export const WHD_LOGISTICS_TABLE_URL = "https://cdn.ozone.ru/s3/ozon-disk-api/Partner_Delivery/Logistics_06_04_2026_1774594690.xlsx";
export const WHD_RESALE_VAT_RATE = 22;
export const WHD_OZON_DELIVERY_RUB = 25;

export interface WhdResaleSettings {
  resaleRate?: number;
  salePriceRUB?: number;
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

function validAmount(value?: number) {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

export function getWhdResaleRate(settings?: WhdResaleSettings) {
  // 旧版已填的二次成交价代表成功再售；新设置在界面中显式填 0%。
  return settings?.resaleRate ?? ((settings?.salePriceRUB ?? 0) > 0 ? 100 : 0);
}

export function estimateWhdDisposalRUB(itemWeightGrams?: number) {
  if (!itemWeightGrams || !Number.isFinite(itemWeightGrams) || itemWeightGrams < 0) return undefined;
  return Math.min(125, Math.max(1, itemWeightGrams / 1000) * 25);
}

export function getWhdResaleIssue(settings: WhdResaleSettings = {}, itemWeightGrams?: number): string | null {
  const resaleRate = getWhdResaleRate(settings);
  if (!validAmount(resaleRate) || resaleRate > 100) return "WHD 成功再售率须介于 0% 和 100%";
  if (!validAmount(settings.reverseLogisticsRUB)) return "请填写 WHD 逆向入仓费，无扣费时填 0";
  if (resaleRate < 100) {
    if (settings.unsoldStorageRUB !== undefined && !validAmount(settings.unsoldStorageRUB)) return "未售出仓储费不能为负";
    if (settings.disposalRUB !== undefined && !validAmount(settings.disposalRUB)) return "销毁费不能为负";
    if (settings.disposalRUB === undefined && estimateWhdDisposalRUB(itemWeightGrams) === undefined) {
      return "请填写商品实重或未售出销毁费，无销毁扣费时填 0";
    }
  }
  if (resaleRate === 0) return null;
  if (!validAmount(settings.salePriceRUB) || settings.salePriceRUB === 0) return "请填写大于 0 的二次成交价";
  if (!validAmount(settings.commissionRUB)) return "请填写 WHD 销售佣金金额，无扣费时填 0";
  if (!validAmount(settings.resaleLogisticsRUB)) return "请填写 WHD 转售物流费，无扣费时填 0";
  if (settings.pickup !== "ozon" && settings.pickup !== "partner") return "请选择配送至取货点的执行方";
  if (settings.pickup === "partner" && !validAmount(settings.partnerPickupRUB)) return "请填写合作伙伴配送扣款，无扣费时填 0";
  if (settings.storageRUB !== undefined && !validAmount(settings.storageRUB)) return "仓储费不能为负";
  if (settings.nonstandard && (!validAmount(settings.sellerPriceRUB) || settings.sellerPriceRUB === 0)) return "请填写用于非标准商品处理计费的后台商品价";
  return null;
}

/** 逆向入仓属于两个分支的共同成本，按每件只计一次。 */
export function calculateWhdResale(settings: WhdResaleSettings | undefined, rubPerCny: number, itemWeightGrams?: number) {
  if (!settings || getWhdResaleIssue(settings, itemWeightGrams)) return undefined;
  const resaleRate = getWhdResaleRate(settings);
  const soldShare = resaleRate / 100;
  const salePriceRUB = soldShare ? settings.salePriceRUB ?? 0 : 0;
  const vatRUB = salePriceRUB * (WHD_RESALE_VAT_RATE / (100 + WHD_RESALE_VAT_RATE));
  const commissionRUB = soldShare ? settings.commissionRUB ?? 0 : 0;
  const reverseLogisticsRUB = settings.reverseLogisticsRUB ?? 0;
  const resaleLogisticsRUB = soldShare ? settings.resaleLogisticsRUB ?? 0 : 0;
  const pickupRUB = soldShare ? (settings.pickup === "ozon" ? WHD_OZON_DELIVERY_RUB : settings.partnerPickupRUB ?? 0) : 0;
  const storageRUB = soldShare ? settings.storageRUB ?? 0 : 0;
  const nonstandardRUB = soldShare && settings.nonstandard ? Math.min((settings.sellerPriceRUB ?? 0) * 0.03, 280) : 0;
  const unsoldStorageRUB = soldShare < 1 ? settings.unsoldStorageRUB ?? 0 : 0;
  const disposalRUB = soldShare < 1 ? settings.disposalRUB ?? estimateWhdDisposalRUB(itemWeightGrams) ?? 0 : 0;
  const soldNetRecoveryRUB = salePriceRUB - vatRUB - commissionRUB - reverseLogisticsRUB - resaleLogisticsRUB - pickupRUB - storageRUB - nonstandardRUB;
  const unsoldNetRecoveryRUB = -reverseLogisticsRUB - unsoldStorageRUB - disposalRUB;
  const netRecoveryRUB = soldShare * soldNetRecoveryRUB + (1 - soldShare) * unsoldNetRecoveryRUB;
  const netRecoveryRMB = netRecoveryRUB / normalizeRubPerCny(rubPerCny);
  return { resaleRate, salePriceRUB, vatRUB, commissionRUB, reverseLogisticsRUB, resaleLogisticsRUB, pickupRUB, storageRUB, nonstandardRUB,
    unsoldStorageRUB, disposalRUB, soldNetRecoveryRUB, unsoldNetRecoveryRUB, netRecoveryRUB, netRecoveryRMB };
}
