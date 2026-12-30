import { useId } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { serverProblemsOfItem } from '../problems/designProblems.js';
import FieldProblems from '../problems/FieldProblems.jsx';
import { useDesignProblems, useProblemTarget } from '../problems/problemsContext.js';
import { itemTarget } from '../problems/problemTargets.js';

function UnsupportedNotice({ noticeRef, describedBy }) {
  const { t } = useTranslation();
  return (
    <p
      ref={noticeRef}
      className="alert alert-secondary small py-2 mb-0"
      role="note"
      tabIndex={noticeRef ? -1 : undefined}
      aria-describedby={describedBy}
    >
      <i className="fa-solid fa-lock me-1" aria-hidden="true" />
      {t('design_editor_item_unsupported_notice')}
    </p>
  );
}

/**
 * The open card of a question this editor cannot edit (#1558): a type that
 * is not available yet, such as a converted ranking's rankable list, or a
 * definition schema the editor does not read. Its text, read-only, and a
 * notice; the question is saved as it is, and can still be moved or
 * deleted. Its completeness errors, which no field here can fix, are listed
 * under the notice, and the notice is where "Ir" goes for any of them
 * (problems/, #1559).
 *
 * Props: `{ store, state, phase, item, itemIndex }` (slot `ItemCardBody`).
 */
export function UnsupportedItemCard({ state, item }) {
  const problemsId = useId();
  const noticeRef = useProblemTarget(itemTarget(item.key), undefined, { coversDescendants: true });
  const problems = serverProblemsOfItem(useDesignProblems(state), item.key);
  const definition = item.definition ?? {};
  const text = typeof definition.q_text === 'string' ? definition.q_text : '';

  return (
    <div className="design-editor-item-body">
      {text.trim() !== '' && (
        <div className="mb-2">
          <RichText text={text} contentType={definition.q_text_content_type} />
        </div>
      )}
      <UnsupportedNotice noticeRef={noticeRef} describedBy={problems.length > 0 ? problemsId : undefined} />
      <FieldProblems id={problemsId} problems={problems} />
    </div>
  );
}

/**
 * The "Pregunta" tab of a question this editor cannot edit (#1558): the
 * notice, under the tab's code and type.
 *
 * Props: `{ store, state, phase, item, itemIndex }` (slot `ItemInspector`).
 */
export function UnsupportedItemInspector() {
  return <UnsupportedNotice />;
}
