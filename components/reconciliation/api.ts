/** Small fetch helpers for the reconciliation components. */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; body: { error?: string; code?: string } | null };

export const sendJson = async <T,>(url: string, body: unknown, method = "POST"): Promise<ApiResult<T>> => {
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const json = (await response.json().catch(() => null)) as T | { error?: string; code?: string } | null;
    if (!response.ok) return { ok: false, body: json as { error?: string; code?: string } | null };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, body: null };
  }
};

export const sendForm = async <T,>(url: string, form: FormData): Promise<ApiResult<T>> => {
  try {
    const response = await fetch(url, { method: "POST", body: form });
    const json = (await response.json().catch(() => null)) as T | { error?: string; code?: string } | null;
    if (!response.ok) return { ok: false, body: json as { error?: string; code?: string } | null };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, body: null };
  }
};
