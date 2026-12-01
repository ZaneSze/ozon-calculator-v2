import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PricingOption, PricingRecommendations } from "@/lib/pricing-recommendations";

export const PRICING_RECOMMENDATION_ID = "smart-pricing-recommendation";

const yuan = (value: number) => `¥${value.toFixed(2)}`;
const percent = (value: number) => `${value.toFixed(2)}%`;

function sameOption(first: PricingOption | null, second: PricingOption | null) {
  return Boolean(first && second && first.channelId === second.channelId && Math.abs(first.priceRMB - second.priceRMB) < 0.005);
}

function PriceResult({ option }: { option: PricingOption }) {
  return (
    <>
      <p className="break-words font-medium text-foreground">{option.channelName}</p>
      <p className="mt-1 tabular-nums">
        物流 {yuan(option.shippingFee)} · 净利 {yuan(option.netProfit)} · 利润率 {percent(option.profitMargin)}
      </p>
      {option.oglServiceFee > 0 && (
        <p className="mt-0.5 tabular-nums text-muted-foreground">
          运输 {yuan(option.transportFee)} + OGL 电子服务费 {yuan(option.oglServiceFee)}
        </p>
      )}
    </>
  );
}

export function PricingRecommendationPanel({ recommendations, emptyMessage, onApply }: {
  recommendations: PricingRecommendations | null;
  emptyMessage: string;
  onApply: (priceRMB: number, channelId: string) => void;
}) {
  const { boundary, current, recommended, keepLowerTier, higherTierTarget, targetMargin, pendingTax } = recommendations ?? {};
  const options: { label: string; option: PricingOption }[] = [];
  if (recommended) options.push({ label: sameOption(recommended, keepLowerTier ?? null) ? "最低达标价 · 保留低运费档" : "最低达标价", option: recommended });
  if (keepLowerTier && !sameOption(keepLowerTier, recommended ?? null)) options.push({
    label: keepLowerTier.meetsTarget ? "保留低运费档" : "低运费档上限 · 低于目标", option: keepLowerTier,
  });
  if (higherTierTarget && !sameOption(higherTierTarget, recommended ?? null) && !sameOption(higherTierTarget, keepLowerTier ?? null)) {
    options.push({ label: "跳档后达标价", option: higherTierTarget });
  }

  return (
    <Card id={PRICING_RECOMMENDATION_ID} tabIndex={-1} className="scroll-mt-24 border-primary/30">
      <CardHeader className="px-4 py-3">
        <CardTitle className="text-base font-bold">智能定价推荐</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 pb-4 text-xs">
        {!recommendations ? <p className="text-muted-foreground">{emptyMessage}</p> : (
          <>
            <p className="text-muted-foreground">
              目标利润率 <strong className="text-foreground">{percent(targetMargin ?? 20)}</strong>
              {current && <> · 当前售价 <strong className="text-foreground">{yuan(current.priceRMB)}</strong> · 净利 {yuan(current.netProfit)} · 利润率 <strong className="text-foreground">{percent(current.profitMargin)}</strong></>}
              。采纳后才更新售价和计算物流。
            </p>
            {pendingTax ? <p className="rounded-md bg-amber-50 p-2 text-amber-900">进口增值税待估。请补齐欧元汇率或手动选择计税货值，再比较报价。</p> : (
              <>
                {boundary && (
                  <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-950">
                    <p className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle aria-hidden="true" className="mt-px h-4 w-4 shrink-0" />
                      <span>物流跳档 · 售价增加 {yuan(boundary.priceIncrease)}，物流增加 {yuan(boundary.shippingIncrease)}
                        {boundary.netProfitChange < -0.005 ? `，净利反降 ${yuan(-boundary.netProfitChange)}` : ""}
                      </span>
                    </p>
                    {boundary.priceIncrease > 0.0100001 && <p>这两个报价之间没有符合当前筛选条件的物流渠道。</p>}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <p className="font-semibold tabular-nums">跳档前 {yuan(boundary.before.priceRMB)}</p>
                        <PriceResult option={boundary.before} />
                      </div>
                      <div>
                        <p className="font-semibold tabular-nums">跳档后 {yuan(boundary.after.priceRMB)}</p>
                        <PriceResult option={boundary.after} />
                      </div>
                    </div>
                  </div>
                )}
                {!recommended && <p className="rounded-md bg-secondary p-2 text-foreground">当前筛选范围内没有达到目标利润率的报价。</p>}
                {options.length > 0 && (
                  <ul className="space-y-1.5">
                    {options.map(({ label, option }) => {
                      const active = sameOption(option, current ?? null);
                      return (
                        <li key={label} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary px-2.5 py-2">
                          <div className="min-w-0">
                            <p className="mb-0.5 font-semibold tabular-nums">{label} <b className="ml-1 text-primary">{yuan(option.priceRMB)}</b> <span className="font-normal text-muted-foreground">≈ {option.priceRUB.toFixed(2)} ₽</span></p>
                            <PriceResult option={option} />
                          </div>
                          <Button type="button" size="xs" variant={option.meetsTarget ? "default" : "outline"} disabled={active}
                            aria-label={active ? undefined : `采纳${label} ${yuan(option.priceRMB)}`} onClick={() => onApply(option.priceRMB, option.channelId)}>
                            {active ? "当前方案" : "采纳"}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
