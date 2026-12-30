import dotenv from 'dotenv';
import { createServer } from 'net';
import type { AddressInfo } from 'net';
import { inspect } from 'util';
import { QorusAuthenticator, QorusRequest } from '../src';
import ErrorInternal from '../src/managers/error/ErrorInternal';
import ErrorQorusRequest from '../src/managers/error/ErrorQorusRequest';
import { describeIntegration, getIntegrationEnv } from './integrationEnv';

dotenv.config();

/**
 * Most of what `QorusRequest` does — joining the base URL to the path,
 * serialising params and bodies, turning a failed response into an
 * `ErrorQorusRequest`, handing the response headers back — is decided before or
 * after the https call and needs no server at all. Those cases mock `fetch`, so
 * they run on any machine and assert the exact request that would have gone out
 * instead of a property of whatever the instance happened to answer.
 *
 * The cases that really are end-to-end are in the integration block at the
 * bottom, which is skipped when no live instance is configured.
 */

/** A reserved TLD (RFC 2606): it can never resolve, so a missed mock cannot reach a real host. */
const unitEndpoint = { url: 'https://qorus.invalid', endpointId: 'qorusRequestUnitTests' };

interface IStubResponseParams {
  ok?: boolean;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  /** Raw body text; `json()` parses it, and rejects when it is not JSON, as a real response does. */
  body?: string;
}

const stubResponse = ({
  ok = true,
  status = 200,
  statusText = 'OK',
  headers = {},
  body = '{}',
}: IStubResponseParams = {}): Response =>
  ({
    ok,
    status,
    statusText,
    headers: {
      forEach: (callback: (value: string, key: string) => void): void => {
        Object.entries(headers).forEach(([key, value]) => callback(value, key));
      },
    },
    json: async (): Promise<unknown> => JSON.parse(body),
    text: async (): Promise<string> => body,
  } as unknown as Response);

type TFetchSpy = jest.SpyInstance<Promise<Response>, Parameters<typeof fetch>>;

/** Returns what was thrown, and fails the test if nothing was. */
const captureError = async (request: () => Promise<unknown>): Promise<unknown> => {
  try {
    await request();
  } catch (error) {
    return error;
  }

  throw new Error('the request should have thrown, but it resolved');
};

