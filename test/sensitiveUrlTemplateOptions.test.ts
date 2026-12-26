import { IQoreRestConnectionModifiers, TQoreAppWithActions } from '../src';

/**
 * An app names the options marked as sensitive that it puts into the addresses of its own requests; such addresses
 * are masked in messages
 */
describe('sensitive URL template options', () => {
  it('lets an app name the sensitive options of its request addresses', () => {
    const app = {
      name: 'Example',
      display_name: 'Example',
      short_desc: 'Example',
      desc: 'Example',
      logo: '',
      logo_file_name: 'example-logo.svg',
      logo_mime_type: 'image/svg+xml',
      actions: [],
      rest: {
        url: 'https://api.example.test',
        data: 'json',
        ping_method: 'GET',
        ping_path: '/key/{{token}}/status',
      },
      rest_modifiers: {
        url_template_options: ['token'],
        sensitive_url_template_options: ['token'],
      },
    } satisfies TQoreAppWithActions;

    expect(app.rest_modifiers.sensitive_url_template_options).toEqual(['token']);
  });

  it('accepts only a list of option names', () => {
    const modifiers: IQoreRestConnectionModifiers = {
      url_template_options: ['token', 'region'],
      sensitive_url_template_options: ['token'],
    };
    // @ts-expect-error: the options are named in a list
    const single: IQoreRestConnectionModifiers = { sensitive_url_template_options: 'token' };
    // @ts-expect-error: an option is named by its name
    const numbered: IQoreRestConnectionModifiers = { sensitive_url_template_options: [1] };

    expect(modifiers.sensitive_url_template_options).toHaveLength(1);
    expect([single, numbered]).toHaveLength(2);
  });
});
