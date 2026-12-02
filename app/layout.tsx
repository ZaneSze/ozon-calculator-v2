import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { DataHubProvider } from "@/lib/data-hub-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "@/components/error-boundary";
import type { ReactNode } from "react";

const inter = Inter({ subsets: ["latin"] });

// 同步应用已保存的偏好，避免浅色页面和盈亏口径在水合前短暂闪现。
const initializeTheme = `(() => {
  let saved, palette;
  try {
    saved = localStorage.getItem("ozon-theme");
    palette = localStorage.getItem("ozon-profit-palette");
  } catch {}
  const mode = saved === "dark" || saved === "light" ? saved
    : (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.profitPalette = palette === "cn" ? "cn" : "intl";
})();`;

export const metadata: Metadata = {
  title: "Ozon rFBS 跨境精算系统",
  description: "精准还原真实利润、智能推荐防亏损阶梯定价、自动筛选最优物流",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: initializeTheme }} /></head>
      <body className={`${inter.className} antialiased`}>
        <ErrorBoundary>
          <DataHubProvider>
            <TooltipProvider>
              {children}
            </TooltipProvider>
          </DataHubProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
