import BaseError from './Error';
import { errorCodes } from './errorCodes';

export interface IErrorQorusRequestParams {
  desc: string;
  err: string;
  status: number;
}

/** What an error says of the failure that ended a request without an answer; the names and codes of Node.js and Qore */
export interface IErrorQorusRequestCause {
  /** Name of the error, such as `TypeError` or `TimeoutError` */
  name?: string;
  /** Code of the error, such as `ECONNREFUSED` */
  code?: string;
  /** The same of the error's own cause */
  cause?: Omit<IErrorQorusRequestCause, 'cause'>;
}

export interface IErrorQorusRequestDetails {
  /** HTTP status of the answer; takes precedence over a `status` in the body of the answer */
  statusCode?: number;
  /** Headers of the answer that the caller may see, with names in lower case */
  headers?: Record<string, string>;
  /** The error that ended the request without an answer; only its kind is kept, see `IErrorQorusRequestCause` */
  cause?: unknown;
}

const ERROR_NAME = /^([A-Z][A-Za-z]{0,40})?(Error|Exception)$/;
/** `ECONNREFUSED`, `UND_ERR_SOCKET`, `SOCKET-CONNECT-ERROR`; a reason of OpenSSL can have single slashes */
const ERROR_CODE = /^(E[A-Z0-9]{2,30}|(?=.{9,90}$)ERR_SSL([_/][A-Z0-9]+)+|(?=.{3,64}$)[A-Z][A-Z0-9]*([_-][A-Z0-9]+)+)$/;

const pick = (value: unknown, form: RegExp): string | undefined =>
  typeof value === 'string' && form.test(value) ? value : undefined;

/** Returns the name and the code of an error, each only if it has the form of one */
const getKind = (error: unknown): Omit<IErrorQorusRequestCause, 'cause'> => {
  const { name, code } = Object(error) as { name?: unknown; code?: unknown };
  const kind = { name: pick(name, ERROR_NAME), code: pick(code, ERROR_CODE) };

  return { ...(kind.name && { name: kind.name }), ...(kind.code && { code: kind.code }) };
};

/** Returns the kind of an error and of its own cause; a cause without a known name or code is an empty object */
export const getCause = (error: unknown): IErrorQorusRequestCause => {
  const { cause } = Object(error) as { cause?: unknown };

  return { ...getKind(error), ...(cause !== undefined && cause !== null && { cause: getKind(cause) }) };
};

class ErrorQorusRequest extends BaseError {
  /**
   * Headers of the answer that say when to try again and which request it was: `retry-after`, the rate limit headers
   * and the request ID; not set if there was no answer. Not enumerable, so it is not part of the serialized error.
   */
  readonly headers?: Record<string, string>;

  /**
   * The kind of the error that ended the request without an answer: its name and code, and those of its own cause. Not
   * enumerable, like the `cause` of any `Error`.
   */
  readonly cause?: IErrorQorusRequestCause;

  constructor(error: IErrorQorusRequestParams | string, details: IErrorQorusRequestDetails = {}) {
    if (typeof error === 'string') {
      super(error, true, errorCodes.INTERNAL.name, details.statusCode);
    } else if (typeof error?.desc === 'undefined') {
      super(`${JSON.stringify(error)}`, true, errorCodes.INTERNAL.name, details.statusCode);
    } else {
      super(error.desc, true, error.err, details.statusCode ?? error.status);
    }

    if (details.headers) {
      Object.defineProperty(this, 'headers', { value: details.headers });
    }
    if (details.cause !== undefined) {
      Object.defineProperty(this, 'cause', { value: getCause(details.cause) });
    }
  }
}

export default ErrorQorusRequest;
