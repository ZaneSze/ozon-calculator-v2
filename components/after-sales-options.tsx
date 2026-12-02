import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fillAfterSalesDetailExample, getAfterSalesIssue, getAfterSalesScenarioRates, isItemizedWhd, suggestAfterSalesLossRMB, type AfterSalesCase, type AfterSalesHandling, type AfterSalesSettings } from "@/lib/after-sales";
import { getRiskAdjustedRubPerCny } from "@/lib/currency";
import { getWhdDiscount, WHD_CONDITIONS, WHD_DISCOUNTS, WHD_MARKDOWN_URL } from "@/lib/whd-markdown";
import { calculateListingCommission, getListingPriceContext } from "@/lib/listing-fees";
import type { CalculationInput, CalculationResult } from "@/lib/types";
import { calculateWhdResale, DEFAULT_WHD_SETTINGS, estimateWhdDisposalRUB, estimateWhdGeneralLogisticsRUB, estimateWhdStorageRUB, getWhdEstimateVolumeLiters,
  getWhdResaleRate, matchWhdMarkdownCategory, WHD_COMMISSION_TABLE_URL, WHD_FREE_STORAGE_TABLE_URL, WHD_LOGISTICS_TABLE_URL, WHD_MAX_STORAGE_DAYS,
  WHD_NONSTANDARD_TABLE_URL, WHD_OZON_DELIVERY_RUB, WHD_PARTNER_DELIVERY_CAP_BEFORE_VAT_RUB, WHD_RETURNS_RULES_URL,
  WHD_STORAGE_RATES_RUB, type WhdResaleSettings } from "@/lib/whd-resale";

type WhdMoneyField = "salePriceRUB" | "commissionRUB" | "reverseLogisticsRUB" | "resaleLogisticsRUB"
  | "partnerPickupRUB" | "storageRUB" | "unsoldStorageRUB" | "disposalRUB" | "sellerPriceRUB";

type AfterSalesReference = {
  whdCategory?: string;
  volumeLiters?: number;
  retailRUB?: number;
  backendRUB?: number;
  sentLossRMB?: number;
  cancelledLossRMB?: number;
};

function Suggestion({ label, unit, amount, onApply }: {
  label: string;
  unit: "¥" | "₽";
  amount: number;
  onApply: (value: number) => void;
}) {
  return (
    <Button type="button" variant="outline" size="xs" aria-label={`采用${label}建议值`}
      className="h-auto min-h-8 max-w-full whitespace-normal px-2 py-1 text-left"
      onClick={() => onApply(Number(amount.toFixed(2)))}>采用 {unit}{amount.toFixed(2)}</Button>
  );
}

