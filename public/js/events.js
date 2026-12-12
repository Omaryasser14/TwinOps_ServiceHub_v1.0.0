// events.js — user and browser events → state changes and API calls (via the loaders below).
// Uses event delegation on <main> and <header>, so listeners survive re-rendering.

import { api, ApiError } from './api.js';
import { getState, setState } from './state.js';
import { announce } from './render.js';

const POLL_MS = 15000;
let pollTimer = null;
let searchTimer = null;

// ---------------- Routing ----------------
export function parseHash(hash = location.hash) {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const q = Object.fromEntries(new URLSearchParams(query));
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0 || parts[0] === 'overview') return { name: 'overview', params: {}, query: q };
  if (parts[0] === 'login') return { name: 'login', params: {}, query: q };
  if (parts[0] === 'machines' && parts[1] === 'new') return { name: 'machine-new', params: {}, query: q };
  if (parts[0] === 'machines' && parts[1] && parts[2] === 'edit') return { name: 'machine-edit', params: { id: parts[1] }, query: q };
  if (parts[0] === 'machines' && parts[1]) return { name: 'machine', params: { id: parts[1] }, query: q };
  if (parts[0] === 'tickets' && parts[1] === 'new') return { name: 'ticket-new', params: {}, query: q };
  if (parts[0] === 'tickets' && parts[1]) return { name: 'ticket', params: { id: parts[1] }, query: q };
  if (parts[0] === 'tickets') return { name: 'tickets', params: {}, query: q };
  return { name: 'notfound', params: {}, query: q };
}

export const navigate = (hash) => { if (location.hash === hash) onRouteChange(); else location.hash = hash; };

/** Shows a one-time message on the next view. */
const flashNext = (type, text) => setState({ pendingFlash: { type, text } });

export async function onRouteChange() {
  const route = parseHash();
  const s = getState();
  stopPolling();

  if (!s.user && route.name !== 'login') {
    setState({ route: { name: 'login', params: {}, query: {} } });
    if (location.hash !== '#/login') history.replaceState(null, '', '#/login');
    return;
  }
  if (s.user && route.name === 'login') { navigate('#/overview'); return; }
  if ((route.name === 'machine-new' || route.name === 'machine-edit') && s.user.role !== 'engineer') {
    flashNext('error', 'Only maintenance engineers can add or edit machines.');
    navigate('#/overview');
    return;
  }

  // The flash survives exactly one route change.
  const flash = s.pendingFlash || null;
  const resets = {};
  if (route.name === 'ticket-new') {
    resets.ticketForm = { values: { machineId: route.query.machine || '' }, fieldErrors: {}, error: null, saving: false };
  }
  if (route.name === 'machine-new') {
    resets.machineForm = { mode: 'create', id: null, values: null, fieldErrors: {}, error: null, saving: false, loading: false };
  }
  setState({ ...resets, route, flash, pendingFlash: null });

  switch (route.name) {
    case 'overview': await loadOverview(); startPolling(); break;
    case 'machine': await loadMachine(route.params.id); break;
    case 'tickets': await Promise.all([loadMachineOptions(), loadTickets()]); break;
    case 'ticket': await loadTicket(route.params.id); break;
    case 'ticket-new': await loadMachineOptions(); break;
    case 'machine-edit': await loadMachineForEdit(route.params.id); break;
    default: break;
  }
}

function setPendingFlash(type, text) { setState({ pendingFlash: { type, text } }); }

// ---------------- Loaders (API → state) ----------------
function handleAuthError(err) {
  if (err instanceof ApiError && err.status === 401) {
    setState({ user: null, pendingFlash: { type: 'info', text: 'Your session has ended. Please log in again.' } });
    navigate('#/login');
    return true;
  }
  return false;
}

export async function loadOverview({ silent = false } = {}) {
  const { filters } = getState().overview;
  if (!silent) setState({ overview: { loading: true, error: null } });
  try {
    const data = await api.listMachines({ q: filters.q, status: filters.status });
    setState({ overview: { items: data.machines, loading: false, error: null, lastUpdated: data.generatedAt } });
    if (!silent) announce(`${data.count} machine${data.count === 1 ? '' : 's'} shown.`);
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ overview: { loading: false, error: err.message } });
  }
}

async function loadMachine(id) {
  setState({ machine: { id, data: null, loading: true, error: null } });
  try {
    const data = await api.getMachine(id);
    setState({ machine: { data, loading: false } });
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ machine: { loading: false, error: { status: err.status, message: err.message } } });
  }
}

async function loadMachineOptions() {
  try {
    const data = await api.listMachines();
    setState({ machineOptions: data.machines.map((m) => ({ id: m.id, name: m.name, active: m.active })) });
  } catch (err) { handleAuthError(err); }
}

export async function loadTickets() {
  const { filters } = getState().tickets;
  setState({ tickets: { loading: true, error: null } });
  try {
    const data = await api.listTickets(filters);
    setState({ tickets: { items: data.tickets, loading: false } });
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ tickets: { loading: false, error: err.message } });
  }
}

