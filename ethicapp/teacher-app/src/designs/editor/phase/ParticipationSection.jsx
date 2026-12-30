import { useId } from 'react';
import { hasInvalidGroupSize, updatePhaseMode } from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import NumberStepper from './NumberStepper.jsx';
import { GROUP_SIZE_LIMITS, GROUPING_OPTIONS, groupingProblemKeys } from './phaseSettings.js';
import SettingSwitch from './SettingSwitch.jsx';
import { useTypingProblem, useWholeNumberDraft } from './useTypingProblem.js';

/**
 * "Participación" in the "Fase" tab (#1557, frame B): individual or team,
 * then for a team phase how it forms groups, the group size, the chat and
 * anonymity. The AngularJS editor's mode switch (`updatePhaseMode`),
 * `grouping-mode-selector` and group size field: keeping the previous groups
 * hides the size, as today; a size the server would refuse holds saving.
 */
export default function ParticipationSection({ store, state, phase, phaseIndex }) {
  const { t } = useTranslation();
  const baseId = useId();
  const { readOnly, document } = state;
  const team = phase.mode === 'team';
  const preserve = phase.grouping_algorithm === 'preserve';
  const path = (field) => ['phases', phase.key, field];

  const groupSize = useWholeNumberDraft(phase.stdntAmount, GROUP_SIZE_LIMITS,
    (value) => store.setField(path('stdntAmount'), value, { typing: true }));
  const sizeShown = team && !preserve;
  // Typed: within the field's limits; stored: what the server accepts.
  const sizeMarked = groupSize.typing ? groupSize.invalid : hasInvalidGroupSize([phase]);
  const sizeRefused = team && ((sizeShown && sizeMarked) || hasInvalidGroupSize([phase]));
  useTypingProblem(store, `${phase.key}:groupSize`, sizeRefused ? { messageKey: 'save_design_invalid_group_size' } : null);

  const setMode = (nextTeam) => store.editPhase(phase.key, (copy) => {
    copy.mode = nextTeam ? 'team' : 'individual';
    updatePhaseMode(copy);
  }, { path: ['mode'] });

  const problems = groupingProblemKeys(document, phaseIndex);
  const algorithm = phase.grouping_algorithm ?? '';
  const knownAlgorithm = algorithm === '' || GROUPING_OPTIONS.some((option) => option.value === algorithm);

  return (
    <section className="design-editor-settings-group" aria-labelledby={`${baseId}-title`}>
      <h3 className="h6" id={`${baseId}-title`}>{t('design_editor_phase_participation')}</h3>
      <div className="btn-group btn-group-sm w-100 mb-3" role="radiogroup" aria-labelledby={`${baseId}-title`}>
        <input
          type="radio"
          className="btn-check"
          name={`${baseId}-mode`}
          id={`${baseId}-individual`}
          checked={!team}
          disabled={readOnly}
          onChange={() => setMode(false)}
        />
        <label className="btn btn-outline-primary" htmlFor={`${baseId}-individual`}>
          <i className="fa-solid fa-user me-1" aria-hidden="true" />
          {t('design_editor_mode_individual')}
        </label>
        <input
          type="radio"
          className="btn-check"
          name={`${baseId}-mode`}
          id={`${baseId}-team`}
          checked={team}
          disabled={readOnly}
          onChange={() => setMode(true)}
        />
        <label className="btn btn-outline-primary" htmlFor={`${baseId}-team`}>
          <i className="fa-solid fa-users me-1" aria-hidden="true" />
          {t('design_editor_phase_mode_team')}
        </label>
      </div>

      {team && (
        <>
          <div className="mb-3">
            <label className="form-label" htmlFor={`${baseId}-grouping`}>{t('grouping_mode_label_text')}</label>
            <select
              id={`${baseId}-grouping`}
              className={`form-select form-select-sm${problems.length > 0 ? ' is-invalid' : ''}`}
              value={algorithm}
              disabled={readOnly}
              aria-describedby={problems.length > 0 ? `${baseId}-grouping-problems` : undefined}
              onChange={(event) => store.setField(
                path('grouping_algorithm'),
                event.target.value === '' ? null : event.target.value,
                { typing: false }
              )}
            >
              <option value="">{t('no_grouping_mode_selected_text')}</option>
              {GROUPING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
              ))}
              {!knownAlgorithm && <option value={algorithm}>{algorithm}</option>}
            </select>
            {problems.length > 0 && (
              <div className="invalid-feedback d-block" id={`${baseId}-grouping-problems`}>
                {problems.map((key) => <div key={key}>{t(key)}</div>)}
              </div>
            )}
          </div>

          {sizeShown && (
            <div className="mb-3">
              <label className="form-label" htmlFor={`${baseId}-size`}>{t('group_size_label')}</label>
              <NumberStepper
                id={`${baseId}-size`}
                draft={groupSize}
                limits={GROUP_SIZE_LIMITS}
                unit={t('design_editor_phase_participants')}
                label={t('group_size_label')}
                invalid={sizeMarked}
                describedBy={sizeMarked ? `${baseId}-size-problem` : undefined}
                disabled={readOnly}
              />
              {sizeMarked && (
                <div className="invalid-feedback d-block" id={`${baseId}-size-problem`}>
                  {t('design_editor_phase_group_size_invalid', GROUP_SIZE_LIMITS)}
                </div>
              )}
            </div>
          )}

          <SettingSwitch
            id={`${baseId}-chat`}
            label={t('design_editor_phase_chat')}
            checked={phase.chat === true}
            disabled={readOnly}
            onChange={(checked) => store.setField(path('chat'), checked, { typing: false })}
          />
          <SettingSwitch
            id={`${baseId}-anonymous`}
            label={t('design_editor_phase_anonymous')}
            checked={phase.anonymous === true}
            disabled={readOnly}
            onChange={(checked) => store.setField(path('anonymous'), checked, { typing: false })}
          />
        </>
      )}
    </section>
  );
}
