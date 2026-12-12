'use strict';
// Server-side validation. Every write route validates here before touching the database;
// browser validation is only a convenience and is never trusted.

const FAULT_TYPES = ['overheating', 'under_temperature', 'slow_warmup', 'mechanical', 'other'];
const PRIORITIES = ['low', 'medium', 'high'];
const TICKET_STATUSES = ['open', 'in_progress', 'resolved'];
const MACHINE_TYPES = ['heating', 'forming', 'cooling', 'other'];
const TEMP_MIN_C = 0;
const TEMP_MAX_C = 400;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parses a positive integer id from a route/query parameter; returns null if invalid. */
function parseId(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw)) return null;
  return Number(raw);
}

/** Accepts a JSON number (or numeric string from a form) and returns a finite number, or NaN. */
function toNumber(raw) {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '' && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw.trim());
  return NaN;
}

function validateNewTicket(body) {
  const errors = {};
  if (!isPlainObject(body)) return { errors: { _body: 'Request body must be a JSON object.' } };

  const machineId = parseId(typeof body.machineId === 'number' ? body.machineId : String(body.machineId ?? ''));
  if (machineId === null) errors.machineId = 'Select a machine.';

  if (!FAULT_TYPES.includes(body.faultType)) errors.faultType = `Fault type must be one of: ${FAULT_TYPES.join(', ')}.`;
  if (!PRIORITIES.includes(body.priority)) errors.priority = `Priority must be one of: ${PRIORITIES.join(', ')}.`;

  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (description.length < 10 || description.length > 500) {
    errors.description = 'Description must be 10–500 characters (after trimming spaces).';
  }

  let observedTempC = null;
  const rawTemp = body.observedTempC;
  if (rawTemp !== undefined && rawTemp !== null && rawTemp !== '') {
    observedTempC = toNumber(rawTemp);
    if (!Number.isFinite(observedTempC) || observedTempC < TEMP_MIN_C || observedTempC > TEMP_MAX_C) {
      errors.observedTempC = `Observed temperature must be a number between ${TEMP_MIN_C} and ${TEMP_MAX_C} °C.`;
    }
  }

  return {
    errors,
    value: { machineId, faultType: body.faultType, priority: body.priority, description, observedTempC }
  };
}

function validateTicketUpdate(body) {
  const errors = {};
  if (!isPlainObject(body)) return { errors: { _body: 'Request body must be a JSON object.' } };
  const allowed = ['status', 'resolutionNotes', 'assignToMe'];
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unknown.length) errors._body = `Unknown field(s): ${unknown.join(', ')}.`;

  if (body.status !== undefined && !TICKET_STATUSES.includes(body.status)) {
    errors.status = `Status must be one of: ${TICKET_STATUSES.join(', ')}.`;
  }
  if (body.assignToMe !== undefined && typeof body.assignToMe !== 'boolean') {
    errors.assignToMe = 'assignToMe must be true or false.';
  }
  let resolutionNotes;
  if (body.resolutionNotes !== undefined && body.resolutionNotes !== null) {
    if (typeof body.resolutionNotes !== 'string') errors.resolutionNotes = 'Resolution notes must be text.';
    else resolutionNotes = body.resolutionNotes.trim();
    if (resolutionNotes !== undefined && resolutionNotes.length > 1000) {
      errors.resolutionNotes = 'Resolution notes must be at most 1000 characters.';
    }
  }
  if (body.status === undefined && body.assignToMe === undefined && resolutionNotes === undefined && !errors._body) {
    errors._body = 'Nothing to update: send status, assignToMe and/or resolutionNotes.';
  }
  return { errors, value: { status: body.status, assignToMe: body.assignToMe === true, resolutionNotes } };
}

function validateMachine(body) {
  const errors = {};
  if (!isPlainObject(body)) return { errors: { _body: 'Request body must be a JSON object.' } };

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 60) errors.name = 'Name must be 2–60 characters.';

  if (!MACHINE_TYPES.includes(body.type)) errors.type = `Type must be one of: ${MACHINE_TYPES.join(', ')}.`;

  const minTempC = toNumber(body.minTempC);
  const maxTempC = toNumber(body.maxTempC);
  if (!Number.isFinite(minTempC) || minTempC < TEMP_MIN_C || minTempC > TEMP_MAX_C) {
    errors.minTempC = `Minimum must be a number between ${TEMP_MIN_C} and ${TEMP_MAX_C} °C.`;
  }
  if (!Number.isFinite(maxTempC) || maxTempC < TEMP_MIN_C || maxTempC > TEMP_MAX_C) {
    errors.maxTempC = `Maximum must be a number between ${TEMP_MIN_C} and ${TEMP_MAX_C} °C.`;
  }
  if (!errors.minTempC && !errors.maxTempC && minTempC >= maxTempC) {
    errors.maxTempC = 'Maximum must be greater than minimum.';
  }

  let active = true;
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') errors.active = 'Active must be true or false.';
    else active = body.active;
  }
  return { errors, value: { name, type: body.type, minTempC, maxTempC, active } };
}

function validateReading(body) {
  const errors = {};
  if (!isPlainObject(body)) return { errors: { _body: 'Request body must be a JSON object.' } };
  const temperatureC = toNumber(body.temperatureC);
  if (!Number.isFinite(temperatureC) || temperatureC < -50 || temperatureC > 600) {
    errors.temperatureC = 'temperatureC must be a number between -50 and 600.';
  }
  let recordedAt = null;
  if (body.recordedAt !== undefined) {
    const t = Date.parse(body.recordedAt);
    if (typeof body.recordedAt !== 'string' || Number.isNaN(t)) errors.recordedAt = 'recordedAt must be an ISO date-time.';
    else recordedAt = new Date(t).toISOString();
  }
  return { errors, value: { temperatureC, recordedAt } };
}

const hasErrors = (errors) => Object.keys(errors).length > 0;

module.exports = {
  FAULT_TYPES, PRIORITIES, TICKET_STATUSES, MACHINE_TYPES,
  parseId, validateNewTicket, validateTicketUpdate, validateMachine, validateReading, hasErrors
};
