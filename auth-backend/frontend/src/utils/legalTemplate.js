// Template step for the bundled legal texts, applied before the Markdown is
// rendered (#1246). It lets one text hold for every installation:
//
//   {{name}}            is replaced by the value of `name`, or by nothing.
//   {{#if name}}        keeps the lines up to {{else}} or {{/if}} when `name`
//   {{else}}            has a value, and the lines after {{else}} when it has
//   {{/if}}             none.
//
// The three block directives must be alone on their line. Blocks do not nest.
// A directive line is removed whole, so a conditional list item leaves no gap
// in its list. A value counts as present unless it is undefined, null, false
// or an empty string.

const IF_DIRECTIVE = /^\{\{\s*#if\s+([a-zA-Z0-9_]+)\s*\}\}$/;
const ELSE_DIRECTIVE = /^\{\{\s*else\s*\}\}$/;
const END_DIRECTIVE = /^\{\{\s*\/if\s*\}\}$/;
const VARIABLE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

function hasValue(value) {
  return value !== undefined && value !== null && value !== false && value !== '';
}

function applyConditionalBlocks(markdown, variables) {
  const kept = [];
  // null outside a block; inside one, whether the current branch is shown.
  let showing = null;

  for (const line of markdown.split('\n')) {
    const directive = line.trim();
    const ifMatch = IF_DIRECTIVE.exec(directive);

    if (ifMatch) {
      showing = hasValue(variables[ifMatch[1]]);
    } else if (ELSE_DIRECTIVE.test(directive)) {
      showing = showing === null ? null : !showing;
    } else if (END_DIRECTIVE.test(directive)) {
      showing = null;
    } else if (showing !== false) {
      kept.push(line);
    }
  }

  return kept.join('\n');
}

export function renderLegalTemplate(markdown, variables = {}) {
  return applyConditionalBlocks(markdown, variables).replace(VARIABLE, (_, key) => {
    const value = variables[key];
    return hasValue(value) ? String(value) : '';
  });
}

const MONTH_DAY_PATTERN = /^(\d{2})-(\d{2})$/;

/**
 * Writes the installation's anonymization dates (`MM-DD`, as GET /institution
 * returns them) as a phrase in the reader's language: "June 30",
 * "1 de enero y 1 de julio". Returns an empty string when there are no dates,
 * so `{{#if anonymizationDates}}` selects the wording without dates.
 *
 * @param {unknown} dates
 * @param {string} locale An application locale such as `es_CL`.
 * @returns {string}
 */
export function formatAnonymizationDates(dates, locale) {
  if (!Array.isArray(dates) || dates.length === 0) {
    return '';
  }

  const languageTag = String(locale || 'en_US').replace('_', '-');
  const dateFormat = new Intl.DateTimeFormat(languageTag, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC'
  });
  const phrases = [];

  for (const date of dates) {
    const match = MONTH_DAY_PATTERN.exec(String(date));
    if (!match) {
      return '';
    }
    // 2000 is a leap year, so the leap day formats as itself.
    phrases.push(dateFormat.format(new Date(Date.UTC(2000, Number(match[1]) - 1, Number(match[2])))));
  }

  return new Intl.ListFormat(languageTag, { style: 'long', type: 'conjunction' }).format(phrases);
}
