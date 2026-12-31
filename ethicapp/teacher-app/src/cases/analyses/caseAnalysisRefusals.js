// The analysis helpers (caseAnalyses.js, the views' helpers) read a refused
// request as `{ status, data }`, the body as `data` (`data.code`,
// `data.details`). The API client rejects with an ApiError, whose body is
// `body`; this hands the helpers the shape they read.
import { isApiError } from '../../api/apiError.js';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * `{ status, data }` for an ApiError, `data` being its JSON body with its
 * `code`; any other error as it is.
 * @param {unknown} error
 */
export function httpRejectionOf(error) {
  if (!isApiError(error)) {
    return error;
  }
  const body = isPlainObject(error.body) ? error.body : {};
  return { status: error.status, data: { ...body, code: body.code ?? error.code } };
}
