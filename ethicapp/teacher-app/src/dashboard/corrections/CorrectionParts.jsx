import { useEffect, useId, useRef, useState } from 'react';
import { RESTART_REASON_MAX_LENGTH } from './phaseRestartRules.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { angularHref } from '../../shell/navigation.js';

// The parts the correction and restart dialogs share (#1534, epic #1502),
// ports of the AngularJS fragments correction-error, phase-restart-impact,
// correction-restart-confirm and correction-design-result, and of the note
// and "Also apply to the original design" fields of each dialog.

/**
 * Why the server refused a correction or a restart: correctionErrorView()
 * of dashboard/corrections/correctionOutcomes.js, with the item-level details of an
 * invalid correction. Nothing without an error.
 */
export function CorrectionError({ error }) {
  const { t } = useTranslation();

  if (!error) {
    return null;
  }
  return (
    <div className="alert alert-danger correction-error" role="alert">
      <p className="mb-0">{t(error.key, error.params)}</p>
      {error.details?.length > 0 && (
        <ul className="mb-0 mt-2">
          {error.details.map((detail, index) => (
            <li key={`${detail.key}-${index}`}>{t(detail.key, detail.params)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What a restart of the phase in progress does, with what moves to the
 * superseded run (dashboard/corrections/phaseRestartRules.js restartImpact()). While the
 * impact is read, it says so.
 */
export function RestartImpact({ impact, loading = false }) {
  const { t } = useTranslation();

  return (
    <div className="correction-restart-impact">
      {loading && <p className="text-body-secondary" role="status">{t('loading')}</p>}
      {!loading && impact && <p className="correction-restart-counts">{t('corrections_restart_impact', impact)}</p>}
      <ul className="correction-restart-effects">
        <li>{t('corrections_restart_effect_answer_again')}</li>
        <li>{t('corrections_restart_effect_rooms')}</li>
        <li>{t('corrections_restart_effect_clock')}</li>
        <li>{t('corrections_restart_effect_services')}</li>
        <li>{t('corrections_restart_effect_kept')}</li>
      </ul>
    </div>
  );
}

/**
 * The confirmation of a change that restarts the phase in progress: what
 * moves to the superseded run, and why a confirmed restart was refused.
 * Nothing is sent before the teacher confirms.
 */
export function CorrectionRestartConfirm({ phaseNumber, impact, loading, error }) {
  const { t } = useTranslation();

  return (
    <div className="correction-restart-confirm">
      <p className="correction-restart-title fw-semibold">
        <i className="fa-solid fa-rotate-left text-warning me-1" aria-hidden="true" />
        {t('corrections_restart_confirm_title', { number: phaseNumber })}
      </p>
      <RestartImpact impact={impact} loading={loading} />
      <CorrectionError error={error} />
    </div>
  );
}

// The design editor's address is an AngularJS hash route
// (correctionOutcomes.js designEditUrl), reached through the AngularJS app.
function designEditorHref(editUrl) {
  return editUrl.startsWith('#!') ? angularHref(editUrl.slice(2)) : editUrl;
}

/**
 * What a saved change carried to the library design: designCarryView() of
 * dashboard/corrections/correctionOutcomes.js, after the change was saved (`result`,
 * correctionResult()).
 */
export function CorrectionDesignResult({ result, designView }) {
  const { t } = useTranslation();

  return (
    <div className="correction-design-result">
      <p className="alert alert-success" role="status">
        <i className="fa-solid fa-check me-1" aria-hidden="true" />
        {t(result.savedKey, { number: result.phaseNumber })}
      </p>

      {designView.status === 'error' && (
        <div className="alert alert-warning" role="status">
          <p className={designView.editUrl ? '' : 'mb-0'}>{t(designView.errorKey)}</p>
          {designView.editUrl && (
            <p className="mb-0">
              <a href={designEditorHref(designView.editUrl)} target="_blank" rel="noopener">
                <i className="fa-solid fa-pen-to-square me-1" aria-hidden="true" />
                {t('corrections_design_open_editor')}
              </a>
            </p>
          )}
        </div>
      )}
      {designView.status === 'applied' && (
        <p>
          <i className="fa-solid fa-check text-success me-1" aria-hidden="true" />
          {t('corrections_design_applied')}
        </p>
      )}
      {designView.status === 'partial' && <p>{t('corrections_design_partial')}</p>}
      {designView.status === 'skipped' && <p>{t('corrections_design_skipped')}</p>}
      {designView.status === 'nothing' && <p className="text-body-secondary">{t('corrections_design_nothing')}</p>}

      {designView.skipped.map((group) => (
        <div className="correction-design-skipped" key={group.reason}>
          <p className="correction-design-skipped-reason mb-1">{t(group.key)}</p>
          <ul>
            {group.targets.map((target, index) => (
              <li key={`${target.key}-${index}`}>
                {t(target.key, target.params)}
                {target.text && `: ${target.text}`}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * The optional note of a change, behind "Add a note" (#1444), at most
 * RESTART_REASON_MAX_LENGTH characters.
 */
export function CorrectionNote({ value, onChange, disabled = false }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(value !== '');
  const id = useId();

  if (!open) {
    return (
      <div className="correction-note mb-3">
        <button
          type="button"
          className="btn btn-link btn-sm px-0 correction-note-toggle"
          aria-controls={id}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <i className="fa-solid fa-plus me-1" aria-hidden="true" />
          {t('corrections_add_note')}
        </button>
      </div>
    );
  }
  return (
    <div className="correction-note mb-3">
      <label className="form-label" htmlFor={id}>{t('corrections_reason_label')}</label>
      <textarea
        id={id}
        className="form-control"
        rows={2}
        maxLength={RESTART_REASON_MAX_LENGTH}
        placeholder={t('corrections_reason_placeholder')}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** "Also apply to the original design", with its explanation. */
export function ApplyToDesignField({ checked, onChange, disabled = false }) {
  const { t } = useTranslation();
  const id = useId();

  return (
    <div className="form-check mb-3">
      <input
        type="checkbox"
        className="form-check-input"
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label className="form-check-label" htmlFor={id}>{t('corrections_apply_to_design')}</label>
      <div className="form-text" id={`${id}-help`}>{t('corrections_apply_to_design_help')}</div>
    </div>
  );
}

/** The footer button that saves, with its spinner while the request runs. */
export function SaveButton({ submitting, disabled = false, onClick, label = 'corrections_save',
  busyLabel = 'corrections_saving', tone = 'primary', className = '', params }) {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      className={`btn btn-${tone} ${className}`.trim()}
      disabled={disabled || submitting}
      onClick={onClick}
    >
      {submitting && <i className="fa-solid fa-spinner fa-spin me-1" aria-hidden="true" />}
      {t(submitting ? busyLabel : label, params)}
    </button>
  );
}

/** "Close" once a change was saved; it takes the focus when it shows. */
export function CloseButton({ onClick }) {
  const { t } = useTranslation();
  const ref = useRef(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  return (
    <button ref={ref} type="button" className="btn btn-primary" onClick={onClick}>
      {t('corrections_close')}
    </button>
  );
}
