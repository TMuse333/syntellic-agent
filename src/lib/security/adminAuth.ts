/**
 * Operator login check (Basic auth, password = AGENT_ADMIN_PASSWORD).
 * Edge-safe (no Buffer), constant-time compare. Shared by the middleware and
 * by routes that need to know "is this the operator?" themselves.
 */

/** Constant-time string compare. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * True when the Authorization header carries the operator password.
 * Unset password: true in local dev only, false in production (fail closed).
 */
export function isAdminRequest(authorization: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  const password = env.AGENT_ADMIN_PASSWORD;
  if (!password) return env.NODE_ENV !== "production";
  if (!authorization?.startsWith("Basic ")) return false;
  let decoded = "";
  try {
    decoded = atob(authorization.slice(6).trim());
  } catch {
    return false;
  }
  if (!decoded.includes(":")) return false;
  return safeEqual(decoded.slice(decoded.indexOf(":") + 1), password);
}
