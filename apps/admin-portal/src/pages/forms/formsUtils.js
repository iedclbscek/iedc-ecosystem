export const pageSize = 20;

export function publicFormUrl(slug) {
  const origin = import.meta.env.VITE_MAIN_SITE_URL || 'https://iedclbscek.in';
  return new URL(`/forms/${encodeURIComponent(slug)}`, origin).href;
}

export function errorMessage(error, fallback) {
  return error?.response?.data?.message || fallback;
}
