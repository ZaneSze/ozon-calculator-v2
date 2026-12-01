"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

type Theme = "light" | "dark";
const preferenceKey = "ozon-theme";
const darkPreference = "(prefers-color-scheme: dark)";

function storedTheme(): Theme | null {
  try {
    const theme = localStorage.getItem(preferenceKey);
    return theme === "dark" || theme === "light" ? theme : null;
  } catch {
    return null;
  }
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("light");
  const preference = useRef<Theme | null>(null);

  useEffect(() => {
    const media = window.matchMedia(darkPreference);
    const sync = () => {
      const mode = preference.current ?? (media.matches ? "dark" : "light");
      document.documentElement.dataset.theme = mode;
      setTheme(mode);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== preferenceKey) return;
      preference.current = storedTheme();
      sync();
    };

    preference.current = storedTheme();
    sync();
    media.addEventListener("change", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const label = theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
  return (
    <Button type="button" variant="outline" size="iconXs" className="shrink-0"
      aria-label={label} title={label}
      onClick={() => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        preference.current = next;
        document.documentElement.dataset.theme = next;
        setTheme(next);
        try { localStorage.setItem(preferenceKey, next); } catch { /* 当前会话仍然保留选中的主题。 */ }
      }}
    >
      <Moon aria-hidden="true" className="theme-icon-moon h-4 w-4" />
      <Sun aria-hidden="true" className="theme-icon-sun h-4 w-4" />
    </Button>
  );
}
