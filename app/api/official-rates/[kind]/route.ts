import { fetchOfficialRateWorkbook, type OfficialRateSource } from "@/lib/official-rate-fetch";
import { OFFICIAL_RATE_KINDS, type OfficialRateKind } from "@/lib/official-rate-types";

const officialHelp = "https://global-help.ozonru.cn";
export const maxDuration = 90;
const articlePaths: Record<OfficialRateKind, string> = {
  commission: "commissions/ozon-fees/commissions",
  thirdParty: "fulfillment/rfbs/logistic-settings/partner-delivery-ozon",
  ogl: "commissions/ozon-fees/ogl-rates",
};

function getOfficialSource(kind: OfficialRateKind): OfficialRateSource {
  const path = articlePaths[kind];
  const query = new URLSearchParams({ path, lang: "zh", region: "CHN" });
  return {
    kind,
    articleUrl: `${officialHelp}/zh/${path}/?region=CHN`,
    contentUrl: `${officialHelp}/document-manager-api/global-help/api/v3/document/public/by-path?${query}`,
  };
}

export async function GET(_request: Request, context: { params: Promise<{ kind: string }> }) {
  const { kind } = await context.params;
  if (!OFFICIAL_RATE_KINDS.some((item) => item === kind)) {
    return Response.json({ error: "不支持该费率类型" }, { status: 404 });
  }

  try {
    const result = await fetchOfficialRateWorkbook(getOfficialSource(kind as OfficialRateKind));
    const headers = new Headers({
      "cache-control": "no-store",
      "content-type": "application/octet-stream",
      "x-rate-filename": encodeURIComponent(result.fileName),
      "x-rate-article": result.articleUrl,
      "x-rate-download": result.downloadUrl,
      "x-rate-checked-at": new Date().toISOString(),
    });
    if (result.articleUpdatedAt) headers.set("x-rate-article-updated-at", result.articleUpdatedAt);
    return new Response(new Uint8Array(result.bytes), { headers });
  } catch (error) {
    const timeout = error instanceof Error && /^(AbortError|TimeoutError)$/.test(error.name);
    const message = timeout ? "官网响应超时，可稍后重试" : error instanceof Error ? error.message : "官网费率暂时无法获取";
    return Response.json({ error: message }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