function WhdResaleFields({ id, settings = {}, rubPerCny, itemWeightGrams, reference, onChange }: {
  id: string;
  settings?: WhdResaleSettings;
  rubPerCny: number;
  itemWeightGrams: number;
  reference: AfterSalesReference;
  onChange: (settings: WhdResaleSettings) => void;
}) {
  const patch = (changes: Partial<WhdResaleSettings>) => onChange({ ...settings, ...changes });
  const [chosenCategory, setCategory] = useState<string>();
  const category = chosenCategory ?? settings.markdown?.category ?? reference.whdCategory ?? "";
  const [condition, setCondition] = useState(settings.markdown?.condition ?? "");
  const proposedDiscount = getWhdDiscount({ category, condition });
  const [commissionRate, setCommissionRate] = useState<number>();
  const [estimatedCommissionBackendRUB, setEstimatedCommissionBackendRUB] = useState<number>();
  const [storageGroup, setStorageGroup] = useState<string>(WHD_STORAGE_RATES_RUB[0].id);
  const [freeDays, setFreeDays] = useState<number>();
  const [soldDays, setSoldDays] = useState<number>();
  const amount = (field: WhdMoneyField, label: string, hint: string, suggestion?: number, automatic = false) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={`${id}-${field}`} className="text-xs">{label}</Label>
      <Input id={`${id}-${field}`} type="number" min="0" step="0.01"
        value={settings[field] ?? (automatic && suggestion !== undefined ? Number(suggestion.toFixed(2)) : "")} placeholder={suggestion?.toFixed(2)}
        aria-describedby={`${id}-${field}-hint`}
        onChange={(event) => patch({ [field]: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined })}
        className="h-9 tabular-nums" />
      <p id={`${id}-${field}-hint`} className="text-xs leading-relaxed text-muted-foreground">
        {automatic && (settings[field] !== undefined ? "已手填。" : suggestion !== undefined ? "自动计入。" : "")}{hint}
      </p>
      {automatic && settings[field] !== undefined && suggestion !== undefined && (
        <Button type="button" size="xs" variant="outline" aria-label={`恢复${label}自动估算`}
          onClick={() => patch({ [field]: undefined })}>恢复自动估算</Button>
      )}
      {!automatic && suggestion !== undefined && settings[field] === undefined && (
        <Suggestion label={label} unit="₽" amount={suggestion} onApply={(value) => patch({ [field]: value })} />
      )}
    </div>
  );

  const resaleRate = getWhdResaleRate(settings);
  const disposal = estimateWhdDisposalRUB(itemWeightGrams);
  const specialDisposal = estimateWhdDisposalRUB(itemWeightGrams, true);
  const logisticsReference = estimateWhdGeneralLogisticsRUB(reference.volumeLiters);
  const logisticsHint = logisticsReference === undefined
    ? "按 Ozon 物流费率。填写商品包装尺寸后，可按通用费率表估算。"
    : `包装体积约 ${reference.volumeLiters?.toFixed(3)} L，通用含税费率 ₽${logisticsReference}（2026-05-06 起）。线路未知时作参考，已知线路时按对应集群报价。`;
  const storageTariff = WHD_STORAGE_RATES_RUB.find(({ id: option }) => option === storageGroup) ?? WHD_STORAGE_RATES_RUB[0];
  const soldStorageSuggestion = estimateWhdStorageRUB(reference.volumeLiters, storageTariff.rate, freeDays, soldDays);
  const unsoldStorageSuggestion = estimateWhdStorageRUB(reference.volumeLiters, storageTariff.rate, freeDays, WHD_MAX_STORAGE_DAYS);
  const activeDiscount = getWhdDiscount(settings.markdown);
  const salePrice = activeDiscount === undefined ? settings.salePriceRUB
    : reference.retailRUB === undefined ? undefined : reference.retailRUB * (1 - activeDiscount / 100);
  const commissionBackend = estimatedCommissionBackendRUB ?? settings.sellerPriceRUB ?? reference.backendRUB;
  const commissionSuggestion = commissionRate !== undefined && commissionRate >= 0 && commissionRate <= 100
    && salePrice !== undefined && salePrice > 0 && commissionBackend !== undefined && commissionBackend > 0
    ? calculateListingCommission(getListingPriceContext(salePrice / rubPerCny, rubPerCny, {
      backendPriceRMB: commissionBackend / rubPerCny,
    }), commissionRate) * rubPerCny : undefined;
  const quote = calculateWhdResale(settings, rubPerCny, itemWeightGrams, reference.retailRUB, reference.volumeLiters);
  return (
    <div className="space-y-2 rounded border border-border bg-secondary px-2 py-2">
      <p className="text-xs leading-relaxed text-muted-foreground">成功再售数 ÷ 已进入 WHD 的商品数。无数据建议用 0% 估算无回收。逆向入仓含收货和检查，两个分支共用，只扣一次。</p>
      <label className="flex min-h-8 cursor-pointer items-center gap-2 text-xs">
        <input type="checkbox" className="size-4 accent-primary" checked={settings.autoLogistics === true}
          onChange={(event) => patch({ autoLogistics: event.target.checked })} />
        按单件包装体积自动估算 WHD 物流费
      </label>
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-resaleRate`} className="text-xs">预计成功再售率 (%)</Label>
          <Input id={`${id}-resaleRate`} type="number" min="0" max="100" step="0.01" value={settings.resaleRate ?? resaleRate}
            onChange={(event) => patch({ resaleRate: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : 0 })}
            className="h-9 tabular-nums" />
        </div>
        {amount("reverseLogisticsRUB", "WHD 逆向入仓费（₽）", logisticsHint, logisticsReference, settings.autoLogistics)}
      </div>
      {resaleRate > 0 && (
        <>
          <details className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1 font-medium">按类目和预计成色估算再售价</summary>
            <div className="grid grid-cols-2 gap-2 py-2">
              <label>WHD 减价类目
                <select className="mt-1 h-9 w-full rounded border border-input bg-card" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">请选择</option>
                  {Object.keys(WHD_DISCOUNTS).map((name) => <option key={name}>{name}</option>)}
                </select>
              </label>
              <label>预计成色
                <select className="mt-1 h-9 w-full rounded border border-input bg-card" value={condition} onChange={(e) => setCondition(e.target.value)}>
                  <option value="">请选择</option>
                  {WHD_CONDITIONS.map((name) => <option key={name}>{name}</option>)}
                </select>
              </label>
              <p className="col-span-2 text-muted-foreground">{chosenCategory === undefined && !settings.markdown && reference.whdCategory ? "已按商品类目同名匹配折扣组。" : ""}以目标售价代表原商品当时含促销的价格。采用后，再售价和 VAT 随售价反推联动。仓库按实际成色定级。</p>
              {proposedDiscount !== undefined && <div className="col-span-2 space-y-1">
                <p>建议减价 {proposedDiscount}%{reference.retailRUB ? `，预计含税再售价 ₽${(reference.retailRUB * (1 - proposedDiscount / 100)).toFixed(2)}` : "，填入目标售价后可预览金额"}</p>
                <Button type="button" size="xs" variant="outline" onClick={() => patch({ markdown: { category, condition } })}>采用折扣并跟随原价</Button>
              </div>}
              <a className="col-span-2 text-primary underline" href={WHD_MARKDOWN_URL} target="_blank" rel="noreferrer">Ozon 官方减价规则与成色表</a>
            </div>
          </details>
          <div className="grid grid-cols-2 gap-2">
            {settings.markdown ? <div className="space-y-1 text-xs">
              <p className="font-medium">二次成交价（₽，含税）</p>
              <p>{salePrice === undefined ? "待估" : `₽${salePrice.toFixed(2)}`} · {settings.markdown.condition} · 减价 {activeDiscount}%</p>
              <Button type="button" size="xs" variant="outline" onClick={() => patch({ markdown: undefined })}>改用手填再售价</Button>
            </div> : amount("salePriceRUB", "二次成交价（₽，含税）", "可手填含税实售价，或在上方采用类目成色折扣。VAT 按 22÷122 拆分。", reference.retailRUB)}
            {amount("commissionRUB", "WHD 佣金（₽）", "按 WHD 专用类目与价格档查表，或填已知扣款。", commissionSuggestion)}
            {amount("resaleLogisticsRUB", "WHD 转售物流费（₽）", logisticsHint, logisticsReference, settings.autoLogistics)}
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
            {settings.pickup === "partner" && amount("partnerPickupRUB", "合作伙伴最终扣款（₽）", "₽25 是未税上限，只用于预留。已知含税扣款时按实际金额填写。", WHD_PARTNER_DELIVERY_CAP_BEFORE_VAT_RUB)}
          </div>
          <p className="text-xs text-muted-foreground">由 Ozon 执行时固定 ₽25。已知执行方时按实际选，避免重复计入再售物流。</p>
          <details className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1 font-medium">从 WHD 费率估算佣金</summary>
            <div className="grid grid-cols-2 gap-2 pb-1">
              <div className="space-y-1">
                <Label htmlFor={`${id}-commissionRate`} className="text-xs">查表得到的 WHD 费率 (%)</Label>
                <Input id={`${id}-commissionRate`} type="number" min="0" max="100" step="0.01" value={commissionRate ?? ""}
                  onChange={(event) => setCommissionRate(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} className="h-9 tabular-nums" />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-commissionBackend`} className="text-xs">用于估佣金的后台价（₽）</Label>
                <Input id={`${id}-commissionBackend`} type="number" min="0.01" step="0.01" value={estimatedCommissionBackendRUB ?? ""}
                  placeholder={(settings.sellerPriceRUB ?? reference.backendRUB)?.toFixed(2)}
                  onChange={(event) => setEstimatedCommissionBackendRUB(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} className="h-9 tabular-nums" />
              </div>
              <p className="col-span-2 text-muted-foreground">先填二次成交价，再按后台价与查得的费率估算。建议值假设无佣金减免，成交价超过后台价的差额也计入佣金。</p>
            </div>
          </details>
          <details className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1 font-medium">售出时仓储与非标准商品费用</summary>
            <div className="mt-1 space-y-2 pb-1">
              {amount("storageRUB", "售出前付费仓储（₽，选填）", "留空暂按 0。预计售出日在免费期外时，用下方仓储试算。")}
              <label className="flex min-h-8 cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-4 accent-primary" checked={settings.nonstandard ?? false}
                  onChange={(event) => patch({ nonstandard: event.target.checked })} />
                计入非标准商品处理费
              </label>
              <p className="text-xs text-muted-foreground">{itemWeightGrams > 25000 ? "商品已超过 25 kg，建议勾选。" : "超过 25 kg 或符合官方清单时适用。"}按后台商品价的 3% 收取，最高 ₽280。</p>
              <a className="text-primary underline underline-offset-2" href={WHD_NONSTANDARD_TABLE_URL} target="_blank" rel="noreferrer">查看非标准商品清单</a>
              {settings.nonstandard && amount("sellerPriceRUB", "二次销售后台商品价（₽）", "沿用首单后台价时可采用参考值，二次销售后台价变更时据实填写。", reference.backendRUB)}
            </div>
          </details>
        </>
      )}
      {resaleRate < 100 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {amount("unsoldStorageRUB", "未售出付费仓储（₽，选填）", "留空暂按 0。未售出可按最长 120 天减免费期估算。")}
            {amount("disposalRUB", "未售出销毁费（₽，可覆盖）", disposal === undefined
              ? "等待商品实重，或者手填销毁费用。"
              : "按商品实重估算普通自动销毁，₽25/kg，最低 ₽25、最高 ₽125。", disposal, true)}
          </div>
          {specialDisposal !== undefined && settings.disposalRUB === undefined && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">包装原因损坏或过期等适用特殊费率 ₽75/kg，最低 ₽75、最高 ₽375。</p>
              <Suggestion label="特殊销毁费" unit="₽" amount={specialDisposal} onApply={(disposalRUB) => patch({ disposalRUB })} />
            </div>
          )}
        </>
      )}
      <details className="rounded border border-border px-2 py-1 text-xs">
        <summary className="cursor-pointer py-1 font-medium">按体积和付费天数试算仓储</summary>
        <div className="space-y-2 pb-1">
          <label className="flex flex-wrap items-center gap-2">
            仓储类别
            <select className="h-8 max-w-full rounded border border-input bg-card px-2" value={storageGroup} onChange={(event) => setStorageGroup(event.target.value)}>
              {WHD_STORAGE_RATES_RUB.map(({ id: option, label, rate }) => <option key={option} value={option}>{label} ₽{rate}/L/天</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1"><span className="block">类目免费天数</span>
              <Input type="number" min="0" step="1" value={freeDays ?? ""} className="h-9"
                onChange={(event) => setFreeDays(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} />
            </label>
            {resaleRate > 0 && <label className="space-y-1"><span className="block">售出前存放天数</span>
              <Input type="number" min="0" max={WHD_MAX_STORAGE_DAYS} step="1" value={soldDays ?? ""} className="h-9"
                onChange={(event) => setSoldDays(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} />
            </label>}
          </div>
          <p className="text-muted-foreground">包装体积 {reference.volumeLiters === undefined ? "待输入尺寸" : `${reference.volumeLiters.toFixed(3)} L`} × 含税日费率 × 超出免费期的天数。免费天数按商品类目查表。</p>
          <a className="text-primary underline underline-offset-2" href={WHD_FREE_STORAGE_TABLE_URL} target="_blank" rel="noreferrer">查看类目免费仓储期限</a>
          <div className="flex flex-wrap gap-1.5">
            {resaleRate > 0 && soldStorageSuggestion !== undefined && settings.storageRUB === undefined && (
              <Suggestion label="售出前仓储费" unit="₽" amount={soldStorageSuggestion} onApply={(storageRUB) => patch({ storageRUB })} />
            )}
            {resaleRate < 100 && unsoldStorageSuggestion !== undefined && settings.unsoldStorageRUB === undefined && (
              <Suggestion label="未售出仓储费" unit="₽" amount={unsoldStorageSuggestion} onApply={(unsoldStorageRUB) => patch({ unsoldStorageRUB })} />
            )}
          </div>
        </div>
      </details>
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

function AfterSalesFields({ id, label, details = {}, rubPerCny, itemWeightGrams, reference, cancelled = false, onChange }: {
  id: string;
  label: string;
  details?: AfterSalesCase;
  rubPerCny: number;
  itemWeightGrams: number;
  reference: AfterSalesReference;
  cancelled?: boolean;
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
    patch(useNewWhd ? { handling, whdMode: "itemized", whd: { ...DEFAULT_WHD_SETTINGS } } : { handling });
  };
  const manualLossSuggestion = cancelled ? reference.cancelledLossRMB : reference.sentLossRMB;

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
              <SelectItem value="estimate">{cancelled ? "估算已发生费用" : "按商品成本估算"}</SelectItem>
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
          {details.manualLossRMB === undefined && manualLossSuggestion !== undefined && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{cancelled
                ? "建议值取当前每单已估 CPC。包装或其他已发生的损失请另加到金额中。"
                : "建议值取当前已计的采购、头程、包装、履约、正向运费、清关税费和 CPC。按商品无回收估算，逆向和额外处置成本需另加。"}</p>
              <Suggestion label={`${label}每单净损失`} unit="¥" amount={manualLossSuggestion}
                onApply={(manualLossRMB) => patch({ manualLossRMB, manualCostIncludesCpc: true })} />
            </div>
          )}
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" className="size-4 accent-primary" checked={details.manualCostIncludesCpc !== false}
              onChange={(event) => patch({ manualCostIncludesCpc: event.target.checked })} />
            填写的净损失已包含预计 CPC
          </label>
          <p className="text-xs text-muted-foreground">采用当前成本的建议时已包含 CPC。手填金额未含 CPC 时取消勾选，系统按当前 CPC 加一次。</p>
        </>
      )}
      {details.handling === "estimate" && cancelled && amountField("localCostRMB", "已发生的额外费用（¥，选填）", "保留可售库存货值，预计 CPC 自动计入。可填写无法回收的包装、处理费或取消费用。")}
      {details.handling === "estimate" && !cancelled && <p className="text-xs leading-relaxed text-muted-foreground">按已发货、正常清关且商品无回收估算。预计损失包括采购、国内头程、包装、正向运费、卖家承担的税费及预计 CPC。可在下方补填其他费用。</p>}
      {details.handling === "destroy" && (
        <p className="text-xs leading-relaxed text-muted-foreground">建议在确认按「进入 WHD 前由 Ozon 销毁」处理时，额外处置费按 ¥0 估算。合作伙伴另收费时手填，WHD 仓库销毁用 WHD 分支。</p>
      )}
      {details.handling === "local-resale" && (
        <>
          <div role="group" aria-label={`${label}的 WHD 测算方式`} className="grid grid-cols-2 gap-2">
            <Button type="button" variant="segmented" size="sm" data-active={itemizedWhd} aria-pressed={itemizedWhd}
              onClick={() => patch({ whdMode: "itemized", whd: details.whd ?? { ...DEFAULT_WHD_SETTINGS } })}>按 WHD 费用拆算</Button>
            <Button type="button" variant="segmented" size="sm" data-active={!itemizedWhd} aria-pressed={!itemizedWhd}
              onClick={() => patch({ whdMode: "net" })}>手填净回收</Button>
          </div>
          {itemizedWhd
            ? <WhdResaleFields id={id} settings={details.whd} rubPerCny={rubPerCny} itemWeightGrams={itemWeightGrams} reference={reference} onChange={(whd) => patch({ whd })} />
            : amountField("recoveryRMB", "每单 WHD 净回收额（¥）", "有拆算结果或账单时，填已考虑售出概率和各项 WHD 扣款的净回收。净支出填负数。没有依据时建议用费用拆算的 0% 再售情景。")}
          <p className="text-xs leading-relaxed text-muted-foreground">适用于预计能进入 WHD 的商品。首单进口税费按清关设置计入，二次销售另扣本地 VAT。</p>
        </>
      )}
      {!cancelled && details.handling && details.handling !== "manual" && (
        <details className="rounded border border-border bg-secondary px-2 py-1.5 text-xs">
          <summary className="cursor-pointer py-0.5 font-medium">物流、税费及当地处理费</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs leading-relaxed text-muted-foreground">预设含采购、国内头程、包装和预计 CPC。进口税费按已正常清关计，关税仅计卖家承担部分。</p>
            <p className="text-xs text-muted-foreground">Ozon 按结算期冲减已退货商品的销售代理佣金，因此预设不保留首单佣金。WHD 二次售出的佣金另计。</p>
            <a className="text-primary underline underline-offset-2" href="https://global-help.ozonru.cn/zh/commissions/ozon-fees/commissions/"
              target="_blank" rel="noreferrer">查看销售佣金结算规则</a>
            {itemizedWhd
              ? <p className="text-xs text-muted-foreground">首单正向运费已计入。取消或未取商品转入 WHD 时，Ozon 合作配送仍按已签收订单计费。</p>
              : <label className="flex min-h-8 cursor-pointer items-center gap-2"><input type="checkbox" className="size-4 accent-primary"
                checked={details.retainShipping !== false} onChange={(e) => patch({ retainShipping: e.target.checked })} /> 保留正向运输费</label>}
            <label className="flex min-h-8 cursor-pointer items-center gap-2"><input type="checkbox" className="size-4 accent-primary"
              checked={details.retainServiceFee !== false} onChange={(e) => patch({ retainServiceFee: e.target.checked })} /> 保留已估物流电子费</label>
            <p className="text-xs text-muted-foreground">预计已发货时默认保留首单运费及已计电子费。确认承运商或平台冲回某项费用时，再取消对应勾选。</p>
            {amountField("importVatRefundPercent", "进口 VAT 预计冲回 (%)", "留空按 0%。确认卖家能收到冲回时，填冲回金额 ÷ 首单已扣进口 VAT × 100。卖家承担的关税仍计入。")}
            {amountField("localCostRMB", "每单额外当地处理费（¥，选填）", "只填能说明依据且尚未计入 WHD 净回收的收费。确认没有额外费用时填 0，留空暂不另计。")}
          </div>
        </details>
      )}
    </fieldset>
  );
}