describe('QorusRequest unit tests', () => {
  let fetchSpy: TFetchSpy;

  beforeEach(() => {
    /* No endpoint is selected unless a test selects one, so nothing leaks in from another block. */
    QorusAuthenticator.reset();
    fetchSpy = jest.spyOn(globalThis, 'fetch') as TFetchSpy;
    fetchSpy.mockResolvedValue(stubResponse());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    QorusAuthenticator.reset();
  });

  /** The URL the single mocked call was made with. */
  const requestedUrl = (): string => String(fetchSpy.mock.calls[0][0]);

  /** The init of the single mocked call. */
  const requestedInit = (): RequestInit => fetchSpy.mock.calls[0][1] as RequestInit;

  const requestedHeaders = (): Record<string, string> => requestedInit().headers as Record<string, string>;

  it('Should correctly concatenate URL and path - base URL without trailing slash, path with leading slash', async () => {
    await QorusRequest.get({ path: '/api/latest/dataprovider/browse' }, unitEndpoint);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(requestedUrl()).toEqual('https://qorus.invalid/api/latest/dataprovider/browse');
  });

  it('Should correctly concatenate URL and path - base URL with trailing slash, path with leading slash', async () => {
    await QorusRequest.get(
      { path: '/api/latest/dataprovider/browse' },
      { ...unitEndpoint, url: 'https://qorus.invalid/' },
    );

    expect(requestedUrl()).toEqual('https://qorus.invalid/api/latest/dataprovider/browse');
  });

  it('Should correctly concatenate URL and path - path without a leading slash', async () => {
    await QorusRequest.get({ path: 'api/latest/public/info' }, unitEndpoint);

    expect(requestedUrl()).toEqual('https://qorus.invalid/api/latest/public/info');
  });

  it('Should append serialized query parameters to the URL', async () => {
    await QorusRequest.get(
      { path: '/api/latest/dataprovider/browse', params: { context: 'api', ids: [1, 2] } },
      unitEndpoint,
    );

    expect(requestedUrl()).toEqual(
      'https://qorus.invalid/api/latest/dataprovider/browse?context=api&ids%5B0%5D=1&ids%5B1%5D=2',
    );
  });

  it('Should not append a question mark when there are no query parameters', async () => {
    await QorusRequest.get({ path: '/api/latest/dataprovider/browse', params: {} }, unitEndpoint);

    expect(requestedUrl()).toEqual('https://qorus.invalid/api/latest/dataprovider/browse');
  });

  it('Should return response headers alongside data', async () => {
    fetchSpy.mockResolvedValue(
      stubResponse({
        headers: { 'content-type': 'application/json', 'qorus-rest-api-version': 'latest' },
        body: '{"type":"nav"}',
      }),
    );

    const result = await QorusRequest.get({ path: '/api/latest/dataprovider/browse' }, unitEndpoint);

    expect(result.data).toEqual({ type: 'nav' });
    expect(result.headers).toEqual({ 'content-type': 'application/json', 'qorus-rest-api-version': 'latest' });
  });

  it('Should send a JSON body and content type by default', async () => {
    await QorusRequest.post({ path: '/api/latest/public/login', data: { user: 'bob', pass: 'p a s s' } }, unitEndpoint);

    expect(requestedHeaders()['Content-Type']).toEqual('application/json');
    expect(requestedInit().body).toEqual('{"user":"bob","pass":"p a s s"}');
    expect(requestedInit().method).toEqual('POST');
  });

  it('Should handle form-urlencoded body type', async () => {
    await QorusRequest.post(
      { path: '/api/latest/public/login', data: { user: 'bob', pass: 'p a s s' }, bodyType: 'form-urlencoded' },
      unitEndpoint,
    );

    expect(requestedHeaders()['Content-Type']).toEqual('application/x-www-form-urlencoded');
    expect(requestedInit().body).toEqual('user=bob&pass=p%20a%20s%20s');
  });

  it('Should let a custom header override the default of the same name', async () => {
    await QorusRequest.get({ path: '/api/latest/public/info', headers: { Accept: 'text/plain' } }, unitEndpoint);

    expect(requestedHeaders().Accept).toEqual('text/plain');
    expect(requestedHeaders()['Content-Type']).toEqual('application/json');
  });

  it('Should send the endpoint auth token when the endpoint has one', async () => {
    await QorusRequest.get({ path: '/api/latest/public/info' }, { ...unitEndpoint, authToken: 'a-token' });

    expect(requestedHeaders()['Qorus-Token']).toEqual('a-token');
  });

  it('Should return an empty data object for a 204 response', async () => {
    fetchSpy.mockResolvedValue(stubResponse({ status: 204, statusText: 'No Content', body: '' }));

    const result = await QorusRequest.deleteReq({ path: '/api/latest/jobs/1' }, unitEndpoint);

    expect(result.data).toEqual({});
  });

  it('Should fall back to the response text when the body is not JSON', async () => {
    fetchSpy.mockResolvedValue(stubResponse({ body: 'not json at all' }));

    const result = await QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint);

    expect(result.data).toEqual('not json at all');
  });

  it('Should handle empty error response with fallback error object', async () => {
    fetchSpy.mockResolvedValue(stubResponse({ ok: false, status: 500, statusText: 'Internal Server Error', body: '' }));

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect(error).toBeInstanceOf(ErrorQorusRequest);
    expect((error as ErrorQorusRequest).message).toEqual(
      'QorusRequest error: Server returned empty response (500 Internal Server Error)',
    );
    expect((error as ErrorQorusRequest).name).toEqual('Internal Server Error');
    expect((error as ErrorQorusRequest).statusCode).toEqual(500);
  });

  it('Should get a forbidden error', async () => {
    fetchSpy.mockResolvedValue(
      stubResponse({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        body: '{"status":403,"err":"FORBIDDEN","desc":"user has no permission to call this API"}',
      }),
    );

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/system' }, unitEndpoint));

    expect(error).toBeInstanceOf(ErrorQorusRequest);
    expect((error as ErrorQorusRequest).message).toEqual('user has no permission to call this API');
    expect((error as ErrorQorusRequest).name).toEqual('FORBIDDEN');
    expect((error as ErrorQorusRequest).statusCode).toEqual(403);
  });

  it('Should report a transport failure as a network error', async () => {
    fetchSpy.mockRejectedValue(new Error('getaddrinfo ENOTFOUND qorus.invalid'));

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect(error).toBeInstanceOf(ErrorQorusRequest);
    expect((error as ErrorQorusRequest).name).toEqual('Network Error');
    expect((error as ErrorQorusRequest).message).toEqual('QorusRequest error: Failed to connect to server');
    expect((error as ErrorQorusRequest).statusCode).toEqual(0);
  });

  it('Should keep the kind of a transport failure as the cause', async () => {
    fetchSpy.mockRejectedValue(Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }));

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect((error as ErrorQorusRequest).message).toEqual('fetch failed (ECONNREFUSED)');
    expect((error as ErrorQorusRequest).cause).toEqual({ name: 'Error', code: 'ECONNREFUSED' });
    expect((error as ErrorQorusRequest).headers).toBeUndefined();
    expect(JSON.stringify(error)).toEqual('{"name":"Network Error","statusCode":0,"isOperational":true}');
  });

  const NOT_CONNECTED = 'QorusRequest error: Failed to connect to server';

  /** Everything that a log or a caller can print of an error */
  const printed = (error: unknown): string =>
    [
      (error as Error).message,
      (error as Error).stack,
      String(error),
      inspect(error, { depth: null, showHidden: true }),
      JSON.stringify(error),
    ].join('\n');

  it.each([
    ['an address with a login', 'http://made-up-user:made-up-pass@127.0.0.1:9', undefined, undefined],
    ['a port out of range', 'http://made-up-user:made-up-pass@127.0.0.1:99999', undefined, 'ERR_INVALID_URL'],
    ['a header that cannot be sent', 'http://127.0.0.1:9', 'made-up-token\nmade-up-rest', undefined],
  ])('Should report the kind of the failure for %s', async (_, url, authToken, code) => {
    fetchSpy.mockRestore();

    const error = await captureError(() =>
      QorusRequest.get(
        { path: '/made-up-path', params: { key: 'made-up-query' } },
        { url, endpointId: 'qorusRequestUnitTests', authToken },
      ),
    );

    expect(printed(error)).not.toContain('made-up');
    expect(error).toBeInstanceOf(ErrorQorusRequest);
    expect((error as ErrorQorusRequest).message).toEqual(
      `QorusRequest error: Failed to connect to server${code ? ` (${code})` : ''}`,
    );
    expect((error as ErrorQorusRequest).statusCode).toEqual(0);
    expect((error as ErrorQorusRequest).cause?.name).toEqual('TypeError');
    expect((error as ErrorQorusRequest).cause?.cause?.code).toEqual(code);
  });

  it('Should report the code of a refused connection', async () => {
    fetchSpy.mockRestore();
    // a port that was free a moment ago
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));

    const error = await captureError(() =>
      QorusRequest.get(
        { path: '/made-up-path', params: { key: 'made-up-query' } },
        { url: `http://127.0.0.1:${port}`, endpointId: 'qorusRequestUnitTests' },
      ),
    );

    expect((error as ErrorQorusRequest).message).toEqual('fetch failed (ECONNREFUSED)');
    expect((error as ErrorQorusRequest).cause).toEqual({
      name: 'TypeError',
      cause: { name: 'Error', code: 'ECONNREFUSED' },
    });
    expect(printed(error)).not.toContain('made-up');
  });

  it.each([
    ['a time-out', new DOMException('made-up', 'TimeoutError'), { name: 'TimeoutError' }],
    ['an abort', new DOMException('made-up', 'AbortError'), { name: 'AbortError' }],
    [
      'a time-out of the connection',
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('made-up'), { name: 'ConnectTimeoutError', code: 'UND_ERR_CONNECT_TIMEOUT' }),
      }),
      { name: 'TypeError', cause: { name: 'ConnectTimeoutError', code: 'UND_ERR_CONNECT_TIMEOUT' } },
    ],
    [
      'an error of a Qore host',
      Object.assign(new Error('made-up'), { code: 'SOCKET-CONNECT-ERROR' }),
      { name: 'Error', code: 'SOCKET-CONNECT-ERROR' },
    ],
    [
      'an error with other properties',
      Object.assign(new Error('made-up'), {
        name: 'made-up',
        code: 'made-up',
        input: 'made-up',
        cause: { name: 'Error: made-up', code: ['made-up'], message: 'made-up', cause: new Error('made-up') },
      }),
      { cause: {} },
    ],
    [
      'a refused client certificate',
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('made-up'), { code: 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE' }),
      }),
      { name: 'TypeError', cause: { name: 'Error', code: 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE' } },
    ],
    ['a text', 'made-up', {}],
    ['nothing', undefined, undefined],
  ])('Should name the kind of %s', async (_, failure, cause) => {
    fetchSpy.mockRejectedValue(failure);

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect((error as ErrorQorusRequest).name).toEqual('Network Error');
    expect((error as ErrorQorusRequest).cause).toEqual(cause);
    expect(printed(error)).not.toContain('made-up');
  });

  it.each([
    ['its own code', { message: 'made-up', code: 'SOCKET-CONNECT-ERROR' }, `${NOT_CONNECTED} (SOCKET-CONNECT-ERROR)`],
    [
      'its own code, if its cause has none',
      { message: 'made-up', code: 'SOCKET-CONNECT-ERROR', cause: { code: 'made-up' } },
      `${NOT_CONNECTED} (SOCKET-CONNECT-ERROR)`,
    ],
    [
      'the code of its cause',
      { message: 'fetch failed', cause: { message: 'made-up', code: 'UND_ERR_CONNECT_TIMEOUT' } },
      'fetch failed (UND_ERR_CONNECT_TIMEOUT)',
    ],
    [
      'the code of its cause before its own',
      { message: 'fetch failed', code: 'UND_ERR', cause: { code: 'ECONNRESET' } },
      'fetch failed (ECONNRESET)',
    ],
    ['no code, if there is none', { message: 'fetch failed', cause: { message: 'made-up' } }, 'fetch failed'],
    [
      'no code, if none has the form of one',
      { message: 'made-up', code: 'made-up', cause: { code: 'HTTP://MADE-UP' } },
      NOT_CONNECTED,
    ],
  ])('Should describe a failure with %s', async (_, failure, description) => {
    fetchSpy.mockRejectedValue(failure);

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect((error as ErrorQorusRequest).message).toEqual(description);
  });

  it.each([
    ['a text before the code', 'made-up ECONNREFUSED'],
    ['a text after the code', 'ECONNREFUSED made-up'],
    ['a line after the code', 'ECONNREFUSED\n'],
    ['a text before the code of a Qore host', 'made-up SOCKET-CONNECT-ERROR'],
    ['a text after the code of a Qore host', 'SOCKET-CONNECT-ERROR made-up'],
    ['an address', 'HTTP://127.0.0.1/X'],
    ['two slashes', 'ERR_SSL_X//Y'],
    ['a scheme', 'ERR_SSL_HTTP://X'],
    ['a query', 'ERR_SSL_X?Y'],
    ['a slash outside of the codes of OpenSSL', 'ERR_X/Y'],
    ['a long code', `E${'A'.repeat(31)}`],
    ['a long code of a Qore host', `SOCKET-${'A'.repeat(58)}`],
    ['a long code of OpenSSL', `ERR_SSL_${'A'.repeat(83)}`],
    ['a list', ['ECONNREFUSED']],
    ['a number', 20],
  ])('Should not take over a code with the form of %s', async (_, code) => {
    fetchSpy.mockRejectedValue({ code, cause: { code } });

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect((error as ErrorQorusRequest).cause).toEqual({ cause: {} });
  });

  it.each([
    ['a text before the name', 'made-up TypeError'],
    ['a text after the name', 'TypeError made-up'],
    ['an address', 'HTTP://127.0.0.1/Error'],
    ['a long name', `${'A'.repeat(42)}Error`],
    ['a list', ['TypeError']],
  ])('Should not take over a name with the form of %s', async (_, name) => {
    fetchSpy.mockRejectedValue({ name, cause: { name } });

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }, unitEndpoint));

    expect((error as ErrorQorusRequest).cause).toEqual({ cause: {} });
  });

  it.each([
    ['a JSON object without a description', '{"error":"slow down"}', '{"error":"slow down"}', 'INTERNAL-ERROR'],
    ['a text', 'slow down', 'slow down', 'INTERNAL-ERROR'],
    ['a JSON null', 'null', 'null', 'INTERNAL-ERROR'],
    ['a status of its own', '{"status":7,"err":"SLOW","desc":"slow down"}', 'slow down', 'SLOW'],
    ['a description without a status', '{"err":"SLOW","desc":"slow down"}', 'slow down', 'SLOW'],
  ])('Should report the HTTP status of an error whose body is %s', async (_, body, message, name) => {
    fetchSpy.mockResolvedValue(stubResponse({ ok: false, status: 429, statusText: 'Too Many Requests', body }));

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/system' }, unitEndpoint));

    expect(error).toBeInstanceOf(ErrorQorusRequest);
    expect((error as ErrorQorusRequest).statusCode).toEqual(429);
    expect((error as ErrorQorusRequest).message).toEqual(message);
    expect((error as ErrorQorusRequest).name).toEqual(name);
    expect((error as ErrorQorusRequest).cause).toBeUndefined();
    expect(JSON.stringify(error)).toEqual(JSON.stringify({ name, statusCode: 429, isOperational: true }));
  });

  it('Should hand back only the retry, rate limit and request ID headers of an error', async () => {
    fetchSpy.mockResolvedValue(
      stubResponse({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: {
          'Retry-After': '30',
          ratelimit: '"default";r=0;t=30',
          'ratelimit-reset': '30',
          'x-ratelimit-remaining': '0',
          'x-rate-limit-limit': '100',
          'x-request-id': 'req-1',
          'set-cookie': 'session=made-up',
          'content-type': 'application/json',
          'x-ratelimited-by': 'proxy',
        },
        body: '{"error":"slow down"}',
      }),
    );

    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/system' }, unitEndpoint));

    expect((error as ErrorQorusRequest).headers).toEqual({
      'retry-after': '30',
      ratelimit: '"default";r=0;t=30',
      'ratelimit-reset': '30',
      'x-ratelimit-remaining': '0',
      'x-rate-limit-limit': '100',
      'x-request-id': 'req-1',
    });
    expect(Object.keys(error as ErrorQorusRequest)).toEqual(['name', 'statusCode', 'isOperational']);
  });

  it('Should throw an internal error when no endpoint has been initialized', async () => {
    const error = await captureError(() => QorusRequest.get({ path: '/api/latest/public/info' }));

    expect(error).toBeInstanceOf(ErrorInternal);
    expect((error as ErrorInternal).message).toEqual(
      'Initialize an endpoint using QorusAuthenticator to use QorusRequest',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describeIntegration('QorusRequest Utility Tests', () => {
  beforeAll(async () => {
    const { endpoint, user, pass } = getIntegrationEnv();

    QorusAuthenticator.addEndpoint({
      url: endpoint,
      endpointId: 'rippyRequest',
    });
    await QorusAuthenticator.login({ user, pass });
  });

  it('Should make a post request and return the result', async () => {
    const { user, pass } = getIntegrationEnv();
    const result = await QorusRequest.post({
      path: '/api/latest/public/login',
      data: { user, pass },
    });

    expect(typeof result.data.token).toEqual('string');
  });

  it('Should make a get request and return the result', async () => {
    const result = await QorusRequest.get({
      path: '/api/latest/dataprovider/browse',
    });

    expect(result.data.type).toEqual('nav');
  });

  it('Should make a put request and return the result', async () => {
    const result = await QorusRequest.put({
      path: '/api/latest/dataprovider/browse',
      params: { context: 'api' },
    });

    expect(result.data.type).toEqual('nav');
  });

  it('Should return response headers alongside data', async () => {
    const result = await QorusRequest.get({
      path: '/api/latest/dataprovider/browse',
    });

    expect(result.headers).toBeDefined();
    expect(typeof result.headers).toEqual('object');
  });

  it('Should correctly concatenate URL and path - base URL without trailing slash, path with leading slash', async () => {
    const result = await QorusRequest.get({
      path: '/api/latest/dataprovider/browse',
    });

    expect(result.data.type).toEqual('nav');
  });

  it('Should handle form-urlencoded body type', async () => {
    const { user, pass } = getIntegrationEnv();
    const result = await QorusRequest.post({
      path: '/api/latest/public/login',
      data: { user, pass },
      bodyType: 'form-urlencoded',
    });

    expect(typeof result.data.token).toEqual('string');
  });
});
