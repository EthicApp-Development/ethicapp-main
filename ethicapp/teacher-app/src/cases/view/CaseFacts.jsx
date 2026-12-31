import { useTranslation } from '../../i18n/useTranslation.js';
import { labelText } from '../library/labelText.js';

// The icon of a chip, by its tone or kind, as the AngularJS view drew them.
function chipIcon(chip) {
  if (chip.tone === 'ready' || chip.tone === 'shared') {
    return 'fa-solid fa-circle';
  }
  if (chip.tone === 'processing') {
    return 'fa-solid fa-rotate';
  }
  if (chip.tone === 'pdf-error') {
    return 'fa-solid fa-triangle-exclamation';
  }
  if (chip.tone === 'in-use') {
    return 'fa-solid fa-lock';
  }
  if (chip.kind === 'archived') {
    return 'fa-solid fa-box-archive';
  }
  return null;
}

/**
 * The case's facts as one line of chips (#1606, epic #1504), `view.chips` of
 * caseViewModel: status, archived, sharing, language, license, rights
 * status, pages and material, then its tags. A chip's parts are joined by
 * " · ".
 */
export default function CaseFacts({ chips }) {
  const { t } = useTranslation();

  return (
    <ul className="case-view-facts" aria-label={t('case_view_facts_label')}>
      {chips.map((chip, index) => {
        const icon = chipIcon(chip);
        const classes = ['case-view-chip', `case-view-chip-${chip.kind}`, chip.tone ? `case-view-chip-tone-${chip.tone}` : ''];
        return (
          <li key={`${chip.kind}-${index}`} className={classes.filter(Boolean).join(' ')} title={chip.title || undefined}>
            {icon && <i className={`${icon} case-view-chip-icon`} aria-hidden="true" />}
            {chip.parts.map((part) => labelText(t, part)).join(' · ')}
          </li>
        );
      })}
    </ul>
  );
}
