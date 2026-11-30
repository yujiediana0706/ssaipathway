/**
 * 登录状态统一策略：以 Firebase 记录的登录时间（ID token 的 auth_time）为起点，
 * 固定保留 24 小时；期间刷新 token、访问网站都不会续期。
 * 前后端共用同一份规则，避免只清前端标记而后端仍放行。
 */
export const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 判断登录态是否已过期。
 * @param authTimeSeconds Firebase ID token 中的 auth_time（秒）；缺失时不做限制，避免误伤旧 token
 * @param nowMs 当前时间戳（毫秒），便于测试注入
 */
export function isAuthSessionExpired(
  authTimeSeconds: number | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!authTimeSeconds) return false;
  return nowMs - authTimeSeconds * 1000 >= AUTH_SESSION_TTL_MS;
}
