export const OFFICIAL_RATE_KINDS = ["commission", "thirdParty", "ogl"] as const;
export type OfficialRateKind = (typeof OFFICIAL_RATE_KINDS)[number];

export const OFFICIAL_RATE_LABELS: Record<OfficialRateKind, string> = {
  commission: "销售佣金",
  thirdParty: "第三方物流",
  ogl: "官方 OGL 物流",
};

export interface OfficialRateOrigin {
  kind: OfficialRateKind;
  articleUrl: string;
  downloadUrl: string;
  checkedAt: string;
  articleUpdatedAt?: string;
}
