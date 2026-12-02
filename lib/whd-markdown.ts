// Ozon Global 中国区仓库转售建议折扣，核对日期 2026-12-02。
export const WHD_MARKDOWN_URL = "https://global-help.ozonru.cn/zh/products/price-reduction/?region=CHN";
export interface WhdMarkdown {
  category: string;
  condition: string;
}

export function getWhdDiscount(markdown?: WhdMarkdown): number | undefined {
  if (!markdown || !Object.hasOwn(WHD_DISCOUNTS, markdown.category)) return undefined;
  const index = WHD_CONDITIONS.findIndex((condition) => condition === markdown.condition);
  return WHD_DISCOUNTS[markdown.category][index];
}
export const WHD_CONDITIONS = ["尚可","良好","非常好","优良","像新的一样"] as const;
export const WHD_DISCOUNTS: Readonly<Record<string, readonly number[]>> = {
  "配饰": [50, 45, 30, 20, 15],
  "服装、鞋类": [50, 40, 20, 15, 10],
  "珠宝": [40, 30, 25, 15, 10],
  "汽车用品": [50, 40, 20, 10, 5],
  "书籍": [50, 45, 20, 15, 10],
  "家具": [50, 40, 20, 10, 5],
  "运动与休闲": [50, 40, 20, 10, 5],
  "建筑和装修": [50, 40, 20, 10, 5],
  "家居用品": [50, 40, 20, 15, 10],
  "药店": [50, 40, 20, 10, 5],
  "玩具": [50, 40, 25, 15, 10],
  "美容与健康": [50, 40, 20, 10, 5],
  "儿童和体育用品": [50, 40, 25, 15, 10],
  "宠物用品": [50, 40, 20, 15, 5],
  "爱好和创作": [50, 40, 25, 15, 10],
  "学习用品和文具": [50, 40, 25, 15, 10],
  "食品杂货及糖果制品": [50, 40, 20, 15, 10],
  "日化和洗衣用品": [50, 45, 30, 20, 15],
  "口腔卫生、剃须刀和刀片": [50, 45, 30, 20, 15],
  "婴儿食品": [50, 40, 20, 15, 10],
  "个人护理及儿童用品": [50, 45, 30, 20, 15],
  "饮料": [50, 40, 20, 15, 10],
  "新鲜食品": [50, 40, 25, 15, 10],
  "电子产品配件": [50, 40, 20, 10, 5],
  "大型家用电器": [50, 40, 25, 15, 10],
  "小型家用电器": [50, 40, 25, 15, 10],
  "笔记本电脑和台式电脑": [50, 40, 20, 15, 10],
  "智能手机和平板电脑": [30, 20, 15, 10, 5],
  "电视、音响设备和其他电子产品": [50, 40, 20, 15, 10],
  "所有其他商品类目": [30, 25, 15, 10, 5],
};
