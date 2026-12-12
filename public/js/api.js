// api.js — all HTTP calls to the server. No DOM access here.

export class ApiError extends Error {
  constructor(status, message, fields = {}, extra = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
    Object.assign(this, extra);
  }
}

async function request(method, url, body) {
  const options = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    options.headers['Content-Type'] = 'application/json';
    if (body !== undefined) options.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that it is running and try again.');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { error, fields, ...extra } = data;
    throw new ApiError(res.status, error || `Request failed (${res.status})`, fields || {}, extra);
  }
  return data;
}

const qs = (params) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== 'all') s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : '';
};

export const api = {
  me: () => request('GET', '/api/auth/me'),
  login: (username, password) => request('POST', '/api/auth/login', { username, password }),
  logout: () => request('POST', '/api/auth/logout'),

  listMachines: (filters = {}) => request('GET', `/api/machines${qs(filters)}`),
  getMachine: (id) => request('GET', `/api/machines/${encodeURIComponent(id)}`),
  createMachine: (data) => request('POST', '/api/machines', data),
  updateMachine: (id, data) => request('PUT', `/api/machines/${encodeURIComponent(id)}`, data),
  deleteMachine: (id) => request('DELETE', `/api/machines/${encodeURIComponent(id)}`),

  listTickets: (filters = {}) => request('GET', `/api/tickets${qs(filters)}`),
  getTicket: (id) => request('GET', `/api/tickets/${encodeURIComponent(id)}`),
  createTicket: (data) => request('POST', '/api/tickets', data),
  updateTicket: (id, data) => request('PATCH', `/api/tickets/${encodeURIComponent(id)}`, data),
  cancelTicket: (id) => request('DELETE', `/api/tickets/${encodeURIComponent(id)}`)
};
