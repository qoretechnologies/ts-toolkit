import { IQorePingResponseError, IQoreRestConnectionModifiers, TQoreAppWithActions } from '../src';

/**
 * An app declares how its connection's ping recognizes an error reported in a successful (HTTP 2xx) response, as
 * Odoo's JSON-RPC login answers a wrong password with HTTP 200 and `"result": false` (qore#8494). The rules are
 * data, which the server checks on every ping transport without calling the app.
 */
describe('ping response errors', () => {
  it('lets an app declare the errors its ping reports in a successful response', () => {
    const app = {
      name: 'Odoo',
      display_name: 'Odoo',
      short_desc: 'Odoo',
      desc: 'Odoo',
      logo: '',
      logo_file_name: 'odoo-logo.svg',
      logo_mime_type: 'image/svg+xml',
      actions: [],
      rest: {
        url: 'https://{{subdomain}}.odoo.com',
        data: 'json',
        ping_method: 'POST',
        ping_path: '/jsonrpc',
      },
      rest_modifiers: {
        ping_response_errors: [
          { path: 'error', message: 'Odoo returned an error', message_path: 'error.data.message' },
          { path: 'result', value: false, message: 'Odoo refused the user name or password' },
        ],
      },
    } satisfies TQoreAppWithActions;

    expect(app.rest_modifiers.ping_response_errors.map((rule) => rule.path)).toEqual(['error', 'result']);
  });

  it('requires the path and the message of a rule', () => {
    // @ts-expect-error: a rule without a message cannot tell the user what failed
    const noMessage: IQorePingResponseError = { path: 'result', value: false };
    // @ts-expect-error: a rule without a path matches nothing
    const noPath: IQorePingResponseError = { message: 'refused' };

    expect([noMessage.path, noPath.message]).toEqual(['result', 'refused']);
  });

  it('accepts only scalar values to match', () => {
    const modifiers: IQoreRestConnectionModifiers = {
      ping_response_errors: [
        { path: 'ok', value: false, message: 'refused' },
        { path: 'status', value: 'error', message: 'failed' },
        { path: 'code', value: 401, message: 'unauthorized' },
      ],
    };
    // @ts-expect-error: the value of a rule is a scalar; a structure cannot be compared reliably
    const structured: IQorePingResponseError = { path: 'error', value: { code: 1 }, message: 'x' };

    expect(modifiers.ping_response_errors).toHaveLength(3);
    expect(structured.path).toBe('error');
  });
});
