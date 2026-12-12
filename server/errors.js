'use strict';
/** Error with an HTTP status and optional field-level messages; rendered by the error handler. */
class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    if (fields) this.fields = fields;
  }
}
const badRequest = (message, fields) => new HttpError(400, message, fields);
const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`);
const conflict = (message) => new HttpError(409, message);

module.exports = { HttpError, badRequest, notFound, conflict };
