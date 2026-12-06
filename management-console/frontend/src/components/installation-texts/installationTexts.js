// Installation texts pages (#1249), without React: the documents, the
// editor's state, the summary of a publication and the error messages. The
// backend contract is management-console/backend/routes/
// installation-texts.routes.js.

// In the order the console lists them.
export const DOCUMENT_KEYS = Object.freeze(['privacy', 'sign-up-notice', 'terms', 'cookie-notice']);
export const TEXT_LOCALES = Object.freeze(['es_CL', 'en_US']);
// The limits of institution_text_versions (V48), in characters.
export const MAX_CONTENT_LENGTH = 20000;
export const MAX_CHANGE_REASON_LENGTH = 200;

const DOCUMENT_TRANSLATION_KEYS = Object.freeze({
  privacy: 'privacy',
  'sign-up-notice': 'signUpNotice',
  terms: 'terms',
  'cookie-notice': 'cookieNotice'
});

const PREFIX = 'pages.installationTexts';

// The documents auth-backend asks every account to accept again at its next
// sign-in after a publication or a return to the bundled text (#1250,
// auth-backend/services/text-acceptance-rules.js). The terms of use and the
// cookie notice are not asked for again.
export const DOCUMENTS_ASKED_AT_SIGN_IN = Object.freeze(['privacy', 'sign-up-notice']);

export function isAskedAtSignIn(documentKey) {
  return DOCUMENTS_ASKED_AT_SIGN_IN.includes(documentKey);
}

export function isKnownText(documentKey, locale) {
  return DOCUMENT_KEYS.includes(documentKey) && TEXT_LOCALES.includes(locale);
}

// The translation key of a document's label: `<base>.documents.<key>.<field>`
// with field `name`, `where` (where users read it) or `previewWhere`.
export function documentLabelKey(documentKey, field) {
  return `${PREFIX}.documents.${DOCUMENT_TRANSLATION_KEYS[documentKey]}.${field}`;
}

export function localeLabelKey(locale) {
  return `${PREFIX}.locales.${locale}`;
}

export function editorPath(documentKey, locale) {
  return `/texts/${documentKey}/${locale}`;
}

export function historyPath(documentKey, locale) {
  return `${editorPath(documentKey, locale)}/history`;
}

// A publication date in the console's language, with the time when asked;
// '—' when there is none.
export function formatPublicationDate(value, locale, { withTime = false } = {}) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat(String(locale).replace('_', '-'), {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {})
  }).format(date);
}

// Who published a version: their name, or the account id when the account
// no longer exists (published_by has no foreign key).
export function publisherLabel(publishedBy, t) {
  if (!publishedBy) {
    return '—';
  }
  return publishedBy.name || t(`${PREFIX}.unknownPublisher`, { id: publishedBy.id });
}

// Characters as the database counts them (code points).
export function characterCount(text) {
  return Array.from(String(text ?? '')).length;
}

// The current installation text of a document (GET .../:documentKey/:locale),
// or null while the bundled text applies.
export function currentInstallationText(document) {
  const current = document?.versions?.[0];
  return current?.kind === 'text' ? current : null;
}

/**
 * What the editor shows about the draft.
 *
 * - `dirty`: the draft differs from where the editor started (the current
 *   installation text, or the bundled text when that applies); "Discard
 *   changes" goes back there.
 * - `canReview`: the draft can be published: it has text, is within the
 *   limit and differs from the current installation text. While the bundled
 *   text applies, the unchanged bundled text can be published too, which
 *   makes it the installation's own.
 *
 * @param {object} params
 * @param {string} params.draft
 * @param {string} params.baseline
 * @param {string | null} params.currentContent The current installation text, if any.
 */
export function editorState({ draft, baseline, currentContent }) {
  const characters = characterCount(draft);
  const empty = !/\S/u.test(draft);
  const overLimit = characters > MAX_CONTENT_LENGTH;
  const unchanged = currentContent !== null && draft === currentContent;

  return {
    characters,
    empty,
    overLimit,
    dirty: draft !== baseline,
    unchanged,
    canReview: !empty && !overLimit && !unchanged
  };
}

const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/u;

// The text split at its headings: [{ title, body }], where the part before
// the first heading has the title ''.
function sections(markdown) {
  const result = [{ title: '', lines: [] }];
  for (const line of String(markdown ?? '').replace(/\r\n?/gu, '\n').split('\n')) {
    const heading = ATX_HEADING.exec(line);
    if (heading) {
      result.push({ title: heading[2].trim(), lines: [] });
    } else {
      result.at(-1).lines.push(line);
    }
  }
  return result
    .map(({ title, lines }) => ({ title, body: lines.join('\n').trim() }))
    .filter((section, index) => index > 0 || section.body !== '');
}

