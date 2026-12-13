const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '');

async function requestForm(slug, suffix, options) {
  const response = await fetch(`${API_BASE}/api/public/forms/${encodeURIComponent(slug)}${suffix}`, {
    ...options,
    cache: 'no-store',
    credentials: 'omit',
  });
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (response.ok) throw error;
  }
  if (!response.ok) {
    const error = new Error(data?.message || 'The form request failed.');
    error.status = response.status;
    error.code = data?.code;
    error.fields = data?.errors;
    throw error;
  }
  return data;
}

export async function getPublicForm(slug, signal) {
  const { form } = await requestForm(slug, '', { signal });
  if (form?.slug !== slug || !Number.isInteger(form.version) || !Array.isArray(form.definition?.fields)) {
    throw new Error('Invalid form response.');
  }
  return form;
}

export async function submitPublicForm(slug, { version, answers }, signal) {
  const data = await requestForm(slug, '/submissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, answers }),
    signal,
  });
  if (data?.success !== true) throw new Error('Invalid submission response.');
  return data;
}
