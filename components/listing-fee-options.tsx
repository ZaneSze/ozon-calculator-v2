import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { calculateOzonPricing } from "@/lib/ozon-pricing";
import type { CalculationInput } from "@/lib/types";

type Fees = NonNullable<CalculationInput["listingFees"]>;
type NumericFee = Exclude<keyof Fees, "commissionRule">;

export function ListingFeeOptions({ input, onChange }: {
  input: CalculationInput;
  onChange: (fees: Fees) => void;
}) {
  const fees = input.listingFees ?? {};
  const price = calculateOzonPricing(input.targetPriceRMB, input.exchangeRate, input.pricingSettings);
  const patch = (values: Partial<Fees>) => onChange({ ...fees, ...values });
  const number = (field: NumericFee, name: string, max?: number, step = 0.01) => (
    <div className="min-w-0 space-y-1">
      <Label className="text-xs" htmlFor={`listing-fee-${field}`}>{name}</Label>
      <Input id={`listing-fee-${field}`} type="number" min={field === "backendPriceRMB" ? .01 : 0} max={max} step={step}
        value={fees[field] ?? ""} className="h-9 tabular-nums"
        onChange={(event) => {
          const value = event.target.valueAsNumber;
          patch({ [field]: Number.isFinite(value) ? Math.max(0, Math.min(max ?? Infinity, value)) : undefined });
        }} />
    </div>
  );
  return (
    <details className="rounded-md border border-border bg-secondary px-2.5 py-2 text-xs">
      <summary className="cursor-pointer py-1 font-semibold">佣金、仓库与广告计费参数</summary>
      <div className="mt-2 space-y-3">
        <div className="grid grid-cols-2 items-end gap-2">
          {number("backendPriceRMB", "后台最高价格（¥）")}
          <Button type="button" variant="outline" size="sm" className="h-9 px-1.5 text-xs" disabled={!price.isValid}
            onClick={() => patch({ backendPriceRMB: price.highestPriceRMB })}>采用推导最高价</Button>
        </div>
        <p className="text-muted-foreground">已填写的最高价在售价反推时保持固定，用于佣金及适用物流的货值。留空时按目标售价估算。</p>
        <div className="grid grid-cols-2 gap-2">
          {number("manualCommissionPercent", "自填类目费率（%，选填）", 100)}
          {number("commissionModifierPercent", "已确认费率修正（百分点）", 100)}
        </div>
        <label className="flex min-h-8 cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-4 accent-primary" checked={fees.commissionRule === "loyalty-points"}
            onChange={(event) => patch({ commissionRule: event.target.checked ? "loyalty-points" : "standard" })} />
          应用积分促销佣金公式
        </label>
        {fees.commissionRule === "loyalty-points" && number("loyaltyPayoutRMB", "佣金公式内的忠诚度补偿（¥）")}
        {fees.commissionRule === "loyalty-points" && <p className="text-muted-foreground">用于调整佣金。未确认已结算给卖家的补偿暂按无额外收入测算。</p>}
        {input.fulfillmentMode === "FBP" && (
          <div className="space-y-2 border-t border-border pt-2">
            <p className="font-medium">FBP 单件费用</p>
            <div className="grid grid-cols-2 gap-2">
              {number("fbpInboundRMB", "入仓分摊（¥）")}
              {number("fbpHandlingRMB", "处理／贴标（¥）")}
              {number("fbpStorageRMB", "已知仓储费（¥）")}
              {number("fbpStorageDays", "适用人民币费率的存放天数", undefined, 1)}
            </div>
            <p className="text-muted-foreground">已知仓储费优先。使用天数估算时，按公开人民币合作仓规则和商品包装体积计算。</p>
            <a className="text-primary underline underline-offset-2" href="https://global-help.ozonru.cn/zh/commissions/ozon-fees/fbp-rates/"
              target="_blank" rel="noreferrer">查看适用仓库和仓储费率</a>
          </div>
        )}
        {(input.cpcEnabled || input.cpaEnabled) && (
          <div className="grid grid-cols-2 gap-2 border-t border-border pt-2">
            {input.cpcEnabled && number("cpcCostPerOrderRMB", "CPC 按全部下单分摊（¥，选填）")}
            {input.cpcEnabled && number("advertisingOrderSharePercent", "CPC 订单占比（%）", 100)}
            {input.cpaEnabled && number("cpaAttributedSharePercent", "按单付费归因占比（%）", 100)}
          </div>
        )}
      </div>
    </details>
  );
}
