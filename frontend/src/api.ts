const KEY = 'fx-crypto.token';

export function getToken(): string | null { return sessionStorage.getItem(KEY); }
export function setToken(token: string | null): void {
  if (token) sessionStorage.setItem(KEY, token);
  else sessionStorage.removeItem(KEY);
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
      window.dispatchEvent(new Event('session-expired'));
    }
    throw new Error(data?.error ?? 'Request failed (' + response.status + ')');
  }
  return data as T;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

export function formatNumber(value: number): string {
  if (value === 0) return '0.00';
  const digits = Math.abs(value) >= 1000 ? 2 : Math.abs(value) >= 1 ? 4 : 6;
  return value.toLocaleString('en-US', {
    minimumFractionDigits: Math.abs(value) >= 1 ? 2 : 4,
    maximumFractionDigits: digits,
  });
}
