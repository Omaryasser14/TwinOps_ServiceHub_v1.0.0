// main.js — entry point: wires state → render, binds events and restores the session.
import { api } from './api.js';
import { setState, subscribe, getState } from './state.js';
import { render } from './render.js';
import { bindEvents, onRouteChange } from './events.js';

subscribe(render);
bindEvents();

(async function start() {
  try {
    const { user } = await api.me();
    setState({ user }); // null when not logged in
  } catch {
    setState({ user: null });
  }
  await onRouteChange();
  // Expose state for debugging in DevTools only (read-only snapshot getter).
  window.__twinops = { getState };
})();
