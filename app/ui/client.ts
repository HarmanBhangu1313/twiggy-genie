export interface Profile { city: string; address: string; diet: string; allergens: string[]; budget: number | null }

/** Calls our own API. Any failure becomes an Error with a message fit for the page. */
export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await response.json().catch(() => null);
  if (response.status === 401 && !['login', 'signup'].includes(path)) { window.location.href = '/login'; return new Promise(() => {}); }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message ?? 'Something went wrong. Try again.'), { code: data?.error?.code });
  return data as T;
}
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');
