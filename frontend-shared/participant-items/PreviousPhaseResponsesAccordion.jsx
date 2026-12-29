import { useMemo, useState } from 'react';
import { previousPhasesForItem } from './phaseItems.js';
import { savedAnswer } from './semanticDifferentialAnswer.js';

function resolveAuthorLabel(response, useAnonymousLabels, t) {
  if (response?.isSelf === true) {
    return t('sessionDetail.previousResponsesOwnLabel');
  }

  if (useAnonymousLabels) {
    const anonMask = typeof response?.anonMask === 'string' ? response.anonMask.trim() : '';
    return anonMask.length > 0 ? anonMask : t('sessionDetail.chatAnonymousAuthor');
  }

  const authorName = typeof response?.authorName === 'string' ? response.authorName.trim() : '';
  return authorName.length > 0 ? authorName : t('sessionDetail.chatPeerAuthor');
}

/**
 * The group's answers to a semantic differential item in the same place of
 * earlier phases (#1377): each response's body read as an answer. It shows
 * the data it receives and calls no API (#1551).
 *
 * @param {object} props
 * @param {{ phases?: Array<object> }|null} props.previousResponses What GET
 *   /phases/:id/user_group/:user_id/previous_responses returns.
 * @param {{ itemType: string, order: number }} props.item The item instance.
 * @param {boolean} [props.useAnonymousLabels] Show each author's mask instead of their name.
 * @param {boolean} [props.loading]
 * @param {string} [props.errorMessage]
 * @param {(key: string, params?: object) => string} props.t
 */
export default function PreviousPhaseResponsesAccordion({
  previousResponses,
  item,
  useAnonymousLabels,
  loading,
  errorMessage,
  t
}) {
  const [openPhaseNumbers, setOpenPhaseNumbers] = useState(new Set());

  const phasesForItem = useMemo(
    () => previousPhasesForItem(previousResponses, item),
    [previousResponses, item]
  );

  if (loading) {
    return (
      <div className="text-muted small mb-3" role="status">
        {t('sessionDetail.previousResponsesLoading')}
      </div>
    );
  }

  if (errorMessage) {
    return (
      <div className="alert alert-warning py-2 mb-3" role="status">
        {errorMessage}
      </div>
    );
  }

  if (phasesForItem.length === 0) {
    return null;
  }

  const togglePhase = (phaseNumber) => {
    setOpenPhaseNumbers((current) => {
      const next = new Set(current);
      if (next.has(phaseNumber)) {
        next.delete(phaseNumber);
      } else {
        next.add(phaseNumber);
      }
      return next;
    });
  };

  return (
    <section className="border rounded p-2 mb-3 bg-light-subtle">
      <h3 className="h6 mb-1">{t('sessionDetail.previousResponsesTitle')}</h3>
      <p className="small text-muted mb-2">{t('sessionDetail.previousResponsesDescription')}</p>

      <div className="accordion">
        {phasesForItem.map((phase) => {
          const phaseNumber = Number(phase.phaseNumber);
          const isOpen = openPhaseNumbers.has(phaseNumber);
          const responses = Array.isArray(phase.task?.responses) ? phase.task.responses : [];

          return (
            <div key={`${phaseNumber}-${phase.task.itemInstanceId}`} className="accordion-item">
              <h4 className="accordion-header">
                <button
                  type="button"
                  className={`accordion-button py-2 ${isOpen ? '' : 'collapsed'}`}
                  onClick={() => togglePhase(phaseNumber)}
                  aria-expanded={isOpen}
                >
                  {t('sessionDetail.phaseN')} {phaseNumber}
                </button>
              </h4>
              <div className={`accordion-collapse collapse ${isOpen ? 'show' : ''}`}>
                <div className="accordion-body py-2">
                  {responses.length === 0 ? (
                    <p className="text-muted small mb-0">{t('sessionDetail.previousResponsesEmpty')}</p>
                  ) : (
                    <div className="d-flex flex-column gap-2">
                      {responses.map((response) => {
                        const answer = savedAnswer(response);
                        return (
                          <div key={`${phaseNumber}-${phase.task.itemInstanceId}-${response.userId}`} className="border rounded bg-white p-2">
                            <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
                              <strong className="small">{resolveAuthorLabel(response, useAnonymousLabels, t)}</strong>
                              <small className="text-muted">
                                {t('sessionDetail.previousResponsesSelectionLabel')}: {answer.value ?? '-'}
                              </small>
                            </div>
                            {answer.justification.trim().length > 0 ? (
                              <p className="mb-0 mt-1 small">{answer.justification}</p>
                            ) : (
                              <p className="mb-0 mt-1 small text-muted">{t('sessionDetail.previousResponsesNoJustification')}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
