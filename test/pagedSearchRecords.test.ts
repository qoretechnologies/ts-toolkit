import {
  IQoreRecordPage,
  TQoreRecordBasedApp,
  TQoreSearchRecordsIterator,
} from '../src';

/**
 * A record-based app can declare that its search iterator reads one page per call and returns `{ records, more }`
 * (qore#10000), while existing apps returning column-format record batches or `null` continue to compile unchanged.
 */
describe('paged search records types', () => {
  it('lets a record-based app opt into search_records_pages and return IQoreRecordPage', async () => {
    const app = {
      name: 'PagedExample',
      display_name: 'Paged Example',
      short_desc: 'Paged Example',
      desc: 'Paged Example',
      logo: '',
      logo_file_name: 'paged-example.svg',
      logo_mime_type: 'image/svg+xml',
      expressions: {},
      get_table_list: () => ['items'],
      get_record_type: () => ({ type: 'hash', fields: { id: { type: 'int' } } }),
      search_records_pages: true,
      search_records: async () => {
        let page = 0;
        const iterator: TQoreSearchRecordsIterator = async () => {
          page += 1;
          if (page === 1) {
            return { records: { id: [1, 2] }, more: true };
          }
          if (page === 2) {
            return { records: { id: [3] }, more: false };
          }
          return { records: null, more: false };
        };
        return iterator;
      },
    } satisfies TQoreRecordBasedApp;

    const iter = await app.search_records();
    expect(app.search_records_pages).toBe(true);
    expect(await iter({}, 10)).toEqual({ records: { id: [1, 2] }, more: true });
    expect(await iter({}, 10)).toEqual({ records: { id: [3] }, more: false });
    expect(await iter({}, 10)).toEqual({ records: null, more: false });
  });

  it('keeps existing column-batch and sync iterators valid without search_records_pages', () => {
    const syncLegacy: TQoreSearchRecordsIterator = () => ({ id: [1, 2] });
    const syncEmpty: TQoreSearchRecordsIterator = () => null;
    const syncPage: TQoreSearchRecordsIterator = () => ({ records: { id: [1] }, more: false });
    const asyncLegacy: TQoreSearchRecordsIterator = async () => ({ id: [1] });

    const app: TQoreRecordBasedApp = {
      name: 'LegacyExample',
      display_name: 'Legacy Example',
      short_desc: 'Legacy Example',
      desc: 'Legacy Example',
      logo: '',
      logo_file_name: 'legacy-example.svg',
      logo_mime_type: 'image/svg+xml',
      expressions: {},
      get_table_list: () => ['items'],
      get_record_type: () => ({ type: 'hash', fields: { id: { type: 'int' } } }),
      search_records: async () => syncLegacy,
    };

    expect(app.search_records_pages).toBeUndefined();
    expect(syncLegacy({}, 10)).toEqual({ id: [1, 2] });
    expect(syncEmpty({}, 10)).toBeNull();
    expect(syncPage({}, 10)).toEqual({ records: { id: [1] }, more: false });
    expect(typeof asyncLegacy).toBe('function');
  });

  it('enforces the shapes of IQoreRecordPage and search_records_pages', () => {
    const withRows: IQoreRecordPage = { records: { id: [1] }, more: true };
    const finalEmpty: IQoreRecordPage = { records: null, more: false };
    // @ts-expect-error: a page must state whether more pages follow
    const missingMore: IQoreRecordPage = { records: { id: [1] } };
    // @ts-expect-error: more must be a boolean
    const badMore: IQoreRecordPage = { records: null, more: 'no' };
    // @ts-expect-error: records is required (use null when empty)
    const missingRecords: IQoreRecordPage = { more: false };
    // @ts-expect-error: search_records_pages must be a boolean
    const badFlag: Pick<TQoreRecordBasedApp, 'search_records_pages'> = { search_records_pages: 'yes' };

    expect([withRows, finalEmpty, missingMore, badMore, missingRecords, badFlag]).toHaveLength(6);
  });
});
