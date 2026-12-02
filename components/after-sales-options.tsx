import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getAfterSalesIssue, getAfterSalesScenarioRates, isItemizedWhd, type AfterSalesCase, type AfterSalesHandling, type AfterSalesSettings } from "@/lib/after-sales";
import { getRiskAdjustedRubPerCny } from "@/lib/currency";
import type { CalculationInput } from "@/lib/types";
import { calculateWhdResale, estimateWhdDisposalRUB, getWhdResaleRate, WHD_COMMISSION_TABLE_URL, WHD_LOGISTICS_TABLE_URL, WHD_OZON_DELIVERY_RUB, WHD_RETURNS_RULES_URL, type WhdResaleSettings } from "@/lib/whd-resale";

type WhdMoneyField = "salePriceRUB" | "commissionRUB" | "reverseLogisticsRUB" | "resaleLogisticsRUB"
  | "partnerPickupRUB" | "storageRUB" | "unsoldStorageRUB" | "disposalRUB" | "sellerPriceRUB";

function WhdResaleFields({ id, settings = {}, rubPerCny, itemWeightGrams, onChange }: {
  id: string;
  settings?: WhdResaleSettings;
  rubPerCny: number;
  itemWeightGrams: number;
  onChange: (settings: WhdResaleSettings) => void;
}) {
  const patch = (changes: Partial<WhdResaleSettings>) => onChange({ ...settings, ...changes });
  const amount = (field: WhdMoneyField, label: string, placeholder?: string) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={`${id}-${field}`} className="text-xs">{label}</Label>
      <Input id={`${id}-${field}`} type="number" min="0" step="0.01" value={settings[field] ?? ""} placeholder={placeholder}
        onChange={(event) => patch({ [field]: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined })}
        className="h-9 tabular-nums" />
    </div>
  );

  const resaleRate = getWhdResaleRate(settings);
  const disposal = estimateWhdDisposalRUB(itemWeightGrams);
  const quote = calculateWhdResale(settings, rubPerCny, itemWeightGrams);
  return (
    <div className="space-y-2 rounded border border-border bg-secondary px-2 py-2">
      <p className="text-xs leading-relaxed text-muted-foreground">比例按已进入 WHD 的商品填写。没有历史数据时可用 0% 做保守估算。逆向入仓费在售出和未售出时均计一次。</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-resaleRate`} className="text-xs">预计成功再售率 (%)</Label>
          <Input id={`${id}-resaleRate`} type="number" min="0" max="100" step="0.01" value={settings.resaleRate ?? resaleRate}
            onChange={(event) => patch({ resaleRate: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : 0 })}
            className="h-9 tabular-nums" />
        </div>
        {amount("reverseLogisticsRUB", "WHD 逆向入仓费（₽）")}
      </div>
      {resaleRate > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {amount("salePriceRUB", "二次成交价（₽，含税）")}
            {amount("commissionRUB", "WHD 佣金（₽）")}
            {amount("resaleLogisticsRUB", "WHD 转售物流费（₽）")}
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`${id}-pickup`} className="text-xs">配送至取货点</Label>
              <Select value={settings.pickup ?? ""} onValueChange={(pickup) => patch({ pickup: pickup as WhdResaleSettings["pickup"] })}>
                <SelectTrigger id={`${id}-pickup`} className="h-9 w-full px-2 text-xs"><SelectValue placeholder="选择执行方" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ozon">Ozon 配送（₽{WHD_OZON_DELIVERY_RUB}）</SelectItem>
                  <SelectItem value="partner">合作伙伴配送</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {settings.pickup === "partner" && amount("partnerPickupRUB", "合作伙伴最终扣款（₽）")}
          </div>
          {settings.pickup === "partner" && <p className="text-xs text-muted-foreground">官方上限为 ₽25（未含 VAT），按预计扣款填写。</p>}
          <details className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1 font-medium">售出时仓储与非标准商品费用</summary>
            <div className="mt-1 space-y-2 pb-1">
              {amount("storageRUB", "售出前付费仓储（₽，选填）")}
              <label className="flex min-h-8 cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-4 accent-primary" checked={settings.nonstandard ?? false}
                  onChange={(event) => patch({ nonstandard: event.target.checked })} />
                计入非标准商品处理费
              </label>
              <p className="text-xs text-muted-foreground">适用于超过 25 kg 或官方表列出的商品。按后台商品价的 3% 收取，最高 ₽280。</p>
              {settings.nonstandard && amount("sellerPriceRUB", "二次销售后台商品价（₽）")}
            </div>
          </details>
        </>
      )}
      {resaleRate < 100 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {amount("unsoldStorageRUB", "未售出付费仓储（₽，选填）")}
            {amount("disposalRUB", "未售出销毁费（₽，可覆盖）", disposal === undefined ? undefined : disposal.toFixed(2))}
          </div>
          <p className="text-xs text-muted-foreground">{disposal === undefined && settings.disposalRUB === undefined
            ? "销毁费待估。填写商品重量后可按 WHD 普通自动销毁规则估算，也可手填。"
            : "留空时按已填商品重量估算 WHD 自动销毁，₽25/kg，最低 ₽25，最高 ₽125。"}</p>
        </>
      )}
      {quote && (
        <dl aria-label="WHD 二次销售扣款" className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 border-t border-border pt-2 text-xs tabular-nums">
          {([
            ["逆向入仓（含收货及检查）", -quote.reverseLogisticsRUB],
            ...(resaleRate > 0 ? [
              ["二次成交价", quote.salePriceRUB] as const,
              ["代缴 VAT（含税价 × 22 ÷ 122）", -quote.vatRUB] as const,
              ["WHD 佣金", -quote.commissionRUB] as const,
              ["转售物流", -quote.resaleLogisticsRUB] as const,
              ["配送至取货点", -quote.pickupRUB] as const,
              ...(quote.storageRUB ? [["售出前付费仓储", -quote.storageRUB] as const] : []),
              ...(quote.nonstandardRUB ? [["非标准商品处理", -quote.nonstandardRUB] as const] : []),
              ["售出分支净回收", quote.soldNetRecoveryRUB] as const,
            ] : []),
            ...(resaleRate < 100 ? [
              ["未售出付费仓储", -quote.unsoldStorageRUB] as const,
              ["未售出销毁", -quote.disposalRUB] as const,
              ["未售出分支净回收", quote.unsoldNetRecoveryRUB] as const,
            ] : []),
          ] as const).map(([label, value]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="text-right">{value < 0 ? "−" : ""}₽{Math.abs(value).toFixed(2)}</dd>
            </div>
          ))}
          <dt className="font-semibold">WHD 预计净回收</dt>
          <dd className="text-right font-semibold">₽{quote.netRecoveryRUB.toFixed(2)} / ¥{quote.netRecoveryRMB.toFixed(2)}</dd>
        </dl>
      )}
      <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs">
        <a className="text-primary underline underline-offset-2" href={WHD_RETURNS_RULES_URL} target="_blank" rel="noreferrer">WHD 收费说明</a>
        <a className="text-primary underline underline-offset-2" href={WHD_COMMISSION_TABLE_URL} target="_blank" rel="noreferrer">WHD 佣金表</a>
        <a className="text-primary underline underline-offset-2" href={WHD_LOGISTICS_TABLE_URL} target="_blank" rel="noreferrer">WHD 物流费率表</a>
      </div>
    </div>
  );
}

function AfterSalesFields({ id, label, details = {}, rubPerCny, itemWeightGrams, cancelled = false, overall = false, onChange }: {
  id: string;
  label: string;
  details?: AfterSalesCase;
  rubPerCny: number;
  itemWeightGrams: number;
  cancelled?: boolean;
  overall?: boolean;
  onChange: (value: AfterSalesCase) => void;
}) {
  const patch = (changes: Partial<AfterSalesCase>) => onChange({ ...details, ...changes });
  const amountField = (field: "localCostRMB" | "recoveryRMB" | "manualLossRMB" | "importVatRefundPercent", text: string, hint: string) => (
    <div className="space-y-1">
      <Label htmlFor={`${id}-${field}`} className="text-xs">{text}</Label>
      <Input id={`${id}-${field}`} type="number" min={field === "recoveryRMB" ? undefined : "0"}
        max={field === "importVatRefundPercent" ? "100" : undefined} step="0.01" value={details[field] ?? ""}
        onChange={(event) => patch({ [field]: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined })}
        className="h-9 tabular-nums" aria-describedby={`${id}-${field}-hint`} />
      <p id={`${id}-${field}-hint`} className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
  const itemizedWhd = isItemizedWhd(details);
  const chooseHandling = (handling: AfterSalesHandling) => {
    const useNewWhd = handling === "local-resale" && !details.whd && details.recoveryRMB === undefined;
    patch(useNewWhd ? { handling, whdMode: "itemized", whd: { resaleRate: 0 } } : { handling });
  };

  return (
    <fieldset className="min-w-0 space-y-2 rounded-md border border-border bg-card p-2.5">
      <legend className="px-1 text-xs font-medium">{label}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-rate`} className="text-xs">{label}率 (%)</Label>
          <Input id={`${id}-rate`} type="number" min="0" max="99.99" step="0.01" value={details.rate ?? ""}
            onChange={(event) => patch({ rate: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined })}
            placeholder="0" className="h-9 tabular-nums" />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-handling`} className="text-xs">{label}处理方式</Label>
          <Select value={details.handling ?? ""} onValueChange={(handling) => chooseHandling(handling as AfterSalesHandling)}>
            <SelectTrigger id={`${id}-handling`} className="h-9 min-w-0 px-2 text-xs"><SelectValue placeholder="请选择" /></SelectTrigger>
            <SelectContent>
              {(overall || cancelled || details.handling === "estimate") && <SelectItem value="estimate">{cancelled ? "估算已发生费用" : "按商品成本估算"}</SelectItem>}
              {!cancelled && <SelectItem value="destroy">俄罗斯当地销毁</SelectItem>}
              {!cancelled && <SelectItem value="local-resale">WHD 二次销售</SelectItem>}
              <SelectItem value="manual">手填每单净损失</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {details.handling === "manual" && (
        <>
          {amountField("manualLossRMB", "每单净损失（¥）", "填写预计已支出且无法收回的费用，扣除预计回收金额。无损失填 0。")}
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" className="size-4 accent-primary" checked={details.manualCostIncludesCpc !== false}
              onChange={(event) => patch({ manualCostIncludesCpc: event.target.checked })} />
            填写的净损失已包含预计 CPC
          </label>
        </>
      )}
      {details.handling === "estimate" && cancelled && amountField("localCostRMB", "已发生的额外费用（¥，选填）", "保留可售库存货值，预计 CPC 自动计入。可填写无法回收的包装、处理费或取消费用。")}
      {details.handling === "estimate" && !cancelled && <p className="text-xs leading-relaxed text-muted-foreground">按已发货、正常清关且商品无回收估算。预计损失包括采购、国内头程、包装、正向运费、卖家承担的税费及预计 CPC。可在下方补填其他费用。</p>}
      {details.handling === "local-resale" && (
        <>
          <div role="group" aria-label={`${label}的 WHD 测算方式`} className="grid grid-cols-2 gap-2">
            <Button type="button" variant="segmented" size="sm" data-active={itemizedWhd} aria-pressed={itemizedWhd}
              onClick={() => patch({ whdMode: "itemized", whd: details.whd ?? { resaleRate: 0 } })}>按 WHD 费用拆算</Button>
            <Button type="button" variant="segmented" size="sm" data-active={!itemizedWhd} aria-pressed={!itemizedWhd}
              onClick={() => patch({ whdMode: "net" })}>手填净回收</Button>
          </div>
          {itemizedWhd
            ? <WhdResaleFields id={id} settings={details.whd} rubPerCny={rubPerCny} itemWeightGrams={itemWeightGrams} onChange={(whd) => patch({ whd })} />
            : amountField("recoveryRMB", "每单 WHD 净回收额（¥）", "填写已考虑售出概率、扣除 WHD VAT、佣金、物流及其他费用后的净回收。净支出填负数。")}
          <p className="text-xs leading-relaxed text-muted-foreground">适用于预计能进入 WHD 的商品。首单进口税费按清关设置计入，二次销售另扣本地 VAT。</p>
        </>
      )}
      {!cancelled && details.handling && details.handling !== "manual" && (
        <details className="rounded border border-border bg-secondary px-2 py-1.5 text-xs">
          <summary className="cursor-pointer py-0.5 font-medium">物流、税费及当地处理费</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs leading-relaxed text-muted-foreground">预设含采购、国内头程、包装和预计 CPC。进口税费按已正常清关计，关税仅计卖家承担部分。</p>
            {itemizedWhd
              ? <p className="text-xs text-muted-foreground">首单正向运费已计入。取消或未取商品转入 WHD 时，Ozon 合作配送仍按已签收订单计费。</p>
              : <label className="flex min-h-8 cursor-pointer items-center gap-2"><input type="checkbox" className="size-4 accent-primary"
                checked={details.retainShipping !== false} onChange={(e) => patch({ retainShipping: e.target.checked })} /> 保留正向运输费</label>}
            <label className="flex min-h-8 cursor-pointer items-center gap-2"><input type="checkbox" className="size-4 accent-primary"
              checked={details.retainServiceFee !== false} onChange={(e) => patch({ retainServiceFee: e.target.checked })} /> 保留已估物流电子费</label>
            {amountField("importVatRefundPercent", "进口 VAT 预计冲回 (%)", "能确认会冲回卖家结算时再填，留空按 0%。卖家承担的关税仍计入。")}
            {amountField("localCostRMB", "每单额外当地处理费（¥，选填）", "填写以上项目或 WHD 净回收中尚未计入的费用。")}
          </div>
        </details>
      )}
    </fieldset>
  );
}

export function AfterSalesOptions({ input, onChange }: {
  input: CalculationInput;
  onChange: (settings: AfterSalesSettings) => void;
}) {
  const legacy: AfterSalesSettings = {
    mode: "overall",
    overall: {
      rate: input.returnRate,
      handling: input.returnHandling === "destroy" ? "destroy" : input.returnHandling === "resell" ? "local-resale" : "manual",
      manualLossRMB: input.returnHandling === "productOnly" ? input.purchaseCost : undefined,
    },
  };
  const settings = input.afterSales ?? legacy;
  const issue = getAfterSalesIssue(input.afterSales, input.weight);
  const rubPerCny = getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer);
  const update = (key: "overall" | "cancelled" | "refused" | "returned", value: AfterSalesCase) => onChange({ ...settings, [key]: value });
  const scenarios = getAfterSalesScenarioRates(settings);
  return (
    <div className="space-y-2 rounded-md border border-border bg-secondary p-2.5">
      <p className="text-xs font-semibold">售后预估</p>
      <div role="group" aria-label="售后测算模式" className="grid grid-cols-2 gap-2">
        {([["overall", "总体售后预估"], ["detailed", "精细测算"]] as const).map(([mode, label]) => (
          <Button key={mode} type="button" size="sm" variant="segmented" className="h-10 min-w-0 px-1.5 text-xs"
            data-active={settings.mode === mode} aria-pressed={settings.mode === mode}
            onClick={() => onChange({ ...settings, mode })}>{label}</Button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {input.afterSales ? "比例按下单量填写，同一订单只计一次。两种模式各自保留设置。"
          : "当前沿用原退损估算。选择模式或编辑下方设置后，按下单量预估售后。"}
      </p>
      {settings.mode === "overall" ? (
        <>
          <div role="group" aria-label="总体售后率情景" className="grid grid-cols-3 gap-1.5">
            {scenarios.map(({ id, label, rate }) => (
              <Button key={id} type="button" variant="segmented" size="sm" className="min-h-9 min-w-0 px-1 text-xs"
                data-active={settings.overall?.rate === rate} aria-pressed={settings.overall?.rate === rate}
                onClick={() => update("overall", { handling: "estimate", ...settings.overall, rate })}>
                {label} {rate}%
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">情景比例用于上架敏感性测算，可按商品调整。</p>
          <details className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1 font-medium">编辑三档情景比例</summary>
            <div className="grid grid-cols-3 gap-2 pb-1">
              {scenarios.map(({ id, label, rate }) => (
                <div key={id} className="min-w-0 space-y-1">
                  <Label htmlFor={`after-sales-scenario-${id}`} className="text-xs">{label} (%)</Label>
                  <Input id={`after-sales-scenario-${id}`} type="number" min="0" max="99.99" step="0.01" className="h-9 min-w-0 px-2"
                    placeholder={String(rate)} value={settings.overallScenarioRates?.[id] ?? ""}
                    onChange={(event) => onChange({
                      ...settings,
                      overallScenarioRates: { ...settings.overallScenarioRates, [id]: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined },
                    })} />
                </div>
              ))}
            </div>
          </details>
          <AfterSalesFields id="after-sales-overall" label="总体售后" overall details={settings.overall} rubPerCny={rubPerCny} itemWeightGrams={input.weight} onChange={(value) => update("overall", value)} />
        </>
      ) : (
        <>
          <AfterSalesFields id="after-sales-cancelled" label="发货前取消" cancelled details={{ handling: "estimate", ...settings.cancelled }} rubPerCny={rubPerCny} itemWeightGrams={input.weight} onChange={(value) => update("cancelled", value)} />
          <AfterSalesFields id="after-sales-refused" label="拒收／未取" details={settings.refused} rubPerCny={rubPerCny} itemWeightGrams={input.weight} onChange={(value) => update("refused", value)} />
          <AfterSalesFields id="after-sales-returned" label="签收后退货" details={settings.returned} rubPerCny={rubPerCny} itemWeightGrams={input.weight} onChange={(value) => update("returned", value)} />
        </>
      )}
      <p className="text-xs text-muted-foreground">比例为 0 时，该类不计入售后预估。</p>
      {issue && <p role="status" className="text-xs font-medium text-destructive">{issue}</p>}
    </div>
  );
}
