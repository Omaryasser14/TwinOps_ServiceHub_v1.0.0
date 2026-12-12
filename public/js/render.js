// render.js — turns state into DOM. Only textContent/attributes are used for data (never innerHTML),
// so user-entered text cannot inject markup. No fetch calls and no event listeners here.

import {
  selectVisibleMachines, selectStatusSummary, selectTicketPermissions, isEngineer, descriptionLength
} from './state.js';

// ---------------- Labels & formatters ----------------
export const STATUS_LABEL = { normal: 'Normal', warning: 'Warning', out_of_range: 'Out of range', no_data: 'No data' };
export const TICKET_STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
export const FAULT_LABEL = {
  overheating: 'Overheating', under_temperature: 'Under-temperature', slow_warmup: 'Slow warm-up',
  mechanical: 'Mechanical', other: 'Other'
};
export const TYPE_LABEL = { heating: 'Heating', forming: 'Forming', cooling: 'Cooling / output', other: 'Other' };
const PRIORITY_LABEL = { low: 'Low', medium: 'Medium', high: 'High' };

const fmtTemp = (t) => (t === null || t === undefined ? '—' : `${Number(t).toFixed(1)} °C`);
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
function fmtAgo(iso) {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// ---------------- DOM helper ----------------
/** h('a', { href: '#/x', class: 'btn' }, 'text', childNode) — text children become text nodes. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = Boolean(v);
    // Defect D1 fix: the CSP (style-src 'self') blocks style="" attributes, so inline styles
    // must be applied through the CSSOM (el.style), which CSP allows.
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}
const $ = (sel, root = document) => root.querySelector(sel);

export const statusBadge = (status) => h('span', { class: `badge badge-${status}` }, STATUS_LABEL[status] || status);
export const ticketBadge = (status) => h('span', { class: `badge badge-${status}` }, TICKET_STATUS_LABEL[status] || status);
const priorityText = (p) => h('span', { class: `prio prio-${p}` }, PRIORITY_LABEL[p] || p);

export function announce(text) {
  const el = $('#announcer');
  el.textContent = '';
  // A new text node after a tick makes screen readers repeat identical messages.
  setTimeout(() => { el.textContent = text; }, 50);
}

function notice(type, text, { focus = false } = {}) {
  const el = h('div', { class: `notice notice-${type}`, role: type === 'error' ? 'alert' : 'status', tabindex: focus ? '-1' : null }, text);
  return el;
}

function field({ id, label, required, hint, control, error, counter }) {
  const errId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  control.id = id;
  if (required) control.setAttribute('aria-required', 'true');
  control.setAttribute('aria-describedby', [hintId, errId].filter(Boolean).join(' '));
  if (error) control.setAttribute('aria-invalid', 'true');
  return h('div', { class: 'field', 'data-field': control.name },
    h('label', { for: id }, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    hint ? h('span', { class: 'hint', id: hintId }, hint) : null,
    control,
    counter || null,
    h('span', { class: 'field-error', id: errId }, error || ''));
}

function select(name, options, current, extra = {}) {
  return h('select', { name, ...extra },
    options.map(([value, label]) => h('option', { value, selected: String(current) === String(value) }, label)));
}

/** Shows field-level errors next to inputs inside a form (used after a 400 response). */
export function applyFieldErrors(form, fieldErrors = {}) {
  form.querySelectorAll('[data-field]').forEach((wrap) => {
    const name = wrap.getAttribute('data-field');
    const control = wrap.querySelector('input, select, textarea');
    const errEl = wrap.querySelector('.field-error');
    const msg = fieldErrors[name] || '';
    errEl.textContent = msg;
    if (msg) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
  });
}

// ---------------- Shell (header/nav) ----------------
function renderShell(state) {
  const nav = $('.main-nav');
  const userBox = $('.user-box');
  const loggedIn = Boolean(state.user);
  nav.hidden = !loggedIn;
  userBox.hidden = !loggedIn;
  if (loggedIn) {
    const nameEl = $('#user-name');
    nameEl.replaceChildren(state.user.displayName, h('span', { class: 'role-tag' }, state.user.role));
  }
  const current = { overview: 'overview', machine: 'overview', 'machine-new': 'overview', 'machine-edit': 'overview',
    tickets: 'tickets', ticket: 'tickets', 'ticket-new': 'ticket-new' }[state.route.name];
  nav.querySelectorAll('a[data-nav]').forEach((a) => {
    if (a.dataset.nav === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

// ---------------- View registry: mount (once per route) + update (on every state change) ----------------
let mountedKey = null;

export function render(state) {
  renderShell(state);
  const main = $('#main');
  const key = `${state.route.name}:${state.route.params.id || ''}`;
  const view = VIEWS[state.route.name] || VIEWS.notfound;
  if (key !== mountedKey) {
    mountedKey = key;
    main.replaceChildren();
    view.mount(main, state);
    const heading = main.querySelector('h1');
    if (heading && state.route.name !== 'loading') {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: false });
      document.title = `${heading.textContent} · TwinOps ServiceHub`;
    }
  }
  view.update?.(main, state);
}

export const forceRemount = () => { mountedKey = null; };

function flashNode(state) {
  return state.flash ? notice(state.flash.type, state.flash.text) : null;
}

const VIEWS = {
  loading: { mount(main) { main.append(h('p', { class: 'loading-line' }, 'Loading…')); } },

  // ---------------- Login ----------------
  login: {
    mount(main, state) {
      const form = h('form', { id: 'login-form', novalidate: true, 'aria-describedby': 'login-error' },
        field({ id: 'login-username', label: 'Username', required: true,
          control: h('input', { type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' }) }),
        field({ id: 'login-password', label: 'Password', required: true,
          control: h('input', { type: 'password', name: 'password', autocomplete: 'current-password' }) }),
        h('div', { id: 'login-error', 'aria-live': 'assertive' }),
        h('button', { type: 'submit', class: 'btn', style: 'width:100%' }, 'Log in'));
      main.append(h('div', { class: 'login-wrap' },
        h('div', { class: 'panel' },
          h('h1', {}, 'Log in'),
          h('p', { class: 'muted' }, 'Operators report faults; maintenance engineers handle them.'),
          flashNode(state),
          form,
          h('p', { class: 'demo-hint muted' },
            'Demo accounts: sara.op / youssef.op (operator), nour.eng / hassan.eng (engineer). ',
            'The password is DEMO_PASSWORD in your local .env file.'))));
    },
    update(main, state) {
      const box = $('#login-error', main);
      const err = state.loginError;
      box.replaceChildren(err ? notice('error', err) : '');
      const btn = $('#login-form button[type=submit]', main);
      btn.disabled = Boolean(state.loginBusy);
      btn.textContent = state.loginBusy ? 'Logging in…' : 'Log in';
    }
  },

  // ---------------- J1: Line overview ----------------
  overview: {
    mount(main, state) {
      const f = state.overview.filters;
      main.append(
        h('div', { class: 'page-head' },
          h('div', {}, h('h1', {}, 'Line overview'),
            h('p', {}, 'Latest digital-twin temperature of each machine compared with its safe operating band.')),
          isEngineer(state) ? h('a', { class: 'btn btn-secondary', href: '#/machines/new' }, 'Add machine') : null),
        h('div', { id: 'overview-flash' }),
        h('form', { id: 'overview-filters', class: 'toolbar', role: 'search', 'aria-label': 'Filter machines' },
          field({ id: 'ov-q', label: 'Search by machine name',
            control: h('input', { type: 'search', name: 'q', value: f.q, placeholder: 'e.g. heating', autocomplete: 'off' }) }),
          field({ id: 'ov-status', label: 'Status',
            control: select('status', [['all', 'All statuses'], ['warning,out_of_range', 'Needs attention'], ['normal', 'Normal'],
              ['warning', 'Warning'], ['out_of_range', 'Out of range'], ['no_data', 'No data']], f.status) }),
          field({ id: 'ov-sort', label: 'Sort by',
            control: select('sort', [['severity', 'Most severe first'], ['name', 'Name (A–Z)']], state.overview.sort) }),
          h('div', { class: 'btn-row' },
            h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'refresh-overview' }, 'Refresh'),
            h('button', { type: 'reset', class: 'btn btn-ghost' }, 'Clear'))),
        h('div', { id: 'overview-meta', class: 'toolbar-meta' }),
        h('ul', { id: 'overview-summary', class: 'summary-chips', 'aria-label': 'Status summary of listed machines' }),
        h('div', { id: 'overview-results', 'aria-live': 'polite', 'aria-busy': 'false' }));
    },
    update(main, state) {
      const o = state.overview;
      $('#overview-flash', main).replaceChildren(flashNode(state) || '');
      const results = $('#overview-results', main);
      results.setAttribute('aria-busy', String(o.loading));

      $('#overview-meta', main).replaceChildren(
        h('span', {}, o.lastUpdated ? `Updated ${fmtTime(o.lastUpdated)} · refreshes every 15 s` : (o.loading ? 'Loading…' : '')),
        h('span', {}, `${o.items.length} machine${o.items.length === 1 ? '' : 's'} shown`));

      const sum = selectStatusSummary(state);
      $('#overview-summary', main).replaceChildren(
        ...['out_of_range', 'warning', 'normal', 'no_data'].filter((k) => sum.counts[k] > 0)
          .map((k) => h('li', {}, h('span', { class: `badge badge-${k}` }, `${sum.counts[k]} ${STATUS_LABEL[k]}`))),
        h('li', {}, h('span', { class: 'badge badge-open' }, `${sum.openTickets} open ticket${sum.openTickets === 1 ? '' : 's'}`)));

      if (o.error) { results.replaceChildren(notice('error', o.error)); return; }
      if (o.loading && !o.items.length) { results.replaceChildren(h('p', { class: 'loading-line' }, 'Loading machines…')); return; }
      const machines = selectVisibleMachines(state);
      if (!machines.length) {
        results.replaceChildren(h('div', { class: 'empty-state', role: 'status' },
          h('strong', {}, 'No machines match these filters.'),
          'Try a different search term or choose “All statuses”.'));
        return;
      }
      results.replaceChildren(h('ul', { class: 'machine-grid' }, machines.map(machineCard)));
    }
  },

  // ---------------- Machine detail ----------------
  machine: {
    mount(main) { main.append(h('div', { id: 'machine-content' }, h('h1', {}, 'Machine'), h('p', { class: 'loading-line' }, 'Loading…'))); },
    update(main, state) {
      const box = $('#machine-content', main);
      const { data, error, loading } = state.machine;
      const crumbs = h('p', { class: 'breadcrumb' }, h('a', { href: '#/overview' }, '← Line overview'));
      if (error) {
        box.replaceChildren(crumbs, h('h1', { tabindex: '-1' }, error.status === 404 ? 'Machine not found' : 'Could not load machine'),
          notice('error', error.status === 404 ? `No machine with id “${state.route.params.id}” exists. It may have been deleted.` : error.message));
        return;
      }
      if (loading && !data) return;
      if (!data) return;
      const m = data.machine;
      const heading = $('h1', box);
      const hadFocus = document.activeElement === heading;
      const newHeading = h('h1', { tabindex: '-1' }, m.name);
      box.replaceChildren(
        crumbs,
        h('div', { class: 'page-head' },
          h('div', {}, newHeading,
            h('p', {}, `${TYPE_LABEL[m.type]} · safe band ${m.minTempC}–${m.maxTempC} °C`, m.active ? '' : ' · inactive')),
          h('div', { class: 'btn-row' },
            m.active ? h('a', { class: 'btn', href: `#/tickets/new?machine=${m.id}` }, 'Report a fault') : null,
            isEngineer(state) ? h('a', { class: 'btn btn-secondary', href: `#/machines/${m.id}/edit` }, 'Edit machine') : null,
            isEngineer(state) ? h('button', { type: 'button', class: 'btn btn-danger', 'data-action': 'delete-machine', 'data-id': m.id }, 'Delete') : null)),
        h('div', { id: 'machine-flash' }, flashNode(state)),
        h('div', { class: 'detail-grid' },
          h('section', { class: 'panel', 'aria-labelledby': 'cond-h' },
            h('h2', { id: 'cond-h' }, 'Current condition'),
            h('div', { class: 'card-top' }, h('div', { class: 'temp-big' }, fmtTemp(m.latestTempC)), statusBadge(m.status)),
            bandBar(m),
            staleNote(m),
            h('dl', { class: 'meta-list' },
              h('dt', {}, 'Last reading'), h('dd', {}, m.latestRecordedAt ? `${fmtDateTime(m.latestRecordedAt)} (${fmtAgo(m.latestRecordedAt)})` : 'No readings yet'),
              h('dt', {}, 'Open tickets'), h('dd', {}, String(m.openTickets)),
              h('dt', {}, 'Status rule'), h('dd', {}, 'Warning within 10 % of the band width from either limit'))),
          h('section', { class: 'panel', 'aria-labelledby': 'tk-h' },
            h('h2', { id: 'tk-h' }, 'Ticket history'),
            data.tickets.length ? ticketTable(data.tickets, { caption: null, showMachine: false })
              : h('p', { class: 'muted' }, 'No maintenance tickets for this machine yet.'))),
        h('section', { class: 'panel', 'aria-labelledby': 'rd-h' },
          h('h2', { id: 'rd-h' }, `Last ${data.readings.length} readings`),
          data.readings.length ? readingsTable(data.readings) : h('p', { class: 'muted' }, 'No readings recorded.')));
      if (hadFocus) newHeading.focus();
    }
  },

  // ---------------- Machine create / edit (engineers) ----------------
  'machine-new': machineFormView(),
  'machine-edit': machineFormView(),

  // ---------------- J1/J3 Tickets list ----------------
  tickets: {
    mount(main, state) {
      const f = state.tickets.filters;
      main.append(
        h('div', { class: 'page-head' },
          h('div', {}, h('h1', {}, 'Maintenance tickets'), h('p', {}, 'Newest first. Engineers open a ticket to progress or resolve it.')),
          h('a', { class: 'btn', href: '#/tickets/new' }, 'New request')),
        h('div', { id: 'tickets-flash' }),
        h('form', { id: 'ticket-filters', class: 'toolbar tickets', role: 'search', 'aria-label': 'Filter tickets' },
          field({ id: 'tf-q', label: 'Search', control: h('input', { type: 'search', name: 'q', value: f.q, placeholder: 'Description or machine', autocomplete: 'off' }) }),
          field({ id: 'tf-status', label: 'Status', control: select('status', [['all', 'All'], ['open,in_progress', 'Not resolved'], ['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved']], f.status) }),
          field({ id: 'tf-priority', label: 'Priority', control: select('priority', [['all', 'All'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], f.priority) }),
          field({ id: 'tf-machine', label: 'Machine', control: select('machineId', [['all', 'All machines']], f.machineId) }),
          h('div', { class: 'btn-row' }, h('button', { type: 'reset', class: 'btn btn-ghost' }, 'Clear'))),
        h('div', { id: 'tickets-results', 'aria-live': 'polite' }));
    },
    update(main, state) {
      const t = state.tickets;
      $('#tickets-flash', main).replaceChildren(flashNode(state) || '');
      fillMachineSelect($('#tf-machine', main), state.machineOptions, t.filters.machineId, [['all', 'All machines']]);
      const box = $('#tickets-results', main);
      box.setAttribute('aria-busy', String(t.loading));
      if (t.error) { box.replaceChildren(notice('error', t.error)); return; }
      if (t.loading && !t.items.length) { box.replaceChildren(h('p', { class: 'loading-line' }, 'Loading tickets…')); return; }
      if (!t.items.length) {
        box.replaceChildren(h('div', { class: 'empty-state', role: 'status' }, h('strong', {}, 'No tickets match these filters.'), 'Clear the filters to see all tickets.'));
        return;
      }
      box.replaceChildren(h('p', { class: 'muted' }, `${t.items.length} ticket${t.items.length === 1 ? '' : 's'}`),
        ticketTable(t.items, { showMachine: true, highlightId: t.highlightId }));
    }
  },

  // ---------------- J2: New maintenance request ----------------
  'ticket-new': {
    mount(main, state) {
      const v = state.ticketForm.values;
      const desc = h('textarea', { name: 'description', maxlength: '500', rows: '5' });
      desc.value = v.description || '';
      const form = h('form', { id: 'ticket-form', novalidate: true },
        h('div', { id: 'ticket-form-status', 'aria-live': 'assertive' }),
        field({ id: 'nt-machine', label: 'Machine', required: true, control: select('machineId', [['', 'Select a machine…']], v.machineId || '') }),
        h('div', { class: 'form-grid two' },
          field({ id: 'nt-fault', label: 'Fault type', required: true,
            control: select('faultType', [['', 'Select a fault type…'], ...Object.entries(FAULT_LABEL)], v.faultType || '') }),
          field({ id: 'nt-priority', label: 'Priority', required: true,
            control: select('priority', [['', 'Select a priority…'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], v.priority || '') })),
        field({ id: 'nt-temp', label: 'Observed temperature (°C)', hint: 'Optional. A number between 0 and 400.',
          control: h('input', { type: 'number', name: 'observedTempC', min: '0', max: '400', step: '0.1', inputmode: 'decimal', value: v.observedTempC ?? '' }) }),
        field({ id: 'nt-desc', label: 'Description', required: true, hint: 'What did you see? 10–500 characters.',
          control: desc, counter: h('span', { class: 'counter', id: 'nt-desc-count', 'aria-live': 'off' }, `${descriptionLength(desc.value)} / 500`) }),
        h('div', { class: 'btn-row' },
          h('button', { type: 'submit', class: 'btn' }, 'Submit request'),
          h('a', { class: 'btn btn-ghost', href: '#/tickets' }, 'Cancel')));
      main.append(
        h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'New maintenance request'),
          h('p', {}, 'Raise a fault against a specific machine. Fields marked * are required.'))),
        h('div', { class: 'panel panel-narrow' }, form));
    },
    update(main, state) {
      const tf = state.ticketForm;
      const form = $('#ticket-form', main);
      fillMachineSelect($('#nt-machine', main), state.machineOptions.filter((m) => m.active), tf.values.machineId || '', [['', 'Select a machine…']]);
      applyFieldErrors(form, tf.fieldErrors);
      const status = $('#ticket-form-status', main);
      status.replaceChildren(tf.error ? notice('error', tf.error) : '');
      const btn = $('button[type=submit]', form);
      btn.disabled = tf.saving;
      btn.textContent = tf.saving ? 'Submitting…' : 'Submit request';
    }
  },

  // ---------------- J3: Ticket detail ----------------
  ticket: {
    mount(main) { main.append(h('div', { id: 'ticket-content' }, h('h1', {}, 'Ticket'), h('p', { class: 'loading-line' }, 'Loading…'))); },
    update(main, state) {
      const box = $('#ticket-content', main);
      const { data: t, error } = state.ticket;
      const crumbs = h('p', { class: 'breadcrumb' }, h('a', { href: '#/tickets' }, '← All tickets'));
      if (error) {
        box.replaceChildren(crumbs, h('h1', { tabindex: '-1' }, error.status === 404 ? 'Ticket not found' : 'Could not load ticket'),
          notice('error', error.status === 404 ? `Ticket #${state.route.params.id} does not exist or was cancelled.` : error.message));
        return;
      }
      if (!t) return;
      // Keep any typed resolution notes across re-renders (e.g. after a failed save).
      const oldNotes = $('#rs-notes', box);
      const draft = oldNotes ? oldNotes.value : (t.resolutionNotes || '');
      const hadFocus = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : null;
      const perms = selectTicketPermissions(state);
      const newHeading = h('h1', { tabindex: '-1' }, `Ticket #${t.id}`);

      box.replaceChildren(
        crumbs,
        h('div', { class: 'page-head' },
          h('div', {}, newHeading, h('p', {}, h('a', { href: `#/machines/${t.machineId}` }, t.machineName), ` · ${FAULT_LABEL[t.faultType]}`)),
          h('div', { class: 'btn-row' }, ticketBadge(t.status), priorityText(t.priority))),
        h('div', { id: 'ticket-message', 'aria-live': 'polite' },
          state.ticket.message ? notice(state.ticket.message.type, state.ticket.message.text) : flashNode(state)),
        h('div', { class: 'detail-grid' },
          h('section', { class: 'panel', 'aria-labelledby': 'td-h' },
            h('h2', { id: 'td-h' }, 'Details'),
            h('dl', { class: 'meta-list' },
              h('dt', {}, 'Status'), h('dd', {}, TICKET_STATUS_LABEL[t.status]),
              h('dt', {}, 'Priority'), h('dd', {}, PRIORITY_LABEL[t.priority]),
              h('dt', {}, 'Observed'), h('dd', {}, fmtTemp(t.observedTempC)),
              h('dt', {}, 'Reported by'), h('dd', {}, t.createdByName),
              h('dt', {}, 'Assigned to'), h('dd', {}, t.assignedToName || 'Unassigned')),
            h('h3', { style: 'margin-top:1rem;font-size:1rem' }, 'Description'),
            h('p', { class: 'description' }, t.description),
            t.resolutionNotes ? h('h3', { style: 'font-size:1rem' }, 'Resolution notes') : null,
            t.resolutionNotes ? h('p', { class: 'description' }, t.resolutionNotes) : null),
          h('section', { class: 'panel', 'aria-labelledby': 'tl-h' },
            h('h2', { id: 'tl-h' }, 'Timeline'),
            h('ul', { class: 'timeline' },
              h('li', {}, h('span', { class: 'when' }, fmtDateTime(t.createdAt)), h('span', {}, `Opened by ${t.createdByName}`)),
              t.startedAt ? h('li', {}, h('span', { class: 'when' }, fmtDateTime(t.startedAt)), h('span', {}, `Work started${t.assignedToName ? ` by ${t.assignedToName}` : ''}`)) : null,
              t.resolvedAt ? h('li', {}, h('span', { class: 'when' }, fmtDateTime(t.resolvedAt)), h('span', {}, `Resolved${t.assignedToName ? ` by ${t.assignedToName}` : ''}`)) : null,
              h('li', {}, h('span', { class: 'when' }, fmtDateTime(t.updatedAt)), h('span', { class: 'muted' }, 'Last updated'))),
            ticketActions(state, t, perms, draft))));
      applyFieldErrors(box, state.ticket.fieldErrors);
      if (hadFocus && document.getElementById(hadFocus)) document.getElementById(hadFocus).focus();
      else if (document.activeElement === document.body) newHeading.focus();
    }
  },

  notfound: {
    mount(main) {
      main.append(h('h1', {}, 'Page not found'), h('p', {}, 'That address does not match any page. ', h('a', { href: '#/overview' }, 'Go to the line overview.')));
    }
  }
};

// ---------------- Pieces ----------------
function bandBar(m) {
  if (m.latestTempC === null) return null;
  // Map [min - 25% width, max + 25% width] onto the bar so the band occupies the middle 2/3.
  const w = m.maxTempC - m.minTempC;
  const lo = m.minTempC - w * 0.25;
  const hi = m.maxTempC + w * 0.25;
  const pct = Math.max(0, Math.min(100, ((m.latestTempC - lo) / (hi - lo)) * 100));
  return h('div', { class: 'band-bar', role: 'img', 'aria-label': `${fmtTemp(m.latestTempC)} within a safe band of ${m.minTempC} to ${m.maxTempC} °C` },
    h('span', { class: 'band-marker', style: `left:${pct.toFixed(1)}%` }));
}

const STALE_MS = 5 * 60 * 1000;
/** True when the twin feed has not delivered a reading for 5 minutes (status may be out of date). */
export const isStale = (m) => Boolean(m.latestRecordedAt) && Date.now() - new Date(m.latestRecordedAt).getTime() > STALE_MS;
const staleNote = (m) => (isStale(m)
  ? h('p', { class: 'stale-note', role: 'note' }, `No new reading for ${fmtAgo(m.latestRecordedAt).replace(' ago', '')}. Status may be out of date: check the twin feed.`)
  : null);

function machineCard(m) {
  return h('li', { class: `machine-card status-${m.status}` },
    h('div', { class: 'card-top' },
      h('h2', {}, h('a', { href: `#/machines/${m.id}` }, m.name)),
      statusBadge(m.status)),
    h('div', { class: 'temp-big' }, fmtTemp(m.latestTempC).replace(' °C', ''), m.latestTempC === null ? null : h('small', {}, ' °C')),
    bandBar(m),
    staleNote(m),
    h('dl', { class: 'meta-list' },
      h('dt', {}, 'Safe band'), h('dd', {}, `${m.minTempC}–${m.maxTempC} °C`),
      h('dt', {}, 'Type'), h('dd', {}, TYPE_LABEL[m.type] + (m.active ? '' : ' (inactive)')),
      h('dt', {}, 'Open tickets'), h('dd', {}, String(m.openTickets)),
      h('dt', {}, 'Last reading'), h('dd', {}, m.latestRecordedAt ? fmtAgo(m.latestRecordedAt) : '—')),
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn btn-secondary btn-sm', href: `#/machines/${m.id}`, 'aria-label': `Inspect ${m.name}` }, 'Inspect'),
      m.active ? h('a', { class: 'btn btn-ghost btn-sm', href: `#/tickets/new?machine=${m.id}`, 'aria-label': `Report a fault on ${m.name}` }, 'Report fault') : null));
}

function readingsTable(readings) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'stack' },
    h('caption', { class: 'visually-hidden' }, 'Most recent temperature readings, newest first'),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Time'), h('th', { scope: 'col' }, 'Temperature'), h('th', { scope: 'col' }, 'Status'), h('th', { scope: 'col' }, 'Source'))),
    h('tbody', {}, readings.map((r) => h('tr', {},
      h('td', { 'data-label': 'Time' }, fmtDateTime(r.recordedAt)),
      h('td', { 'data-label': 'Temperature', class: 'num' }, fmtTemp(r.temperatureC)),
      h('td', { 'data-label': 'Status' }, statusBadge(r.status)),
      h('td', { 'data-label': 'Source' }, r.source))))));
}

