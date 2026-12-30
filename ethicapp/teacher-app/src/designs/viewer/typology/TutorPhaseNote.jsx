import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The note of a tutor phase whose configuration chose the basic mode
 * (#870), at the end of the phase in the design viewer (#1554), as the
 * AngularJS design view shows it. `note` is useClaimTypology().phaseNote()'s
 * `{ reason, reasonKey }`, or null for none.
 */
export default function TutorPhaseNote({ note, phaseNumber }) {
  const { t } = useTranslation();

  if (!note) {
    return null;
  }
  return (
    <p
      className="small text-body-secondary design-viewer-tutor-mode mt-2 mb-0"
      data-testid="tutor-mode-phase-note"
      data-phase-number={phaseNumber}
      data-tutor-mode-reason={note.reason}
    >
      <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
      {/* tutor_mode_basic_selected_note, from tutor-modes.js */}
      {t(note.reasonKey)}
    </p>
  );
}
