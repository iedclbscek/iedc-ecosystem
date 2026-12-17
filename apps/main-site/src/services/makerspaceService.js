const apiOrigin = import.meta.env?.VITE_API_URL || (import.meta.env?.DEV ? 'http://localhost:5000' : '');

async function post(path, body) {
  // Fetch sets a CORS-safelisted content type for URLSearchParams.
  const fields = new URLSearchParams();
  for (const [field, value] of Object.entries(body)) {
    if (value != null) fields.set(field, value);
  }
  const response = await fetch(`${apiOrigin.replace(/\/$/, '')}/api/makerspace/${path}`, {
    method: 'POST',
    credentials: 'omit',
    body: fields,
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const retryAfter = Number(response.headers.get('Retry-After') ?? data?.retryAfterSeconds);
    throw Object.assign(new Error('The Makerspace request failed.'), {
      status: response.status,
      code: data?.code,
      retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 5,
    });
  }
  return data;
}

export function findMakerspaceMember(identifier) {
  return post('lookup', { identifier });
}

export function recordMakerspaceVisit(identifier, action, confirmation) {
  return post('visit', { identifier, action, confirmation });
}

export function getMakerspaceVisitorStatus(token) {
  return post('visitor/status', { token });
}

export function recordMakerspaceVisitorVisit(body) {
  return post('visitor/visit', body);
}
