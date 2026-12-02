import { AlertTriangle, Star } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PricingOption, PricingRecommendations } from "@/lib/pricing-recommendations";
import { explainPricingChoice, PRICING_PREFERENCES, type PricingCard, type PricingPreference } from "@/lib/pricing-option-summary";
import { getProfitTextClass } from "@/lib/profit-color";

export const PRICING_RECOMMENDATION_ID = "smart-pricing-recommendation";

const yuan = (value: number) => `¥${value.toFixed(2)}`;
const percent = (value: number) => `${value.toFixed(2)}%`;

function OptionTag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warning" }) {
  const colors = {
    neutral: "border-border bg-card text-foreground",
    good: "border-emerald-200 bg-profit-pos-soft text-profit-pos",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
  };
  return <span className={`rounded-md border px-1.5 py-0.5 font-medium tabular-nums ${colors[tone]}`}>{children}</span>;
}

function PriceResult({ option, showMargin = true }: { option: PricingOption; showMargin?: boolean }) {
  return (
    <>
      <p className="break-words font-medium text-foreground">{option.channelName}</p>
      <p className="mt-1 tabular-nums">
        物流 {yuan(option.shippingFee)} · 净利 <span className={`font-semibold ${getProfitTextClass(option.netProfit)}`}>{yuan(option.netProfit)}</span>
        {showMargin && <> · 利润率 <span className={`font-semibold ${getProfitTextClass(option.profitMargin)}`}>{percent(option.profitMargin)}</span></>}
      </p>
      {option.oglServiceFee > 0 && (
        <p className="mt-0.5 tabular-nums text-muted-foreground">
          运输 {yuan(option.transportFee)} + OGL 电子服务费 {yuan(option.oglServiceFee)}
        </p>
      )}
    </>
  );
}

export function PricingRecommendationPanel({ recommendations, options, preference, afterSalesAdjusted, onPreferenceChange, emptyMessage, onApply }: {
  recommendations: PricingRecommendations | null;
  options: PricingCard[];
  preference: PricingPreference;
  afterSalesAdjusted?: boolean;
  onPreferenceChange: (preference: PricingPreference) => void;
  emptyMessage: string;
  onApply: (priceRMB: number, channelId: string) => void;
}) {
  const { boundary, current, targetMargin, pendingTax } = recommendations ?? {};
  const reason = explainPricingChoice(preference, options);

  return (
    <Card id={PRICING_RECOMMENDATION_ID} tabIndex={-1} className="scroll-mt-24 border-primary/30">
      <CardHeader className="px-4 py-3">
        <CardTitle className="text-base font-bold">智能定价推荐</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 pb-4 text-xs">
        <div aria-label="定价推荐偏好" role="group" className="seg-tray flex flex-wrap gap-1">
          {(Object.keys(PRICING_PREFERENCES) as PricingPreference[]).map((key) => (
            <Button key={key} type="button" variant="segmented" size="xs" data-active={preference === key}
              aria-pressed={preference === key} onClick={() => onPreferenceChange(key)}>
              {PRICING_PREFERENCES[key].label}
            </Button>
          ))}
        </div>
        {!recommendations ? <p className="text-muted-foreground">{emptyMessage}</p> : (
          <>
            <p className="text-muted-foreground">
              {afterSalesAdjusted ? "售后调整目标利润率" : "目标利润率"} <strong className="text-foreground">{percent(targetMargin ?? 20)}</strong>
              {current && <> · 当前售价 <strong className="text-foreground">{yuan(current.priceRMB)}</strong> · 净利 {yuan(current.netProfit)} · 利润率 <strong className="text-foreground">{percent(current.profitMargin)}</strong></>}
              。采纳后才更新售价和计算物流。
            </p>
            <p className="text-muted-foreground">{PRICING_PREFERENCES[preference].rule}</p>
            {pendingTax ? <p className="rounded-md bg-amber-50 p-2 text-amber-900">进口税费待估。请先核对税费面板中的汇率和适用关税，再比较报价。</p> : (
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
                {!options.some((entry) => entry.recommended) && <p className="rounded-md bg-secondary p-2 text-foreground">当前筛选范围内没有达到目标利润率的报价。</p>}
                {options.length > 0 && (
                  <ul aria-label="可选定价方案" className="space-y-2">
                    {options.map(({ title, option, competitor, recommended, current: active, lowestPrice, lowestShipping, highestMargin }) => (
                      <li key={title} className={`rounded-md border px-2.5 py-2 ${recommended ? "border-primary ring-1 ring-inset ring-primary/25 bg-accent" : "border-border bg-secondary"}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1 basis-[12rem]">
                            <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold tabular-nums">
                              {recommended && <span className="inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-primary-foreground">
                                <Star aria-hidden="true" className="h-3 w-3" /> 推荐
                              </span>}
                              <span>{title}</span>
                              <b className="text-base leading-none text-primary">{yuan(option.priceRMB)}</b>
                              <span className="font-normal text-muted-foreground">≈ {option.priceRUB.toFixed(2)} ₽</span>
                            </div>
                            <div className="mb-1.5 flex flex-wrap gap-1">
                              <OptionTag tone={option.meetsTarget ? "good" : "warning"}>
                                利润率 {percent(option.profitMargin)} · {option.meetsTarget ? "达标" : "未达标"}
                              </OptionTag>
                              {competitor ? <OptionTag tone={competitor.position === "below" ? "good" : competitor.position === "above" ? "warning" : "neutral"}>
                                {competitor.position === "equal" ? "与录入竞品同价"
                                  : `比录入竞品${competitor.position === "below" ? "低" : "高"} ${yuan(competitor.difference)}`}
                              </OptionTag> : lowestPrice ? <OptionTag>方案中售价最低</OptionTag> : null}
                              {lowestShipping && <OptionTag>方案中运费最低</OptionTag>}
                              {highestMargin && <OptionTag>方案中利润率最高</OptionTag>}
                            </div>
                            <PriceResult option={option} showMargin={false} />
                          </div>
                          <Button type="button" size="xs" variant={recommended ? "default" : "outline"} disabled={active}
                            aria-label={active ? undefined : `采纳${title} ${yuan(option.priceRMB)}`} onClick={() => onApply(option.priceRMB, option.channelId)}>
                            {active ? "当前方案" : "采纳"}
                          </Button>
                        </div>
                        {recommended && reason && <p className="mt-1.5 border-t border-primary/20 pt-1.5 font-medium text-primary">
                          推荐理由：{reason}
                        </p>}
                      </li>
                    ))}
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
