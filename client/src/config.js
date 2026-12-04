export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
export const apiUrl = (path) => `${API_BASE}${path}`;
export const apiFetchOptions = (opts = {}) => ({
  credentials: API_BASE ? 'include' : 'same-origin',
  ...opts,
});
