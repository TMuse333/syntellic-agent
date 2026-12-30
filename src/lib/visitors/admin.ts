/** Small helpers for the visitor routes and page behind the login. */
import { isObject } from "./http";

/**
 * A JSON object, or null. Only when it was sent as JSON: a browser asks first
 * before another site may send that, so no other page can press these buttons
 * with the operator's login.
 */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return null;
  const body: unknown = await request.json().catch(() => null);
  return isObject(body) ? body : null;
}

/** Where this app is reached, for the script line: the preview's own address on a preview. */
export function appOrigin(headers: Headers): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const isLocal = /^(?:localhost|127\.0\.0\.1)(?::|$)/.test(host);
  return `${headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? (isLocal ? "http" : "https")}://${host}`;
}
