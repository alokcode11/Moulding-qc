export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'Send a JSON object.');
  return value;
}

export function text(value, field, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new ApiError(400, `${field} must contain between 1 and ${max} characters.`);
  }
  return value.trim();
}

export function code(value, field) {
  const result = text(value, field, 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(result)) throw new ApiError(400, `${field} contains invalid characters.`);
  return result;
}

export function number(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ApiError(400, `${field} must be a finite number.`);
  return value;
}

export function version(body) {
  if (!Number.isSafeInteger(body.version) || body.version < 0) throw new ApiError(400, 'Provide the current record version.');
  return body.version;
}

export function event(actor, action, detail) {
  return { actor, action, detail, at: new Date() };
}

export function errorHandler(error, request, response, next) {
  if (response.headersSent) return next(error);
  if (error instanceof ApiError) return response.status(error.status).json({ error: error.message });
  if (error.code === 11000 || error.name === 'VersionError') {
    return response.status(409).json({ error: 'Record already exists or was updated. Reload and retry.' });
  }
  if (error.name === 'CastError' || error.name === 'ValidationError' || error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'Invalid request data.' });
  }
  if (error.type === 'entity.too.large') return response.status(413).json({ error: 'Request body is too large.' });
  console.error(error.name, error.code ?? '');
  return response.status(500).json({ error: 'The server could not complete this request.' });
}
