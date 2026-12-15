const KEY = 'migrasafe.apiKey';

export function getStoredKey(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function storeKey(key: string): void {
  try {
    localStorage.setItem(KEY, key);
  } catch {
    // storage can be unavailable in private modes; the UI still shows the key
  }
}

export function clearKey(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
