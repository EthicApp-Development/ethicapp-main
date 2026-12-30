import { designErrorView } from '@ethicapp/teacher-helpers/design-error-view.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { DESIGN_REFUSAL_CODES } from '../../api/designRefusals.js';

function locationText(error, t) {
  if (error.itemNumber) {
    return `${t('design_error_location_question', { phase: error.phaseNumber, question: error.itemNumber })}: `;
  }
  if (error.phaseNumber) {
    return `${t('phase_title_prefix')} ${error.phaseNumber}: `;
  }
  return '';
}

/**
 * Why the last save was refused (#1556), with the AngularJS editor's
 * message keys (design-save-errors.js): a design that is not a well-formed
 * v2 document lists the server's reasons where they lie now, as the
 * AngularJS summary's "design-save-refused" block does. The case cleared,
 * or the case and the language put back, stay until dismissed, since the
 * editor saves the rest by itself.
 *
 * Props: `{ message, document, onDismiss }`; `message` the saving
 * controller's (`{ messageKey, tone, code, errors?, sticky? }`).
 */
export default function SaveRefusalAlert({ message, document, onDismiss }) {
  const { t } = useTranslation();
  const shapeErrors = message.code === DESIGN_REFUSAL_CODES.INVALID_DESIGN_DOCUMENT
    ? designErrorView(message.errors ?? [], document).list
    : [];

  return (
    <div
      className={`alert ${message.tone === 'danger' ? 'alert-danger' : 'alert-warning'} design-editor-save-refused mb-0`}
      role="alert"
      data-testid="design-save-refused"
    >
      <div className="d-flex align-items-start gap-2">
        <div className="flex-grow-1">
          <p className="mb-0">{t(message.messageKey)}</p>
          {shapeErrors.length > 0 && (
            <>
              <p className="mt-2 mb-1"><strong>{t('design_save_refused_title')}</strong></p>
              <ul className="list-unstyled mb-0">
                {shapeErrors.map((error, index) => (
                  // The same message can repeat at two places.
                  <li key={index}>{locationText(error, t)}{t(error.key, error.params)}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        {message.sticky && (
          <button type="button" className="btn-close" aria-label={t('designs_notice_dismiss')} onClick={onDismiss} />
        )}
      </div>
    </div>
  );
}
