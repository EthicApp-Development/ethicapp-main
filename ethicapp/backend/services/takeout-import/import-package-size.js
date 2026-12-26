import process from "process";

/**
 * The largest takeout package a teacher may upload for an import (epic #1460,
 * decision 6): ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, 100 MiB (104857600 bytes)
 * by default. The largest real takeout known when the import was built was
 * 16 MB. The upload refuses a larger file with PACKAGE_TOO_LARGE, and the
 * package reader uses the same value as the overall size limit. The NGINX
 * body size of the upload route must allow it.
 */

export const MAX_PACKAGE_BYTES_VARIABLE = "ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES";

export const DEFAULT_MAX_PACKAGE_BYTES = 100 * 1024 * 1024;

/**
 * The limit from the variable's value: a positive integer of bytes. Unset or
 * empty gives the default; anything else gives the default with a warning.
 * @param {string|undefined} value
 * @param {{ warn: Function }} [logger]
 * @returns {number}
 */
export function resolveMaxPackageBytes(value, logger = console) {
    if (value === undefined || value === null || String(value).trim() === "") {
        return DEFAULT_MAX_PACKAGE_BYTES;
    }
    const text = String(value).trim();
    const configured = Number(text);
    if (/^\d+$/.test(text) && Number.isSafeInteger(configured) && configured > 0) {
        return configured;
    }
    logger.warn(`[takeout-import] ${MAX_PACKAGE_BYTES_VARIABLE} is not a positive integer; `
        + `using ${DEFAULT_MAX_PACKAGE_BYTES} bytes.`);
    return DEFAULT_MAX_PACKAGE_BYTES;
}

let configuredMaxPackageBytes = null;

/**
 * The limit of this process, read from the environment once.
 * @returns {number}
 */
export function maxPackageBytes() {
    configuredMaxPackageBytes ??= resolveMaxPackageBytes(process.env[MAX_PACKAGE_BYTES_VARIABLE]);
    return configuredMaxPackageBytes;
}
