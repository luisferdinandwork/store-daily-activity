// lib/bc-credential-presets.ts
// ─────────────────────────────────────────────────────────────────────────────
// Client-safe: the Business Central feeds IT can configure on /it/bc-credentials
// (`business_central_settings.code`, one row per code). The server reads each row
// by its code — see lib/performance/business-central-settings.ts (sales + transfer
// orders) and lib/bc/bin-credentials.ts (Cek Bin). Adding a feed = one entry here
// plus the reader that asks for its code.
// ─────────────────────────────────────────────────────────────────────────────

export const BIN_CHECK_SETTINGS_CODE = 'bin_check';
export const BIN_LIST_SETTINGS_CODE = 'bin_list';

export interface BcCredentialPreset {
  code: string;
  name: string;
  /** What reads it, in a few words. */
  usedBy: string;
  /** What to paste into API URL. */
  urlHint: string;
  urlPlaceholder: string;
  /** Env vars used while no row with this code is active. */
  envFallback: string;
}

export const BC_CREDENTIAL_PRESETS: readonly BcCredentialPreset[] = [
  {
    code: 'sales_entries',
    name: 'Business Central Sales Entries',
    usedBy: 'Performance / target penjualan',
    urlHint: 'URL lengkap feed ppQueryTransSalesEntries.',
    urlPlaceholder: 'https://…/companies(<guid>)/ppQueryTransSalesEntries?$schemaversion=2.0',
    envFallback: 'BC_SALES_ENTRIES_URL + BC_API_USERNAME / BC_API_PASSWORD',
  },
  {
    code: 'transfer_orders',
    name: 'BC Transfer Orders (Item Return)',
    usedBy: 'Transfer Order',
    urlHint: 'URL lengkap feed ppQueryTransferOrders.',
    urlPlaceholder: 'https://…/companies(<guid>)/ppQueryTransferOrders?$schemaversion=2.0',
    envFallback: '—',
  },
  {
    code: 'whse_shipments',
    name: 'BC Posted Whse Shipments (Item Dropping)',
    usedBy: 'Transfer Order',
    urlHint: 'URL lengkap feed ppQueryPostedWhseShipments.',
    urlPlaceholder: 'https://…/companies(<guid>)/ppQueryPostedWhseShipments?$schemaversion=2.0',
    envFallback: '—',
  },
  {
    code: 'whse_receipts',
    name: 'BC Posted Whse Receipts (Item Receiving)',
    usedBy: 'Transfer Order',
    urlHint: 'URL lengkap feed ppQueryPostedWhseReceipts.',
    urlPlaceholder: 'https://…/companies(<guid>)/ppQueryPostedWhseReceipts?$schemaversion=2.0',
    envFallback: '—',
  },
  {
    code: BIN_CHECK_SETTINGS_CODE,
    name: 'BC Bin API — Hasil Cek Bin',
    usedBy: 'Cek Bin, Progres Cek Bin, Stock Opname',
    urlHint:
      'Root company API (…/companies(<guid>)) atau URL ppBinContentCheckHeaders dari Postman — query string diabaikan, entity ditambahkan otomatis.',
    urlPlaceholder: 'https://…/api/<publisher>/<group>/v1.0/companies(<guid>)',
    envFallback: 'BC_API_BIN_BASE_URL + BC_API_BIN_USERNAME / BC_API_BIN_PASSWORD',
  },
  {
    code: BIN_LIST_SETTINGS_CODE,
    name: 'BC Bin API — Daftar Bin (ppBinContentsAPI)',
    usedBy: 'Progres Cek Bin (daftar bin bulanan)',
    urlHint:
      'URL lengkap …/ppBinContentsAPI (query string diabaikan). Root company juga boleh — entity ditambahkan otomatis.',
    urlPlaceholder: 'https://…/companies(<guid>)/ppBinContentsAPI',
    envFallback: 'BC_API_BIN_LIST_URL (+ login BC_API_BIN_LIST_* atau login Cek Bin)',
  },
];

export function bcCredentialPreset(code: string): BcCredentialPreset | undefined {
  return BC_CREDENTIAL_PRESETS.find((p) => p.code === code);
}