async function loadTicket(id, { keepMessage = false } = {}) {
  setState({ ticket: { id, loading: true, error: null, fieldErrors: {}, ...(keepMessage ? {} : { message: null, data: null }) } });
  try {
    const data = await api.getTicket(id);
    setState({ ticket: { data: data.ticket, loading: false } });
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ ticket: { loading: false, error: { status: err.status, message: err.message } } });
  }
}

async function loadMachineForEdit(id) {
  setState({ machineForm: { mode: 'edit', id, values: null, fieldErrors: {}, error: null, saving: false, loading: true } });
  try {
    const { machine } = await api.getMachine(id);
    setState({ machineForm: { loading: false, values: { name: machine.name, type: machine.type, minTempC: machine.minTempC, maxTempC: machine.maxTempC, active: machine.active } } });
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ machineForm: { loading: false, error: err.status === 404 ? 'This machine no longer exists.' : err.message } });
  }
}

// ---------------- Polling (overview only) ----------------
function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => { if (!document.hidden) loadOverview({ silent: true }); }, POLL_MS);
}
function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

// ---------------- Event wiring ----------------
export function bindEvents() {
  window.addEventListener('hashchange', onRouteChange);
  const main = document.getElementById('main');
  main.addEventListener('submit', onSubmit);
  main.addEventListener('input', onInput);
  main.addEventListener('change', onChange);
  main.addEventListener('reset', onReset);
  document.addEventListener('click', onClick);
}

function onInput(e) {
  const el = e.target;
  if (el.form?.id === 'overview-filters' && el.name === 'q') {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      setState({ overview: { filters: { ...getState().overview.filters, q: el.value } } });
      loadOverview();
    }, 250);
  }
  if (el.form?.id === 'ticket-filters' && el.name === 'q') {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      setState({ tickets: { filters: { ...getState().tickets.filters, q: el.value } } });
      loadTickets();
    }, 250);
  }
  if (el.form?.id === 'ticket-form') {
    // Keep form values in state so a re-render never loses what the user typed.
    setState({ ticketForm: { values: { ...getState().ticketForm.values, [el.name]: el.value } } });
    if (el.name === 'description') {
      const count = document.getElementById('nt-desc-count');
      if (count) count.textContent = `${el.value.trim().length} / 500`;
    }
  }
}

function onChange(e) {
  const el = e.target;
  if (el.form?.id === 'overview-filters') {
    if (el.name === 'status') { setState({ overview: { filters: { ...getState().overview.filters, status: el.value } } }); loadOverview(); }
    if (el.name === 'sort') { setState({ overview: { sort: el.value } }); announce(`Sorted by ${el.selectedOptions[0].textContent}.`); }
  }
  if (el.form?.id === 'ticket-filters' && el.name !== 'q') {
    setState({ tickets: { filters: { ...getState().tickets.filters, [el.name]: el.value } } });
    loadTickets().then(() => announce(`${getState().tickets.items.length} tickets shown.`));
  }
  if (el.form?.id === 'ticket-form') {
    setState({ ticketForm: { values: { ...getState().ticketForm.values, [el.name]: el.value } } });
  }
}

function onReset(e) {
  if (e.target.id === 'overview-filters') {
    setTimeout(() => { setState({ overview: { filters: { q: '', status: 'all' }, sort: 'severity' } }); loadOverview(); });
  }
  if (e.target.id === 'ticket-filters') {
    setTimeout(() => { setState({ tickets: { filters: { status: 'all', priority: 'all', machineId: 'all', q: '' } } }); loadTickets(); });
  }
}

async function onClick(e) {
  // Defect D3 fix: the skip link's href="#main" changed location.hash, which the hash router
  // treated as an unknown page. Move focus to <main> without touching the URL instead.
  if (e.target.closest('.skip-link')) {
    e.preventDefault();
    document.getElementById('main').focus();
    return;
  }
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const s = getState();
  if (action === 'logout') {
    try { await api.logout(); } catch { /* the session is gone either way */ }
    setState({ user: null, pendingFlash: { type: 'success', text: 'You have logged out.' } });
    navigate('#/login');
  }
  if (action === 'refresh-overview') { await loadOverview(); }
  if (action === 'assign-me') await patchTicket({ assignToMe: true }, 'Ticket assigned to you.');
  if (action === 'start-work') await patchTicket({ status: 'in_progress', assignToMe: true }, 'Status changed to In progress.');
  if (action === 'save-notes') {
    const notes = document.getElementById('rs-notes').value;
    await patchTicket({ resolutionNotes: notes }, 'Notes saved.');
  }
  if (action === 'cancel-ticket') {
    if (!window.confirm(`Cancel ticket #${s.ticket.data.id}? This deletes the request.`)) return;
    try {
      await api.cancelTicket(s.ticket.data.id);
      setPendingFlash('success', `Ticket #${s.ticket.data.id} was cancelled.`);
      navigate('#/tickets');
    } catch (err) {
      if (handleAuthError(err)) return;
      setState({ ticket: { message: { type: 'error', text: err.message } } });
    }
  }
  if (action === 'delete-machine') {
    const m = s.machine.data.machine;
    if (!window.confirm(`Delete ${m.name}? Its readings and resolved ticket history are deleted too.`)) return;
    try {
      await api.deleteMachine(m.id);
      setPendingFlash('success', `${m.name} was deleted.`);
      navigate('#/overview');
    } catch (err) {
      if (handleAuthError(err)) return;
      setState({ flash: { type: 'error', text: err.message } });
      announce(err.message);
    }
  }
}

