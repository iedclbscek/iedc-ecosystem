const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '');

async function requestForm(slug, suffix, options) {
  const response = await fetch(`${API_BASE}/api/public/forms/${encodeURIComponent(slug)}${suffix}`, {
    ...options,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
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
  if (data.status === 'pending' && typeof data.receiptToken === 'string' && data.receiptToken) return data;
  if (data.status === 'approved' || data.status === undefined) return { ...data, status: 'approved' };
  throw new Error('Invalid submission response.');
}

export async function getPublicFormReceipt(slug, token, signal) {
  const data = await requestForm(slug, `/receipts/${encodeURIComponent(token)}`, { signal });
  if (!['pending', 'approved', 'declined'].includes(data?.status)) throw new Error('Invalid receipt response.');
  return data;
}
