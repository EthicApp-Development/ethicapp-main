// The sizes the import section names: the package size limit and the size
// of the chosen file (#1582). The server's limit is a binary one
// (ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, 100 MiB or 104857600 bytes by
// default), so these sizes read in binary units: "100 MiB", not "104,9 MB"
// as formatTakeoutSize of the AngularJS helpers writes it (decimal units,
// kept for the export's package size). The number is in the UI language; the
// unit comes from the catalog.

const UNITS = Object.freeze([
  { bytes: 2 ** 30, key: 'takeout_import_size_gib' },
  { bytes: 2 ** 20, key: 'takeout_import_size_mib' },
  { bytes: 2 ** 10, key: 'takeout_import_size_kib' },
  { bytes: 1, key: 'takeout_import_size_bytes' }
]);

function formatNumber(value, locale, maximumFractionDigits) {
  const options = { maximumFractionDigits };
  try {
    return new Intl.NumberFormat(String(locale || 'en_US').replace('_', '-'), options).format(value);
  } catch {
    return new Intl.NumberFormat('en-US', options).format(value);
  }
}

/**
 * A size in binary units, "100 MiB", "1,5 KiB", "1 byte" or "22 bytes".
 * Empty when the size is unknown.
 * @param {number|null|undefined} sizeBytes
 * @param {string} locale - "es_CL" or "en_US".
 * @param {(key: string, params?: object) => string} t
 */
export function formatImportSize(sizeBytes, locale, t) {
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return '';
  }
  if (sizeBytes === 1) {
    return t('takeout_import_size_byte', { value: formatNumber(1, locale, 0) });
  }
  const unit = UNITS.find((entry) => sizeBytes >= entry.bytes) ?? UNITS.at(-1);
  const value = formatNumber(sizeBytes / unit.bytes, locale, unit.bytes === 1 ? 0 : 1);
  return t(unit.key, { value });
}
