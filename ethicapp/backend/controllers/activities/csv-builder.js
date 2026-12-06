const UTF8_BOM = "\uFEFF";

// Spreadsheet programs read a cell that starts with one of these characters as
// a formula. A report is opened in one, so a text cell that starts with one
// gets a leading apostrophe, which makes the program show it as text. Numbers
// keep their sign: "-3" and "+2.5" stay as they are.
const FORMULA_START = /^[=+\-@\t\r]/u;
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/u;

export function neutraliseSpreadsheetText(text) {
    if (FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) {
        return `'${text}`;
    }
    return text;
}

function csvEscape(value) {
    if (value === undefined || value === null) {
        return "\"\"";
    }

    const serializedValue = value instanceof Date
        ? value.toISOString()
        : neutraliseSpreadsheetText(String(value));
    return `"${serializedValue.replaceAll("\"", "\"\"")}"`;
}

export function buildCsv(columns, rows) {
    const lines = [
        columns.map(csvEscape).join(","),
        ...rows.map(row => columns.map(column => csvEscape(row[column])).join(",")),
    ];

    return `${UTF8_BOM}${lines.join("\n")}\n`;
}
