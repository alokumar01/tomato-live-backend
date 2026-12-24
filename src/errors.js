export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function handleError(error, _request, response, _next) {
  if (error instanceof HttpError) {
    const body = { error: { code: error.code, message: error.message } };
    if (error.details) body.error.details = error.details;
    return response.status(error.status).json(body);
  }

  if (error instanceof SyntaxError && 'status' in error && error.status === 400) {
    return response.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
  }

  if (error?.status === 413) {
    return response.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
  }

  return response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}
