import api from './axios';

const base = '/admin/forms';
const editorView = { params: { view: 'editor' } };

export async function fetchForms(params, signal) {
  return (await api.get(base, { params, signal })).data;
}

export async function createForm(clubId, templateId) {
  const body = { ...(clubId && { clubId }), ...(templateId && { templateId }) };
  return (await api.post(base, body)).data.form;
}

export async function fetchForm(id, signal) {
  return (await api.get(`${base}/${id}`, { ...editorView, signal })).data.form;
}

export async function saveForm(id, revision, definition) {
  return (await api.patch(`${base}/${id}`, { revision, definition }, editorView)).data.form;
}

export async function changeFormStatus(id, revision, action) {
  return (await api.post(`${base}/${id}/${action}`, { revision }, editorView)).data.form;
}

export async function fetchFormResponses(id, params, signal) {
  return (await api.get(`${base}/${id}/responses`, { params, signal })).data;
}

export async function reviewFormResponse(id, responseId, status) {
  return (await api.patch(`${base}/${id}/responses/${responseId}`, { status })).data.response;
}

export async function retryFormResponseEmail(id, responseId) {
  return (await api.post(`${base}/${id}/responses/${responseId}/retry-email`)).data.response;
}

export async function downloadFormResponses(id) {
  return (await api.get(`${base}/${id}/responses.csv`, { responseType: 'blob' })).data;
}

export async function fetchEventRegistration(eventId, signal) {
  return (await api.get(`${base}/event-registration/${eventId}`, { signal })).data.form;
}

export async function updateEventRegistration(eventId, formId, expectedFormId) {
  return (await api.put(`${base}/event-registration/${eventId}`, { formId, expectedFormId })).data.form;
}
