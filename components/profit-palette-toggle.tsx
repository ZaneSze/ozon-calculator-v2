"use client";

import { ArrowUpDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export type ProfitPalette = "intl" | "cn";
const PALETTE_KEY = "ozon-profit-palette";
const PALETTE_EVENT = "ozon-profit-palette-change";

function readStoredPalette(): ProfitPalette {
  try {
    return localStorage.getItem(PALETTE_KEY) === "cn" ? "cn" : "intl";
  } catch {
    return "intl";
  }
}

export function useProfitPalette(): [ProfitPalette, (next: ProfitPalette) => void] {
  const [palette, setPaletteState] = useState<ProfitPalette>("intl");

  useEffect(() => {
    const sync = () => {
      const next = readStoredPalette();
      document.documentElement.dataset.profitPalette = next;
      setPaletteState(next);
    };
    sync();
    const onCustom = () => sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === PALETTE_KEY) sync();
    };
    window.addEventListener(PALETTE_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PALETTE_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setPalette = useCallback((next: ProfitPalette) => {
    document.documentElement.dataset.profitPalette = next;
    setPaletteState(next);
    try {
      localStorage.setItem(PALETTE_KEY, next);
    } catch {
      /* 忽略存储受限 */
    }
    window.dispatchEvent(new Event(PALETTE_EVENT));
  }, []);

  return [palette, setPalette];
}

export function ProfitPaletteToggle() {
  const [palette, setPalette] = useProfitPalette();
  const isIntl = palette === "intl";

  return (
    <Button
      type="button"
      variant="outline"
      size="compact"
      onClick={() => setPalette(isIntl ? "cn" : "intl")}
      title={isIntl ? "当前：盈利绿色 / 亏损红色（点击切换红盈绿亏）" : "当前：盈利红色 / 亏损绿色（点击切换绿盈红亏）"}
      className="gap-1.5"
    >
      <span
        aria-hidden="true"
        className={`inline-block h-2 w-2 rounded-full ${isIntl ? "bg-emerald-500" : "bg-red-500"}`}
      />
      <span>{isIntl ? "绿盈红亏" : "红盈绿亏"}</span>
      <ArrowUpDown className="h-3 w-3 opacity-60" aria-hidden="true" />
    </Button>
  );
}
