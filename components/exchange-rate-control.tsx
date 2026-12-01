"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { convertCurrency, positiveRate, type Currency, type ExchangeRateMode, type ExchangeRateQuote, type ExchangeRates } from "@/lib/exchange-rates";

const exchangeFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
const quoteTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const currencies: Currency[] = ["CNY", "RUB", "EUR"];

function RateField({ id, label, value, onChange }: {
  id: string;
  label: string;
  value?: number;
  onChange: (n: number | undefined) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type="number" step="any" min="0" placeholder="请输入正数"
        value={draft ?? (value === undefined ? "" : Number(value.toFixed(6)))}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          const rate = positiveRate(text);
          if (rate || !text) onChange(rate);
        }} />
    </div>
  );
}

export function ExchangeRateControl({ open, onOpenChange, mode, onModeChange, rates, onManualChange, quote, loading, failed, onRefresh }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ExchangeRateMode;
  onModeChange: (mode: ExchangeRateMode) => void;
  rates: ExchangeRates;
  onManualChange: (rates: ExchangeRates) => void;
  quote: ExchangeRateQuote | null;
  loading: boolean;
  failed: boolean;
  onRefresh: () => void;
}) {
  const [amount, setAmount] = useState("1");
  const [from, setFrom] = useState<Currency>("CNY");
  const cnyToEur = convertCurrency(1, "CNY", "EUR", rates);
  const auto = mode === "auto";
  const format = (value: number | undefined) => value === undefined ? "—" : exchangeFormat.format(value);
  const onlineStatus = loading ? "正在获取在线汇率…" : failed
    ? (quote ? "更新失败，正在使用上次获取的汇率。" : "在线汇率不可用，正在使用原有汇率。可切换手填。")
    : (quote ? "在线汇率已应用" : "等待获取在线汇率");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="compact" type="button" className="flex-shrink-0 gap-1.5" aria-label="汇率设置" title={auto ? onlineStatus : undefined}>
          汇率<span className="text-muted-foreground">{auto ? "自动" : "手填"}</span>
          {auto && failed && <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-600" />}
          <span className="hidden tabular-nums sm:inline">{format(rates.rubPerCny)} ₽</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md gap-3 overflow-y-auto rounded-lg p-4 sm:p-5">
        <div className="space-y-1 pr-6">
          <DialogTitle>汇率设置</DialogTitle>
          <DialogDescription>人民币、卢布、欧元同步换算。</DialogDescription>
        </div>
        <div role="group" aria-label="汇率模式" className="grid grid-cols-2 gap-2">
          <Button type="button" variant="segmented" aria-pressed={auto} data-active={auto} onClick={() => onModeChange("auto")}>自动更新</Button>
          <Button type="button" variant="segmented" aria-pressed={!auto} data-active={!auto} onClick={() => onModeChange("manual")}>手填汇率</Button>
        </div>
        {auto ? (
          <div className="rounded-md border border-border bg-secondary p-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span role="status" className={failed ? "text-amber-900" : "text-foreground"}>{onlineStatus}</span>
              <Button type="button" variant="outline" size="xs" disabled={loading} onClick={onRefresh} className="shrink-0 gap-1">
                <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />立即刷新
              </Button>
            </div>
            <p className="mt-1 text-muted-foreground">页面可见时每分钟查询一次。来源 <a className="text-primary underline" href="https://docs.cdp.coinbase.com/coinbase-app/track-apis/exchange-rates" target="_blank" rel="noreferrer">Coinbase</a>。</p>
            {quote && <p className="mt-1 text-muted-foreground">最近获取 {quoteTime.format(quote.fetchedAt)}（北京时间）</p>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <RateField id="manual-rub-per-cny" label="1 CNY = ? RUB" value={rates.rubPerCny}
              onChange={(rubPerCny) => { if (rubPerCny) onManualChange({ ...rates, rubPerCny }); }} />
            <RateField id="manual-rub-per-eur" label="1 EUR = ? RUB" value={rates.rubPerEur}
              onChange={(rubPerEur) => onManualChange({ ...rates, rubPerEur })} />
          </div>
        )}
        <dl className="grid grid-cols-3 gap-1.5 rounded-md border border-border bg-secondary p-2 text-xs tabular-nums">
          <div><dt className="text-muted-foreground">1 CNY</dt><dd>{format(rates.rubPerCny)} RUB</dd></div>
          <div><dt className="text-muted-foreground">1 EUR</dt><dd>{format(rates.rubPerEur)} RUB</dd></div>
          <div><dt className="text-muted-foreground">1 CNY</dt><dd>{format(cnyToEur)} EUR</dd></div>
        </dl>
        <div className="space-y-1.5">
          <Label htmlFor="exchange-amount" className="text-xs">换算金额</Label>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <Input id="exchange-amount" type="number" min="0" step="any" value={amount} onChange={(event) => setAmount(event.target.value)} />
            <select aria-label="原始货币" className="rounded-md border border-input bg-card px-2 text-sm" value={from} onChange={(event) => setFrom(event.target.value as Currency)}>
              {currencies.map((currency) => <option key={currency}>{currency}</option>)}
            </select>
          </div>
          <dl className="grid grid-cols-3 gap-1.5 text-xs tabular-nums">
            {currencies.map((to) => (
              <div className="min-w-0 break-all rounded-md bg-secondary p-2" key={to}>
                <dt className="text-muted-foreground">{to}</dt>
                <dd className="text-sm font-semibold">{format(convertCurrency(amount === "" ? NaN : Number(amount), from, to, rates))}</dd>
              </div>
            ))}
          </dl>
        </div>
      </DialogContent>
    </Dialog>
  );
}
