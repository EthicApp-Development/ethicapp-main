import { useEffect, useRef, useState } from 'react';
import SemanticDifferentialItemForm from '@ethicapp/shared/participant-items/SemanticDifferentialItemForm.jsx';
import {
  ANSWER_PROBLEMS,
  effectiveAnswer,
  responseBody,
  savedAnswer
} from '@ethicapp/shared/participant-items/semanticDifferentialAnswer.js';
import { draftNoteFor } from '../../../utils/phaseDrafts.js';

// The note under the item about its draft (draftNoteFor): by kind, and for
// a draft that was not sent, by the reason the server would refuse it.
const DRAFT_NOTE_MESSAGE_KEYS = {
  sending: { default: 'phaseDrafts.taskSending' },
  sent: { default: 'phaseDrafts.taskSent' },
  kept: {
    default: 'phaseDrafts.taskKept',
    [ANSWER_PROBLEMS.MISSING_VALUE]: 'phaseDrafts.taskKeptMissingValue',
    [ANSWER_PROBLEMS.MISSING_JUSTIFICATION]: 'phaseDrafts.taskKeptMissingJustification',
    [ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT]: 'phaseDrafts.taskKeptJustificationTooShort'
  },
  open: {
    default: 'phaseDrafts.taskOpen',
    [ANSWER_PROBLEMS.MISSING_VALUE]: 'phaseDrafts.taskOpenMissingValue',
    [ANSWER_PROBLEMS.MISSING_JUSTIFICATION]: 'phaseDrafts.taskOpenMissingJustification',
    [ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT]: 'phaseDrafts.taskOpenJustificationTooShort'
  }
};

const FEEDBACK_MS = 2600;

/**
 * The renderer of a semantic differential item (#1377): the participant's
 * answer (the draft over the stored response), its submission as
 * `{ value, justification? }` (semantic-differential-response/v1), the note
 * about its draft once time ran out (#1118), and the group's answers to the
 * item in the same place of earlier phases.
 *
 * Receives the props every item renderer gets from PhaseView.jsx. The form
 * and the answer rules are shared (frontend-shared/participant-items/, #1551);
 * this view keeps the draft and submits.
 */
export default function SemanticDifferentialItemView({
  item,
  savedResponse,
  draft,
  onDraftChange,
  autoSendOutcome,
  unsentDraft,
  phaseOver,
  disabled,
  externalResponseProcessing,
  onSubmitResponse,
  previousResponses,
  chatAction,
  t
}) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const feedbackTimerRef = useRef(null);
  const { value, justification } = effectiveAnswer(draft, savedAnswer(savedResponse));

  useEffect(() => () => window.clearTimeout(feedbackTimerRef.current), []);

  const showFeedback = (nextFeedback) => {
    window.clearTimeout(feedbackTimerRef.current);
    setFeedback(nextFeedback);
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), FEEDBACK_MS);
  };

  // What happened to the item's draft when time ran out (#1118): sent for
  // the participant, kept on the device once the phase is over, or still to
  // be sent on a phase that takes answers after its time ran out.
  const note = draftNoteFor({ outcome: autoSendOutcome, unsent: unsentDraft, phaseOver });
  const draftNote = note
    ? { kind: note.kind, text: t(DRAFT_NOTE_MESSAGE_KEYS[note.kind][note.problem] ?? DRAFT_NOTE_MESSAGE_KEYS[note.kind].default) }
    : null;

  const submit = async () => {
    if (!Number.isInteger(value)) {
      showFeedback({ type: 'danger', message: t('sessionDetail.responseSelectScaleFirst') });
      return;
    }

    const body = responseBody({ value, justification });
    setSubmitting(true);
    onDraftChange?.({ value, justification: body.justification ?? '' });
    const result = await onSubmitResponse(body);
    setSubmitting(false);
    showFeedback({ type: result.ok ? 'success' : 'danger', message: result.message });
  };

  return (
    <SemanticDifferentialItemForm
      item={item}
      answer={{ value, justification }}
      onAnswerChange={(change) => onDraftChange?.(change)}
      onSubmit={submit}
      readOnly={disabled}
      submitting={submitting}
      externalResponseProcessing={Boolean(externalResponseProcessing)}
      feedback={feedback}
      draftNote={draftNote}
      previousResponses={previousResponses}
      chatAction={chatAction}
      t={t}
    />
  );
}
