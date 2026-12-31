import { useEffect, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { goToCaseSection } from './caseEditorFocus.js';
import { caseSectionElementId } from './caseForm.js';
import SectionMark from './SectionMark.jsx';

// The part of the window, below the sticky bars, whose top section is "in view".
const IN_VIEW_MARGIN = '-150px 0px -55% 0px';

/** The id of the section in view, the first one while nothing is observed. */
function useSectionInView(sectionIds) {
  const key = sectionIds.join(' ');
  const [inView, setInView] = useState(null);

  useEffect(() => {
    if (typeof IntersectionObserver !== 'function') {
      return undefined;
    }
    const ids = key.split(' ');
    const visible = new Map();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        visible.set(entry.target.id, entry.isIntersecting);
      }
      const first = ids.find((id) => visible.get(caseSectionElementId(id)));
      if (first) {
        setInView(first);
      }
    }, { rootMargin: IN_VIEW_MARGIN });
    for (const id of ids) {
      const element = document.getElementById(caseSectionElementId(id));
      if (element) {
        observer.observe(element);
      }
    }
    return () => observer.disconnect();
  }, [key]);

  return sectionIds.includes(inView) ? inView : sectionIds[0];
}

/**
 * "En esta página" (#1607; frames A to I): the form's sections, sticky at the
 * right of the form from 1200 px. A link scrolls to its section and focuses
 * its heading; the section in view is marked, and each says how many
 * problems it has, that it is locked, complete or optional (SectionMark).
 *
 * Props: `{ sections }`, caseFormSections.
 */
export default function SectionIndex({ sections }) {
  const { t } = useTranslation();
  const inView = useSectionInView(sections.map((section) => section.id));

  return (
    <nav className="case-editor-index" aria-labelledby="case-editor-index-title">
      <h2 id="case-editor-index-title" className="case-editor-index-title">{t('case_editor_index_title')}</h2>
      <ol className="list-unstyled case-editor-index-list">
        {sections.map((section) => (
          <li key={section.id}>
            <a
              href={`#${caseSectionElementId(section.id)}`}
              className="case-editor-index-link"
              aria-current={inView === section.id ? 'location' : undefined}
              onClick={(event) => {
                event.preventDefault();
                goToCaseSection(section.id);
              }}
            >
              <span>{t(section.titleKey)}</span>
              <SectionMark section={section} />
            </a>
          </li>
        ))}
      </ol>
      <p className="form-text case-editor-index-note">{t('required_field_note')}</p>
    </nav>
  );
}
