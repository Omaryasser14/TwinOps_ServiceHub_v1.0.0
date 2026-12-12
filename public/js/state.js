// state.js — the single explicit application state, its update function and derived-data selectors.
// Views never keep their own copies of data: events change state, render() reads state.

const listeners = new Set();

const initialState = () => ({
  user: null,                 // { id, username, displayName, role } from the server session
  route: { name: 'loading', params: {}, query: {} },
  flash: null,                // { type: 'success'|'error'|'info', text } shown once on the next view
  overview: { filters: { q: '', status: 'all' }, sort: 'severity', items: [], loading: false, error: null, lastUpdated: null },
  machine: { id: null, data: null, loading: false, error: null },
  tickets: { filters: { status: 'all', priority: 'all', machineId: 'all', q: '' }, items: [], loading: false, error: null, highlightId: null },
  ticket: { id: null, data: null, loading: false, error: null, saving: false, fieldErrors: {}, message: null },
  ticketForm: { values: {}, fieldErrors: {}, error: null, saving: false },
  machineForm: { mode: 'create', id: null, values: null, fieldErrors: {}, error: null, saving: false, loading: false },
  machineOptions: []          // machines for the ticket form <select> and the tickets filter
});

let state = initialState();

export const getState = () => state;

/** Applies a partial update (shallow merge per top-level slice) and notifies the renderer. */
export function setState(patch) {
  const next = { ...state };
  for (const [key, value] of Object.entries(patch)) {
    const isSlice = value && typeof value === 'object' && !Array.isArray(value) && state[key] && typeof state[key] === 'object' && !Array.isArray(state[key]);
    next[key] = isSlice ? { ...state[key], ...value } : value;
  }
  state = next;
  listeners.forEach((fn) => fn(state));
}

export const subscribe = (fn) => listeners.add(fn);
export const resetState = () => { state = initialState(); };

// ---------------- Derived data (pure functions of state) ----------------

const SEVERITY = { out_of_range: 0, warning: 1, no_data: 2, normal: 3 };

/** Machines in display order: most severe first (default) or alphabetical. */
export function selectVisibleMachines(s) {
  const items = [...s.overview.items];
  if (s.overview.sort === 'name') return items.sort((a, b) => a.name.localeCompare(b.name));
  return items.sort((a, b) => (SEVERITY[a.status] - SEVERITY[b.status]) || (b.openTickets - a.openTickets) || a.name.localeCompare(b.name));
}

/** Count of visible machines per status, for the summary chips. */
export function selectStatusSummary(s) {
  const counts = { normal: 0, warning: 0, out_of_range: 0, no_data: 0 };
  for (const m of s.overview.items) counts[m.status] += 1;
  const openTickets = s.overview.items.reduce((sum, m) => sum + m.openTickets, 0);
  return { counts, total: s.overview.items.length, openTickets };
}

export const isEngineer = (s) => s.user?.role === 'engineer';

/** What the current user may do with the loaded ticket (mirrors the server rules; the server still decides). */
export function selectTicketPermissions(s) {
  const t = s.ticket.data;
  if (!t || !s.user) return { canProgress: false, canResolve: false, canAssign: false, canCancel: false, locked: true };
  const engineer = isEngineer(s);
  const locked = t.status === 'resolved';
  return {
    locked,
    canAssign: engineer && !locked && t.assignedTo !== s.user.id,
    canProgress: engineer && t.status === 'open',
    canResolve: engineer && t.status === 'in_progress',
    canCancel: t.createdBy === s.user.id && t.status === 'open'
  };
}

/** Description length shown under the textarea (server limit 10–500 after trimming). */
export const descriptionLength = (text) => (text || '').trim().length;
