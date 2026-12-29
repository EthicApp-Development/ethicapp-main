import RichText from '../rich-text/RichText.jsx';
import PreviousPhaseResponsesAccordion from './PreviousPhaseResponsesAccordion.jsx';
import { itemInstanceIdOf } from './phaseItems.js';
import { countWords, minimumJustificationWords, scalePoints } from './semanticDifferentialAnswer.js';

const DRAFT_NOTE_STYLES = {
  sending: { className: 'text-secondary', iconClass: 'fa-solid fa-paper-plane' },
  sent: { className: 'text-success-emphasis', iconClass: 'fa-solid fa-circle-check' },
  kept: { className: 'text-warning-emphasis', iconClass: 'fa-solid fa-floppy-disk' },
  open: { className: 'text-info-emphasis', iconClass: 'fa-solid fa-pen-to-square' }
};

/**
 * The form of a semantic differential item (#1377): its question, the scale
 * between its poles, the justification when the definition asks for one, the
 * submit button, and the group's answers to the item in earlier phases. It
 * keeps no state and calls no API: the app passes the answer to show and
 * stores what the participant changes (#1551).
 *
 * @param {object} props
 * @param {{ itemInstanceId: number, definition: object, order?: number }} props.item
 *   The item instance; `definition` is its `semantic-differential/v1` definition.
 * @param {{ value: number|null, justification: string }} [props.answer] What the form shows.
 * @param {(change: { value: number }|{ justification: string }) => void} [props.onAnswerChange]
 *   Called with the field the participant changed.
 * @param {() => void} [props.onSubmit] Called by the submit button.
 * @param {boolean} [props.readOnly] Locks the scale, the justification and the submit button.
 * @param {boolean} [props.submitDisabled] Locks only the submit button.
 * @param {boolean} [props.submitting] The answer is being sent.
 * @param {boolean} [props.externalResponseProcessing] An external service is processing the answer.
 * @param {{ type: string, message: string }|null} [props.feedback] A Bootstrap alert beside the button.
 * @param {{ kind: string, text: string }|null} [props.draftNote] The note about the item's draft.
 * @param {{ enabled: boolean, loading?: boolean, error?: string, data?: object|null,
 *   useAnonymousLabels?: boolean }|null} [props.previousResponses] The group's earlier answers.
 * @param {import('react').ReactNode} [props.chatAction] A control shown left of the submit button.
 * @param {(key: string, params?: object) => string} props.t
 */
export default function SemanticDifferentialItemForm({
  item,
  answer,
  onAnswerChange,
  onSubmit,
  readOnly = false,
  submitDisabled = false,
  submitting = false,
  externalResponseProcessing = false,
  feedback = null,
  draftNote = null,
  previousResponses = null,
  chatAction = null,
  t
}) {
  const definition = item?.definition;
  const selectedValue = answer?.value ?? null;
  const justification = answer?.justification ?? '';
  const fieldId = `item-${itemInstanceIdOf(item)}`;
  const points = scalePoints(definition);
  const wordCount = countWords(justification);
  const minimumWords = minimumJustificationWords(definition);
  const draftNoteStyle = draftNote ? DRAFT_NOTE_STYLES[draftNote.kind] ?? DRAFT_NOTE_STYLES.kept : null;
  const isBelowMinimumWords = Number.isInteger(minimumWords) && wordCount < minimumWords;

  return (
    <article>
      <RichText className="fw-semibold mb-2" text={definition?.q_text ?? ''} contentType={definition?.q_text_content_type} />
      <div className="row align-items-center g-2 mb-3">
        <div className="col-3 text-start">
          <small className="text-muted">{definition?.l_pole ?? ''}</small>
        </div>
        <div className="col-6 d-flex justify-content-center flex-nowrap gap-2">
          {Array.from({ length: points }, (_, idx) => idx + 1).map((scaleValue) => {
            const radioId = `${fieldId}-value-${scaleValue}`;

            return (
              <div key={radioId} className="form-check form-check-inline m-0 d-inline-flex align-items-center">
                <input
                  id={radioId}
                  type="radio"
                  name={`${fieldId}-scale`}
                  className="form-check-input"
                  checked={selectedValue === scaleValue}
                  disabled={readOnly}
                  onChange={() => onAnswerChange?.({ value: scaleValue })}
                />
                <label htmlFor={radioId} className="form-check-label ms-1">
                  {scaleValue}
                </label>
              </div>
            );
          })}
        </div>
        <div className="col-3 text-end">
          <small className="text-muted">{definition?.r_pole ?? ''}</small>
        </div>
      </div>

      {definition?.just_required === true ? (
        <div className="mb-3">
          <label htmlFor={`${fieldId}-justification`} className="form-label small text-muted mb-1">
            {t('sessionDetail.justificationLabel')}
          </label>
          <textarea
            id={`${fieldId}-justification`}
            className="form-control"
            rows={3}
            value={justification}
            readOnly={readOnly}
            onChange={(event) => onAnswerChange?.({ justification: event.target.value })}
            placeholder={t('sessionDetail.justificationPlaceholder')}
          />
          <div className="d-flex justify-content-between align-items-center mt-2 gap-2 flex-wrap">
            <small className={`mb-0 ${isBelowMinimumWords ? 'text-danger' : 'text-muted'}`}>
              {t('sessionDetail.justificationWordCountLabel')}: {wordCount}
            </small>
            {Number.isInteger(minimumWords) ? (
              <small className={`mb-0 ${isBelowMinimumWords ? 'text-danger' : 'text-muted'}`}>
                {t('sessionDetail.justificationWordMinimumLabel')}: {minimumWords}
              </small>
            ) : null}
          </div>
        </div>
      ) : null}

      {draftNote ? (
        <p className={`small mb-2 d-flex align-items-start gap-2 ${draftNoteStyle.className}`}>
          <i className={`${draftNoteStyle.iconClass} mt-1`} aria-hidden="true" />
          <span>{draftNote.text}</span>
        </p>
      ) : null}

      <div className="d-flex justify-content-end align-items-center gap-2">
        {chatAction}

        {feedback ? (
          <div
            className={`alert alert-${feedback.type} py-1 px-2 mb-0`}
            role="status"
            aria-live="polite"
          >
            {feedback.message}
          </div>
        ) : null}
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={readOnly || submitDisabled || submitting || externalResponseProcessing}
          onClick={onSubmit}
        >
          <span className="d-inline-flex align-items-center gap-2">
            {externalResponseProcessing && !submitting ? (
              <span className="spinner-border spinner-border-sm" aria-hidden="true" />
            ) : (
              <i className="fa-solid fa-paper-plane" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? t('sessionDetail.submittingResponse')
                : externalResponseProcessing
                  ? t('sessionDetail.externalResponseProcessingButton')
                  : t('sessionDetail.submitResponse')}
            </span>
          </span>
        </button>
      </div>

      {previousResponses?.enabled ? (
        <>
          <br />
          <hr />
          <PreviousPhaseResponsesAccordion
            previousResponses={previousResponses.data}
            item={item}
            useAnonymousLabels={previousResponses.useAnonymousLabels}
            loading={previousResponses.loading}
            errorMessage={previousResponses.error}
            t={t}
          />
        </>
      ) : null}

      <hr className="my-3" />
    </article>
  );
}
