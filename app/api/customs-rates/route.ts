import { fetchCustomsExchangeRates } from "@/lib/customs-exchange-rates";

export async function GET() {
  try {
    const rates = await fetchCustomsExchangeRates();
    return Response.json(rates, { headers: { "cache-control": "no-cache" } });
  } catch (error) {
    const timeout = error instanceof Error && /^(?:TimeoutError|AbortError)$/.test(error.name);
    const message = timeout ? "查询俄罗斯央行汇率超时" : "无法获取俄罗斯央行有效日汇率";
    return Response.json({ error: message }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
