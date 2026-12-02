export function getProfitTextClass(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "text-muted-foreground";
  }
  return value >= 0 ? "text-profit-pos" : "text-profit-neg";
}