function ticketTable(tickets, { showMachine, highlightId } = {}) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'stack' },
    h('caption', { class: 'visually-hidden' }, 'Maintenance tickets'),
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col' }, '#'),
      showMachine ? h('th', { scope: 'col' }, 'Machine') : null,
      h('th', { scope: 'col' }, 'Fault'), h('th', { scope: 'col' }, 'Priority'), h('th', { scope: 'col' }, 'Status'),
      h('th', { scope: 'col' }, 'Opened'))),
    h('tbody', {}, tickets.map((t) => h('tr', { class: t.id === highlightId ? 'is-new' : null },
      h('td', { 'data-label': 'Ticket' }, h('a', { href: `#/tickets/${t.id}` }, `#${t.id}`)),
      showMachine ? h('td', { 'data-label': 'Machine' }, t.machineName) : null,
      h('td', { 'data-label': 'Fault' }, FAULT_LABEL[t.faultType]),
      h('td', { 'data-label': 'Priority' }, priorityText(t.priority)),
      h('td', { 'data-label': 'Status' }, ticketBadge(t.status)),
      h('td', { 'data-label': 'Opened' }, fmtDateTime(t.createdAt)))))));
}

function ticketActions(state, t, perms, draft) {
  if (perms.locked) {
    return h('p', { class: 'notice notice-info', style: 'margin-top:1rem' }, 'This ticket is resolved and locked.');
  }
  const saving = state.ticket.saving;
  const parts = [];
  if (isEngineer(state)) {
    parts.push(h('h3', { style: 'font-size:1rem;margin-top:1rem' }, 'Engineer actions'));
    const row = h('div', { class: 'btn-row' });
    if (perms.canAssign) row.append(h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'assign-me', disabled: saving }, 'Assign to me'));
    if (perms.canProgress) row.append(h('button', { type: 'button', class: 'btn', 'data-action': 'start-work', disabled: saving }, 'Start work (In progress)'));
    if (row.childNodes.length) parts.push(row);
    if (perms.canResolve) {
      const notes = h('textarea', { name: 'resolutionNotes', rows: '4', maxlength: '1000' });
      notes.value = draft || '';
      parts.push(h('form', { id: 'resolve-form', novalidate: true, style: 'margin-top:.75rem' },
        field({ id: 'rs-notes', label: 'Resolution notes', required: true, hint: 'What was done? At least 10 characters.', control: notes }),
        h('div', { class: 'btn-row' },
          h('button', { type: 'submit', class: 'btn', disabled: saving }, saving ? 'Saving…' : 'Mark as resolved'),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-action': 'save-notes', disabled: saving }, 'Save notes only'))));
    }
    if (t.status === 'open') parts.push(h('p', { class: 'muted', style: 'margin-top:.5rem' }, 'Start work before resolving: status moves Open → In progress → Resolved.'));
  } else {
    parts.push(h('p', { class: 'muted', style: 'margin-top:1rem' }, 'Only maintenance engineers can change the status of a ticket.'));
  }
  if (perms.canCancel) {
    parts.push(h('div', { class: 'btn-row', style: 'margin-top:.75rem' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-action': 'cancel-ticket', disabled: saving }, 'Cancel this request')));
  }
  return h('div', {}, parts);
}

function fillMachineSelect(sel, machines, current, leading) {
  if (!sel) return;
  const signature = JSON.stringify(machines.map((m) => [m.id, m.name]));
  if (sel.dataset.sig !== signature) {
    sel.replaceChildren(...leading.map(([v, l]) => h('option', { value: v }, l)),
      ...machines.map((m) => h('option', { value: String(m.id) }, m.name)));
    sel.dataset.sig = signature;
  }
  sel.value = String(current ?? '');
  if (sel.value !== String(current ?? '')) sel.value = leading[0][0];
}

function machineFormView() {
  return {
    mount(main, state) {
      const edit = state.route.name === 'machine-edit';
      const form = h('form', { id: 'machine-form', novalidate: true },
        h('div', { id: 'machine-form-status', 'aria-live': 'assertive' }),
        field({ id: 'mf-name', label: 'Name', required: true, hint: '2–60 characters, unique.', control: h('input', { type: 'text', name: 'name', maxlength: '60' }) }),
        field({ id: 'mf-type', label: 'Type', required: true, control: select('type', Object.entries(TYPE_LABEL), 'heating') }),
        h('div', { class: 'form-grid two' },
          field({ id: 'mf-min', label: 'Safe minimum (°C)', required: true, control: h('input', { type: 'number', name: 'minTempC', step: '0.1', min: '0', max: '400' }) }),
          field({ id: 'mf-max', label: 'Safe maximum (°C)', required: true, control: h('input', { type: 'number', name: 'maxTempC', step: '0.1', min: '0', max: '400' }) })),
        h('div', { class: 'field', 'data-field': 'active' },
          h('label', { class: 'checkbox', for: 'mf-active' }, h('input', { type: 'checkbox', id: 'mf-active', name: 'active', checked: true }), 'Active (can receive new tickets)'),
          h('span', { class: 'field-error', id: 'mf-active-error' })),
        h('div', { class: 'btn-row' },
          h('button', { type: 'submit', class: 'btn' }, edit ? 'Save changes' : 'Add machine'),
          h('a', { class: 'btn btn-ghost', href: edit ? `#/machines/${state.route.params.id}` : '#/overview' }, 'Cancel')));
      main.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, edit ? 'Edit machine' : 'Add machine'),
        h('p', {}, 'Machine registry entry with its safe temperature band.'))), h('div', { class: 'panel panel-narrow' }, form));
    },
    update(main, state) {
      const mf = state.machineForm;
      const form = $('#machine-form', main);
      if (mf.values && form.dataset.filled !== 'yes') {
        form.name.value = mf.values.name;
        form.type.value = mf.values.type;
        form.minTempC.value = mf.values.minTempC;
        form.maxTempC.value = mf.values.maxTempC;
        form.active.checked = mf.values.active;
        form.dataset.filled = 'yes';
      }
      applyFieldErrors(form, mf.fieldErrors);
      $('#machine-form-status', main).replaceChildren(mf.error ? notice('error', mf.error) : '');
      const btn = $('button[type=submit]', form);
      btn.disabled = mf.saving || mf.loading;
    }
  };
}
