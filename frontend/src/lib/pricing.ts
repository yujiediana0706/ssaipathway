/** 教练定价展示：价格由教练自行设置，不再按内测免费处理 */
export interface CoachPricing {
  price_single: number | null;
  price_package_5: number | null;
  session_duration_min: number;
}

export function singlePriceLabel(c: CoachPricing): string | null {
  if (c.price_single == null) return null;
  return `¥${c.price_single} / ${c.session_duration_min === 30 ? 30 : 60} 分钟`;
}

export function packagePriceLabel(c: CoachPricing): string | null {
  if (c.price_package_5 == null) return null;
  return `5 次套餐 ¥${c.price_package_5}`;
}

/** 单行价格摘要：单次价 · 套餐价 */
export function coachPriceSummary(c: CoachPricing): string {
  const parts = [singlePriceLabel(c), packagePriceLabel(c)].filter(Boolean) as string[];
  return parts.join(" · ") || "价格待定";
}
