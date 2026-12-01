"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EXCHANGE_RATE_CACHE_KEY, EXCHANGE_RATE_ENDPOINT, EXCHANGE_RATE_REFRESH_MS, parseExchangeRates, positiveRate, type ExchangeRateQuote } from "./exchange-rates";

export function useExchangeQuote(enabled: boolean) {
  const [quote, setQuote] = useState<ExchangeRateQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const lastAttempt = useRef(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(EXCHANGE_RATE_CACHE_KEY);
      const cached = saved ? JSON.parse(saved) as ExchangeRateQuote | null : null;
      const rubPerCny = positiveRate(cached?.rates?.rubPerCny);
      const rubPerEur = positiveRate(cached?.rates?.rubPerEur);
      const fetchedAt = positiveRate(cached?.fetchedAt);
      if (rubPerCny && rubPerEur && fetchedAt && fetchedAt <= Date.now()) {
        setQuote({ rates: { rubPerCny, rubPerEur }, fetchedAt });
        lastAttempt.current = fetchedAt;
      }
    } catch {
      // 浏览器存储不可用时仍可获取在线报价。
    }
  }, []);

  const refresh = useCallback(async (force = false) => {
    if (!enabled || request.current || (!force && Date.now() - lastAttempt.current < EXCHANGE_RATE_REFRESH_MS)) return;
    const controller = new AbortController();
    request.current = controller;
    lastAttempt.current = Date.now();
    setLoading(true);
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(EXCHANGE_RATE_ENDPOINT, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error(`汇率接口 HTTP ${response.status}`);
      const rates = parseExchangeRates(await response.json());
      if (request.current !== controller || controller.signal.aborted) return;
      const next = { rates, fetchedAt: Date.now() };
      setQuote((prev) => prev?.rates.rubPerCny === rates.rubPerCny && prev.rates.rubPerEur === rates.rubPerEur
        ? { rates: prev.rates, fetchedAt: next.fetchedAt }
        : next);
      setFailed(false);
      try { localStorage.setItem(EXCHANGE_RATE_CACHE_KEY, JSON.stringify(next)); } catch { /* 浏览器存储不可用 */ }
    } catch {
      if (request.current === controller) setFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const check = () => { if (!document.hidden) void refresh(); };
    const reconnect = () => { if (!document.hidden) void refresh(true); };
    check();
    const timer = window.setInterval(check, EXCHANGE_RATE_REFRESH_MS);
    window.addEventListener("focus", check);
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", check);
      if (request.current) {
        request.current.abort();
        request.current = null;
        lastAttempt.current = 0;
      }
    };
  }, [enabled, refresh]);

  return { quote, loading, failed, refresh };
}
