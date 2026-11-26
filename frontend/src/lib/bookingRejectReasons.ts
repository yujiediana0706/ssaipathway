/**
 * 教练拒绝预约时的预设理由。
 * 教练只能从中选择，不能自由输入；措辞保持礼貌，尽量不让学员感到受伤。
 * 最后一项为「其他」，由平台后续跟进说明。
 */
export const BOOKING_REJECT_REASONS = [
  { key: "schedule_conflict", label: "这个时间我刚好有安排，想和你另约一个时间" },
  { key: "fully_booked", label: "我近期的可预约时段已经排满，暂时接不了新的预约" },
  { key: "topic_mismatch", label: "这个话题不在我最熟悉的范围内，担心帮不到你" },
  { key: "better_match", label: "平台上有更匹配你需求的教练，建议你先看看 ta 的主页" },
  { key: "personal_capacity", label: "我最近个人事务较多，怕无法保证交流质量" },
  { key: "other", label: "其他原因，我会尽快和平台说明，也会帮你协调合适的教练" },
] as const;

export type BookingRejectReasonKey = (typeof BOOKING_REJECT_REASONS)[number]["key"];

export function isBookingRejectReasonKey(v: unknown): v is BookingRejectReasonKey {
  return typeof v === "string" && BOOKING_REJECT_REASONS.some((r) => r.key === v);
}

export function bookingRejectReasonLabel(key: string | null | undefined): string | null {
  if (!key) return null;
  return BOOKING_REJECT_REASONS.find((r) => r.key === key)?.label ?? null;
}
