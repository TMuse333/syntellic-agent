/** Sends JSON to one of this app's own routes and gives back its answer, or what went wrong in words. */
export async function sendJson<T>(method: "POST" | "PUT", url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string; data: Partial<T> }> {
  try {
    const answer = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await answer.json().catch(() => ({}))) as Partial<T> & { error?: string };
    if (answer.ok) return { ok: true, data: data as T };
    return { ok: false, error: data.error ?? `That didn't work (${answer.status})`, data };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Try again in a moment.", data: {} };
  }
}
