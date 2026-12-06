import { useMemo } from 'react';
import { useI18n } from '../app/i18n-context';
import { escapeMarkdownText } from '../utils/legalMarkdown';
import { formatAnonymizationDates, renderLegalTemplate } from '../utils/legalTemplate';

/**
 * The Markdown to render for an effective text (useEffectiveText): a bundled
 * text with the installation's values filled in, or the installation's text
 * as its administrator wrote it.
 *
 * @param {{ markdown: string, bundled: boolean }} effectiveText
 * @param {{ name: string, privacyContact: string, anonymizationDates: string[],
 *   aiServices: boolean }} institutionMetadata From useInstitutionMetadata.
 * @param {object} [markdownVariables] Values that replace the defaults.
 * @returns {string}
 */
export function useLegalMarkdown(effectiveText, institutionMetadata, markdownVariables) {
  const { locale, t } = useI18n();

  // The values are text, not Markdown: a contact written `Name <email>`
  // shows as written.
  const resolvedMarkdownVariables = useMemo(
    () => Object.fromEntries(Object.entries({
      institutionName: institutionMetadata.name || t('legal.fallbacks.institutionName'),
      privacyContact: institutionMetadata.privacyContact || t('legal.fallbacks.privacyContact'),
      anonymizationDates: formatAnonymizationDates(institutionMetadata.anonymizationDates, locale),
      aiServices: institutionMetadata.aiServices,
      ...markdownVariables
    }).map(([name, value]) => [name, typeof value === 'string' ? escapeMarkdownText(value) : value])),
    [institutionMetadata, locale, markdownVariables, t]
  );

  // The template step applies to the bundled text only.
  return useMemo(
    () => (effectiveText.bundled
      ? renderLegalTemplate(effectiveText.markdown, resolvedMarkdownVariables)
      : effectiveText.markdown),
    [effectiveText, resolvedMarkdownVariables]
  );
}