export function AfterSalesOptions({ input, costs, sentLossReady, onChange }: {
  input: CalculationInput;
  costs?: CalculationResult["costs"];
  sentLossReady?: boolean;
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
  const volumeLiters = getWhdEstimateVolumeLiters(input.length, input.width, input.height);
  const issue = getAfterSalesIssue(input.afterSales, input.weight, volumeLiters);
  const rubPerCny = getRiskAdjustedRubPerCny(input.exchangeRate, input.exchangeRateBuffer);
  const positivePrice = (value: number) => Number.isFinite(value) && value > 0 ? value : undefined;
  const reference: AfterSalesReference = {
    whdCategory: matchWhdMarkdownCategory(input.primaryCategory, input.secondaryCategory, input.tertiaryCategory),
    volumeLiters,
    retailRUB: positivePrice(input.targetPriceRMB * input.exchangeRate),
    backendRUB: positivePrice((input.listingFees?.backendPriceRMB ?? input.targetPriceRMB) * input.exchangeRate),
    sentLossRMB: costs && sentLossReady ? suggestAfterSalesLossRMB(costs, false, rubPerCny) : undefined,
    cancelledLossRMB: costs ? suggestAfterSalesLossRMB(costs, true, rubPerCny) : undefined,
  };
  const detailHasBlank = [settings.cancelled, settings.refused, settings.returned].some((entry) => entry?.rate === undefined);
  const update = (key: "overall" | "cancelled" | "refused" | "returned", value: AfterSalesCase) => onChange({ ...settings, [key]: value });
  const scenarios = getAfterSalesScenarioRates(settings);
  return (
    <div className="space-y-2 rounded-md border border-border bg-secondary p-2.5">
      <p className="text-xs font-semibold">售后预估</p>
      <div role="group" aria-label="售后测算模式" className="grid grid-cols-3 gap-1.5">
        {([["universal", "通用预估"], ["overall", "总体售后预估"], ["detailed", "精细测算"]] as const).map(([mode, label]) => (
          <Button key={mode} type="button" size="sm" variant="segmented" className="h-10 min-w-0 px-1.5 text-xs"
            data-active={settings.mode === mode} aria-pressed={settings.mode === mode}
            onClick={() => onChange({ ...settings, mode })}>{label}</Button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {input.afterSales ? "比例按原始下单量填写，同一订单只计一次。各模式分别保存设置。"
          : "当前沿用原退损估算。选择模式或编辑下方设置后，按下单量预估售后。"}
      </p>
      {settings.mode === "universal" ? (
        <div className="space-y-2 rounded border border-border bg-card p-2.5 text-xs">
          <Label htmlFor="universal-return-rate">总售后率 (%)</Label>
          <Input id="universal-return-rate" type="number" className="h-9" min="0" max="99.99" step="0.01" value={settings.universalRate ?? 10}
            onChange={(e) => onChange({ ...settings, universalRate: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined })} />
          <p className="text-muted-foreground">默认 10% 为上架测算假设。统一按已发货、正常清关、商品无回收估算，包含已估的采购、履约、卖家税费和 CPC。</p>
          <p>每笔售后净损失 <b>{(settings.universalLossRMB ?? reference.sentLossRMB)?.toFixed(2) ?? "待估"} 元</b></p>
          <details><summary className="cursor-pointer py-1">手填平均净损失</summary>
            <Label htmlFor="universal-loss">每笔售后净损失（¥，含 CPC）</Label>
            <Input id="universal-loss" type="number" className="my-1 h-9" min="0" step="0.01" placeholder="留空按商品成本估算"
              value={settings.universalLossRMB ?? ""} onChange={(e) => onChange({ ...settings, universalLossRMB: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined })} />
            <p className="text-muted-foreground">填入平均金额后用于全部售后。多件装按整单分摊，清空后恢复自动估算。</p>
          </details>
        </div>
      ) : settings.mode === "overall" ? (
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
          <p className="text-xs text-muted-foreground">默认 10% 用于上架基准测算，5% 和 20% 用于对比风险。三档是可编辑的情景假设。有同类数据时，用已结束售后观察期的售后单量 ÷ 同一批原始下单量替换。</p>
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
          <AfterSalesFields id="after-sales-overall" label="总体售后" details={settings.overall} rubPerCny={rubPerCny} itemWeightGrams={input.weight} reference={reference} onChange={(value) => update("overall", value)} />
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">三类都除以同一批原始下单数。示例 2% 取消、3% 拒收、5% 退货，合计与 10% 基准一致。比例可随商品调整。</p>
          {detailHasBlank && <Button type="button" size="xs" variant="outline" className="min-h-8"
            onClick={() => onChange(fillAfterSalesDetailExample(settings))}>用示例补全空白比例</Button>}
          <AfterSalesFields id="after-sales-cancelled" label="发货前取消" cancelled details={{ handling: "estimate", ...settings.cancelled }} rubPerCny={rubPerCny} itemWeightGrams={input.weight} reference={reference} onChange={(value) => update("cancelled", value)} />
          <AfterSalesFields id="after-sales-refused" label="拒收／未取" details={settings.refused} rubPerCny={rubPerCny} itemWeightGrams={input.weight} reference={reference} onChange={(value) => update("refused", value)} />
          <AfterSalesFields id="after-sales-returned" label="签收后退货" details={settings.returned} rubPerCny={rubPerCny} itemWeightGrams={input.weight} reference={reference} onChange={(value) => update("returned", value)} />
        </>
      )}
      <p className="text-xs text-muted-foreground">比例为 0 时，该类不计入售后预估。</p>
      {issue && <p role="status" className="text-xs font-medium text-destructive">{issue}</p>}
    </div>
  );
}