async function patchTicket(body, successText) {
  const id = getState().ticket.data.id;
  setState({ ticket: { saving: true, message: null, fieldErrors: {} } });
  try {
    const { ticket } = await api.updateTicket(id, body);
    setState({ ticket: { data: ticket, saving: false, message: { type: 'success', text: successText } } });
    announce(successText);
  } catch (err) {
    if (handleAuthError(err)) return;
    setState({ ticket: { saving: false, fieldErrors: err.fields || {}, message: { type: 'error', text: err.message } } });
    announce(err.message);
    if (err.status === 409) await loadTicket(id, { keepMessage: true });
  }
}

async function onSubmit(e) {
  const form = e.target;
  e.preventDefault();

  if (form.id === 'login-form') {
    const username = form.username.value.trim();
    const password = form.password.value;
    setState({ loginBusy: true, loginError: null });
    try {
      const { user } = await api.login(username, password);
      setState({ user, loginBusy: false, loginError: null, flash: null });
      announce(`Logged in as ${user.displayName}.`);
      navigate('#/overview');
    } catch (err) {
      setState({ loginBusy: false, loginError: err.message });
      announce(err.message);
      form.password.value = '';
      form.username.focus();
    }
  }

  if (form.id === 'ticket-form') {
    const values = {
      machineId: form.machineId.value,
      faultType: form.faultType.value,
      priority: form.priority.value,
      observedTempC: form.observedTempC.value === '' ? null : form.observedTempC.value,
      description: form.description.value
    };
    // Light client-side check for fast feedback; the server re-validates everything.
    const fieldErrors = {};
    if (!values.machineId) fieldErrors.machineId = 'Select a machine.';
    if (!values.faultType) fieldErrors.faultType = 'Select a fault type.';
    if (!values.priority) fieldErrors.priority = 'Select a priority.';
    const len = values.description.trim().length;
    if (len < 10 || len > 500) fieldErrors.description = 'Description must be 10–500 characters.';
    if (Object.keys(fieldErrors).length) {
      setState({ ticketForm: { values, fieldErrors, error: 'Please correct the highlighted fields.' } });
      announce(`Form has ${Object.keys(fieldErrors).length} error(s). ${Object.values(fieldErrors).join(' ')}`);
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    setState({ ticketForm: { values, saving: true, fieldErrors: {}, error: null } });
    try {
      const { ticket } = await api.createTicket({ ...values, machineId: Number(values.machineId), observedTempC: values.observedTempC === null ? null : Number(values.observedTempC) });
      setState({ ticketForm: { saving: false, values: {} }, tickets: { highlightId: ticket.id, filters: { status: 'all', priority: 'all', machineId: 'all', q: '' } } });
      setPendingFlash('success', `Ticket #${ticket.id} created.`);
      announce(`Ticket #${ticket.id} created.`);
      navigate('#/tickets');
    } catch (err) {
      if (handleAuthError(err)) return;
      const msg = err.status === 409 ? err.message : (err.status === 400 ? 'Please correct the highlighted fields.' : err.message);
      setState({ ticketForm: { saving: false, fieldErrors: err.fields || {}, error: msg } });
      announce(`${msg} ${Object.values(err.fields || {}).join(' ')}`);
      (form.querySelector('[aria-invalid="true"]') || form.querySelector('#ticket-form-status .notice'))?.focus();
    }
  }

  if (form.id === 'resolve-form') {
    await patchTicket({ status: 'resolved', resolutionNotes: form.resolutionNotes.value }, 'Ticket resolved.');
  }

  if (form.id === 'machine-form') {
    const s = getState();
    const values = {
      name: form.name.value, type: form.type.value,
      minTempC: form.minTempC.value === '' ? null : Number(form.minTempC.value),
      maxTempC: form.maxTempC.value === '' ? null : Number(form.maxTempC.value),
      active: form.active.checked
    };
    setState({ machineForm: { saving: true, fieldErrors: {}, error: null } });
    try {
      const { machine } = s.route.name === 'machine-edit'
        ? await api.updateMachine(s.route.params.id, values)
        : await api.createMachine(values);
      setState({ machineForm: { saving: false } });
      setPendingFlash('success', `${machine.name} saved.`);
      navigate(`#/machines/${machine.id}`);
    } catch (err) {
      if (handleAuthError(err)) return;
      setState({ machineForm: { saving: false, fieldErrors: err.fields || {}, error: err.message } });
      announce(`${err.message} ${Object.values(err.fields || {}).join(' ')}`);
    }
  }
}