// Sections keyed by title and occurrence, so repeated titles stay apart.
function keyedSections(markdown) {
  const seen = new Map();
  return sections(markdown).map((section) => {
    const occurrence = (seen.get(section.title) || 0) + 1;
    seen.set(section.title, occurrence);
    return { ...section, key: `${section.title}\u0000${occurrence}` };
  });
}

/**
 * What a publication changes, for the confirmation: the sections whose
 * text changed, was added or was removed, in the new text's order then the
 * removed ones, and both lengths. A section is the text under a heading; the
 * text before the first heading is the section with the title ''.
 *
 * @param {string} previous
 * @param {string} next
 * @returns {{ changedSections: { title: string, change: 'changed' | 'added' | 'removed' }[],
 *   characters: number, previousCharacters: number }}
 */
export function summarizeChanges(previous, next) {
  const before = keyedSections(previous);
  const after = keyedSections(next);
  const beforeByKey = new Map(before.map((section) => [section.key, section]));
  const afterKeys = new Set(after.map((section) => section.key));

  const changedSections = [
    ...after.flatMap((section) => {
      const old = beforeByKey.get(section.key);
      if (!old) {
        return [{ title: section.title, change: 'added' }];
      }
      return old.body === section.body ? [] : [{ title: section.title, change: 'changed' }];
    }),
    ...before
      .filter((section) => !afterKeys.has(section.key))
      .map((section) => ({ title: section.title, change: 'removed' }))
  ];

  return {
    changedSections,
    characters: characterCount(next),
    previousCharacters: characterCount(previous)
  };
}

const MAX_LISTED_SECTIONS = 5;

/**
 * The summary of summarizeChanges as one translated line, for example
 * "2 sections changed (Retention, Your rights) · 3,412 characters (before 3,180)".
 *
 * @param {ReturnType<typeof summarizeChanges>} summary
 * @param {Function} t
 * @param {string} locale The console's locale, for the numbers.
 */
export function describeChanges(summary, t, locale) {
  const numberFormat = new Intl.NumberFormat(String(locale).replace('_', '-'));
  const count = summary.changedSections.length;
  const titles = summary.changedSections.map(({ title, change }) => {
    const name = title || t(`${PREFIX}.publish.changes.introduction`);
    return change === 'changed' ? name : t(`${PREFIX}.publish.changes.${change}`, { title: name });
  });
  // A text replaced as a whole changes every section: name the first few.
  const listedTitles = titles.length > MAX_LISTED_SECTIONS
    ? [
        ...titles.slice(0, MAX_LISTED_SECTIONS - 1),
        t(`${PREFIX}.publish.changes.more`, { count: numberFormat.format(titles.length - MAX_LISTED_SECTIONS + 1) })
      ]
    : titles;
  const sectionsText = count === 0
    ? t(`${PREFIX}.publish.changes.noSections`)
    : t(`${PREFIX}.publish.changes.${count === 1 ? 'oneSection' : 'sections'}`, {
        count: numberFormat.format(count),
        titles: listedTitles.join(', ')
      });

  return t(`${PREFIX}.publish.changes.line`, {
    sections: sectionsText,
    characters: numberFormat.format(summary.characters),
    previous: numberFormat.format(summary.previousCharacters)
  });
}

/**
 * The consequences the publish confirmation lists, as translated sentences.
 *
 * For a document asked for at sign-in, the first item says how many accounts
 * must accept the new version at their next sign-in (#1250), or that every
 * account must when the figure could not be read; for a version the
 * administrator marked as a minor change, that nobody will be asked. Other
 * documents (terms of use, cookie notice) say nothing about accepting.
 *
 * @param {object} params
 * @param {Function} params.t
 * @param {string} params.documentKey
 * @param {number | null} params.currentVersion The current installation text's version, if any.
 * @param {number | null} [params.accountsAsked] The accounts that can sign in
 *   with this locale (countAccountsAskedToAccept), or null when unknown.
 * @param {string} [params.locale] The console's locale, for the number.
 * @param {boolean} [params.requiresAcceptance] False for a minor change.
 */
export function publishConsequences({
  t,
  documentKey,
  currentVersion,
  accountsAsked = null,
  locale = 'es_CL',
  requiresAcceptance = true
}) {
  let acceptance = [];
  if (isAskedAtSignIn(documentKey)) {
    acceptance = [requiresAcceptance
      ? accountsAskedSentence(t, accountsAsked, locale)
      : t(`${PREFIX}.publish.consequences.noAcceptance`)];
  }
  return [
    ...acceptance,
    currentVersion
      ? t(`${PREFIX}.publish.consequences.replacesVersion`, { version: currentVersion })
      : t(`${PREFIX}.publish.consequences.replacesBundled`),
    t(`${PREFIX}.publish.consequences.visible`, { where: t(documentLabelKey(documentKey, 'previewWhere')) }),
    t(`${PREFIX}.publish.consequences.audit`)
  ];
}

