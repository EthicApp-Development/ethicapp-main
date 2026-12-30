import { useEffect, useId, useRef } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { isBlankText, scaleOptions } from '@ethicapp/teacher-helpers/sd-item-definition.js';
import { useTranslation } from '../../../../i18n/useTranslation.js';
import { CHANGE_KINDS } from '../../../model/index.js';
import { describedByOf } from '../../problems/describedBy.js';
import FieldProblems from '../../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../../problems/problemsContext.js';
import { itemTarget } from '../../problems/problemTargets.js';
import DesignRichTextEditor from '../../richText/DesignRichTextEditor.jsx';
import { currentDefinition, definitionPath } from '../itemFields.js';
import PoleField from './PoleField.jsx';

// The scale between the poles: one circle per point, as the participant
// sees it, and its values.
function ScalePreview({ points }) {
  const { t } = useTranslation();
  const options = scaleOptions(points);
  return (
    <div className="design-editor-sd-scale">
      <div className="design-editor-sd-scale-points" aria-hidden="true">
        {options.map((option) => <i key={option} className="fa-regular fa-circle" />)}
      </div>
      <small className="text-body-secondary">
        {`${t('scale_values_text')}: 1-${Number.isInteger(points) ? points : '?'}`}
      </small>
    </div>
  );
}

/**
 * A semantic differential question in its open card (#1558, "What goes in
 * the card and what goes in the inspector" of docs/design/design-editor/):
 * what the participant reads. The question, with the design's rich text
 * field; the left and right poles, which wrap; and a preview of the scale,
 * whose points the inspector sets. Empty texts are marked, as the AngularJS
 * editor marks them; whether the question is complete is the server's to
 * say: its errors show under each field, which is where "Ir" goes for them
 * (problems/, #1559).
 *
 * The question text is stored as the AngularJS sd-item-editor stores it:
 * `q_text` with `q_text_content_type` "text/markdown" once edited (#767);
 * the poles trimmed (PoleField). A question just added gets the focus.
 *
 * Props: `{ store, state, phase, item, itemIndex }` (slot `ItemCardBody`).
 */
export default function SemanticDifferentialCard({ store, state, phase, item }) {
  const { t } = useTranslation();
  const id = useId();
  const questionRef = useRef(null);
  const { definition } = item;
  const { readOnly } = state;
  const lastChange = state.lastApplied?.change;
  const justAdded = lastChange?.kind === CHANGE_KINDS.ITEM_ADDED && lastChange.itemKey === item.key;
  const questionTarget = itemTarget(item.key, 'definition/q_text');
  useProblemTarget(questionTarget, questionRef);
  // Where "Ir" ends for a field of the question that is not shown.
  useProblemTarget(itemTarget(item.key), questionRef);
  const questionProblems = useFieldProblems(state, questionTarget);
  const questionProblemsId = `${id}-question-problems`;

  useEffect(() => {
    if (justAdded) {
      questionRef.current?.focus();
    }
    // Only when the card opens: a question just added starts with its text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQuestion = ({ text, contentType }) => {
    const current = currentDefinition(store, item.key);
    if (!current) {
      return;
    }
    if (current.q_text_content_type === contentType) {
      store.setField(definitionPath(phase.key, item.key, 'q_text'), text);
    } else {
      const definitionWithText = { ...current, q_text: text, q_text_content_type: contentType };
      store.setField(definitionPath(phase.key, item.key), definitionWithText);
    }
  };
  const setPole = (field) => (value) => store.setField(definitionPath(phase.key, item.key, field), value);
  const questionText = typeof definition.q_text === 'string' ? definition.q_text : '';

  return (
    <div className="design-editor-item-body design-editor-sd-card">
      <div className="mb-3">
        <div className="form-label" id={`${id}-question`}>{t('questionText')}</div>
        {readOnly ? (
          <div className="design-editor-sd-question-text" role="group" aria-labelledby={`${id}-question`}>
            {questionText.trim() === ''
              ? <p className="text-body-secondary mb-0">{t('design_editor_item_untitled')}</p>
              : <RichText text={questionText} contentType={definition.q_text_content_type} />}
          </div>
        ) : (
          <DesignRichTextEditor
            ref={questionRef}
            store={store}
            state={state}
            text={questionText}
            contentType={definition.q_text_content_type}
            labelledBy={`${id}-question`}
            describedBy={describedByOf(questionProblems.length > 0 && questionProblemsId)}
            placeholder={t('design_editor_item_question_placeholder')}
            invalid={isBlankText(definition.q_text) || questionProblems.length > 0}
            onChange={setQuestion}
          />
        )}
        {!readOnly && <FieldProblems id={questionProblemsId} problems={questionProblems} />}
      </div>
      <div className="design-editor-sd-scale-row">
        <PoleField
          state={state}
          target={itemTarget(item.key, 'definition/l_pole')}
          id={`${id}-left`}
          label={t('corrections_left_pole')}
          placeholder={t('left')}
          value={definition.l_pole}
          disabled={readOnly}
          onChange={setPole('l_pole')}
        />
        <ScalePreview points={definition.points} />
        <PoleField
          state={state}
          target={itemTarget(item.key, 'definition/r_pole')}
          id={`${id}-right`}
          label={t('corrections_right_pole')}
          placeholder={t('right')}
          value={definition.r_pole}
          disabled={readOnly}
          onChange={setPole('r_pole')}
        />
      </div>
    </div>
  );
}
