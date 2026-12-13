import api from './axios';

const base = '/admin/forms';

export async function fetchForms(params, signal) {
  return (await api.get(base, { params, signal })).data;
}

export async function createForm(clubId) {
  return (await api.post(base, clubId ? { clubId } : {})).data.form;
}

export async function fetchForm(id, signal) {
  return (await api.get(`${base}/${id}`, { signal })).data.form;
}

export async function saveForm(id, revision, definition) {
  return (await api.patch(`${base}/${id}`, { revision, definition })).data.form;
}

export async function changeFormStatus(id, revision, action) {
  return (await api.post(`${base}/${id}/${action}`, { revision })).data.form;
}

export async function fetchFormResponses(id, params, signal) {
  return (await api.get(`${base}/${id}/responses`, { params, signal })).data;
}

export async function reviewFormResponse(id, responseId, status) {
  return (await api.patch(`${base}/${id}/responses/${responseId}`, { status })).data.response;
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