function formatCount(count, locale) {
  return new Intl.NumberFormat(String(locale).replace('_', '-')).format(count);
}

// "58 cuentas activas deberán aceptar la versión nueva ...", by number.
function accountsAskedSentence(t, accountsAsked, locale) {
  if (!Number.isInteger(accountsAsked) || accountsAsked < 0) {
    return t(`${PREFIX}.publish.consequences.mustAcceptUnknown`);
  }
  if (accountsAsked === 0) {
    return t(`${PREFIX}.publish.consequences.mustAcceptNone`);
  }
  return t(`${PREFIX}.publish.consequences.${accountsAsked === 1 ? 'mustAcceptOne' : 'mustAccept'}`, {
    count: formatCount(accountsAsked, locale)
  });
}

/**
 * The "Accepted by" cell of a history row (#1250, mockup 04). On the version
 * in force of a document asked for at sign-in: "41 de 58 cuentas", the
 * accounts up to date (their latest acceptance is at or after the latest
 * change that required acceptance) out of those asked; this holds for a
 * minor version too, which asked nobody and so leaves the figure as it was.
 * On earlier versions, and for the terms and the cookie notice: "12
 * cuentas", the accounts that accepted that exact version. For the bundled
 * text's own row, the acceptances given before the installation published
 * anything, or "Sin registro" when there are none. '—' while unknown.
 *
 * @param {object | null} figures What GET .../acceptances answered.
 * @param {{ id: number } | null} version The history row; null for the
 *   bundled text's own row.
 * @param {Function} t
 * @param {string} locale
 */
export function acceptedByLabel(figures, version, t, locale) {
  if (!figures) {
    return '—';
  }

  if (!version) {
    const acceptedBy = figures.bundledWithoutVersion?.acceptedBy;
    if (acceptedBy === null) {
      return '—';
    }
    return acceptedBy > 0 ? accountsLabel(t, acceptedBy, locale) : t(`${PREFIX}.history.noRecord`);
  }

  const row = (figures.versions || []).find((item) => item.versionId === version.id);
  if (!row) {
    return '—';
  }

  if (row.effective && figures.askedAtSignIn) {
    // Null: the bundled text in force, whose revision auth-backend could not
    // name.
    if (!Number.isInteger(figures.upToDate) || !Number.isInteger(figures.accountsAsked)) {
      return '—';
    }
    return t(`${PREFIX}.history.${figures.accountsAsked === 1 ? 'acceptedOfOne' : 'acceptedOf'}`, {
      accepted: formatCount(figures.upToDate, locale),
      total: formatCount(figures.accountsAsked, locale)
    });
  }

  return accountsLabel(t, row.acceptedBy, locale);
}

function accountsLabel(t, count, locale) {
  return t(`${PREFIX}.history.${count === 1 ? 'accountsOne' : 'accounts'}`, { count: formatCount(count, locale) });
}

// The return to the bundled text, as the history describes it: for a
// document asked for at sign-in, every account accepts the bundled text at
// its next sign-in (maintainer's decision of 5 December 2026), unless the
// administrator marks the return as a minor change (6 December 2026).
export function resetTextKeys(documentKey, requiresAcceptance = true) {
  const asked = isAskedAtSignIn(documentKey) && requiresAcceptance;
  return {
    description: `${PREFIX}.reset.${asked ? 'description' : 'descriptionNotAsked'}`,
    bundledShown: `${PREFIX}.reset.consequences.${asked ? 'bundledShown' : 'bundledShownNotAsked'}`
  };
}

const ERROR_KEYS = Object.freeze({
  VERSION_CONFLICT: `${PREFIX}.errors.versionConflict`,
  UNCHANGED_CONTENT: `${PREFIX}.errors.unchangedContent`,
  ALREADY_BUNDLED: `${PREFIX}.errors.alreadyBundled`,
  EMPTY_CONTENT: `${PREFIX}.errors.emptyContent`,
  CONTENT_TOO_LONG: `${PREFIX}.errors.contentTooLong`,
  CHANGE_REASON_TOO_LONG: `${PREFIX}.errors.changeReasonTooLong`,
  UNKNOWN_DOCUMENT: `${PREFIX}.errors.unknownDocument`,
  BUNDLED_REVISION_UNAVAILABLE: `${PREFIX}.errors.bundledRevisionUnavailable`
});

// The translation key of a write's error. A refused step-up confirmation
// never gets here: the confirmation dialog shows it.
export function installationTextErrorKey(error) {
  return ERROR_KEYS[error?.code ?? error?.message] ?? `${PREFIX}.errors.saveFailed`;
}
