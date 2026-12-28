import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { countWords, minimumJustificationWords, scalePoints } from '../../../utils/semanticDifferentialAnswer.js';

const DRAFT_NOTE_STYLES = {
  sending: { className: 'text-secondary', iconClass: 'fa-solid fa-paper-plane' },
  sent: { className: 'text-success-emphasis', iconClass: 'fa-solid fa-circle-check' },
  kept: { className: 'text-warning-emphasis', iconClass: 'fa-solid fa-floppy-disk' },
  open: { className: 'text-info-emphasis', iconClass: 'fa-solid fa-pen-to-square' }
};

// The form of a semantic differential item (#1377): its question, the scale
// between its poles, the justification when the definition asks for one,
// and the submit button. `definition` is the item instance's
// `semantic-differential/v1` definition.
export default function SemanticDifferentialItemForm({
  itemInstanceId,
  definition,
  disabled,
  selectedValue,
  justification,
  feedback,
  draftNote,
  submitting,
  externalResponseProcessing,
  previousResponsesContent,
  onValueChange,
  onJustificationChange,
  onSubmit,
  chatAction,
  t
}) {
  const fieldId = `item-${itemInstanceId}`;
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
                  disabled={disabled}
                  onChange={() => onValueChange(scaleValue)}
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
            readOnly={disabled}
            onChange={(event) => onJustificationChange(event.target.value)}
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
          disabled={disabled || submitting || externalResponseProcessing}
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

      {previousResponsesContent}

      <hr className="my-3" />
    </article>
  );
}
