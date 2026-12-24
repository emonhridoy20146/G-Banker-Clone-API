import {
  HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_FORBIDDEN, HTTP_NOT_FOUND, HTTP_NOT_IMPLEMENTED, HTTP_TOO_MANY_REQUESTS, HTTP_UNAUTHORIZED, HTTP_UNPROCESSABLE,
} from './http.js';

export interface ErrorDetail {
  path?: string;
  message: string;
  rule?: string;
}

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: ErrorDetail[],
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: ErrorDetail[]) => new AppError(HTTP_BAD_REQUEST, 'VALIDATION_ERROR', message, details);
export const fieldError = (path: string, message: string) => new AppError(HTTP_BAD_REQUEST, 'VALIDATION_ERROR', 'Validation failed', [{ path, message }]);
export const unauthenticated = (message = 'Authentication required', code = 'UNAUTHENTICATED') => new AppError(HTTP_UNAUTHORIZED, code, message);
export const forbidden = (message = 'You do not have permission for this action') => new AppError(HTTP_FORBIDDEN, 'FORBIDDEN', message);
export const notFound = (what = 'Record') => new AppError(HTTP_NOT_FOUND, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string, code = 'CONFLICT') => new AppError(HTTP_CONFLICT, code, message);
export const rateLimited = (message: string) => new AppError(HTTP_TOO_MANY_REQUESTS, 'RATE_LIMITED', message);
export const notImplemented = (message = 'Not implemented yet') => new AppError(HTTP_NOT_IMPLEMENTED, 'NOT_IMPLEMENTED', message);

export type BusinessRule =
  | 'DAY_NOT_OPEN'
  | 'DAY_ALREADY_OPEN'
  | 'HOLIDAY'
  | 'PREVIOUS_DAY_OPEN'
  | 'LEDGER_NOT_POSTED'
  | 'VOUCHERS_NOT_GENERATED'
  | 'PERIOD_CLOSED'
  | 'LIMIT_EXCEEDED'
  | 'OPEN_LOAN_EXISTS'
  | 'INSUFFICIENT_BALANCE'
  | 'VOUCHER_NOT_BALANCED'
  | 'ALREADY_POSTED'
  | 'APPROVAL_CEILING'
  | 'NOMINEE_ALLOCATION'
  | 'INVALID_STATE'
  | 'MAPPING_MISSING'
  | 'ORG_REQUIRED';

/** 422: a business rule failed. `message` is shown to the user as is. */
export const rule = (ruleCode: BusinessRule, message: string) =>
  new AppError(HTTP_UNPROCESSABLE, 'BUSINESS_RULE', message, [{ rule: ruleCode, message }]);
