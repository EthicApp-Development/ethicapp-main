import { TUTOR_MODE_ACTIONS } from '@ethicapp/teacher-helpers/tutor-modes.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import DesignLink from '../../DesignLink.jsx';
import { casePageTarget } from '../../designLinks.js';
import { stanceBadgeClass } from './typologyView.js';

// Whether the tutor will evaluate the question in the enhanced mode, and
// what helps when it will not: open the case, or generate the typology again.
function TutorModeNote({ question, caseId, canGenerate, onGenerate }) {
  const { t } = useTranslation();
  const mode = question.tutorMode;
  const offersCase = mode.action === TUTOR_MODE_ACTIONS.OPEN_CASE && Boolean(caseId);
  const offersGenerate = mode.action === TUTOR_MODE_ACTIONS.GENERATE_TYPOLOGY && canGenerate;

  return (
    <p
      className="small design-viewer-tutor-mode"
      data-testid="tutor-mode-note"
      data-question-id={question.id}
      data-tutor-mode={mode.enhanced ? 'enhanced' : 'basic'}
      data-tutor-mode-selected={mode.selected ? 'true' : 'false'}
    >
      {mode.enhanced && (
        <span className="text-success">
          <i className="fa-solid fa-circle-check me-1" aria-hidden="true" />
          {t('tutor_mode_enhanced_available')}
        </span>
      )}
      {mode.selected && (
        <span className="text-body-secondary">
          <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
          {t('tutor_mode_basic_selected_note')}
        </span>
      )}
      {!mode.enhanced && !mode.selected && (
        // tutor_mode_reason_* keys, from tutor-modes.js
        <span className="text-warning-emphasis">
          <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
          {`${t('tutor_mode_basic_expected')} ${t(mode.reasonKey)}`}
        </span>
      )}
      {offersCase && (
        <DesignLink className="ms-2" target={casePageTarget(caseId)} data-testid="tutor-mode-open-case">
          {t('tutor_mode_open_case')}
        </DesignLink>
      )}
      {offersGenerate && (
        <button
          type="button"
          className="btn btn-link btn-sm p-0 ms-2 align-baseline"
          data-testid="tutor-mode-generate"
          onClick={onGenerate}
        >
          {t('tutor_mode_generate_typology')}
        </button>
      )}
    </p>
  );
}

function ClaimType({ type }) {
  const { t } = useTranslation();

  return (
    <li className="design-viewer-claim-type">
      <p className="mb-1">
        {/* claim_typology_stance_* keys, from claim-typology.js */}
        <span className={`${stanceBadgeClass(type.stance)} me-2`}>{t(type.stance.key)}</span>
        <strong>{type.label}</strong>
        {type.id && <span className="text-body-secondary small ms-2">{type.id}</span>}
      </p>
      <p className="mb-1">{type.description}</p>
      {type.exampleStatement && (
        <p className="small mb-1">
          <span className="text-body-secondary">{`${t('claim_typology_example')}: `}</span>
          <q>{type.exampleStatement}</q>
        </p>
      )}
      {type.evidence.length > 0 && (
        <div className="small">
          <span className="text-body-secondary">{`${t('claim_typology_evidence')}:`}</span>
          <ul className="design-viewer-claim-evidence">
            {type.evidence.map((fact) => (
              <li key={fact.id}>
                <strong>{fact.id}</strong>
                {fact.statement && `: ${fact.statement}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/**
 * The claim typology of one tutor question in the design viewer (#1554,
 * epic #1505), under the question's item: the port of one question of the
 * AngularJS `claim-typology-questions` (#849). Its expected tutor mode
 * (#865), whether it is out of date, and its focal action and claim types,
 * or that it is being generated or has none yet. `question` is an entry of
 * claim-typology.js claimTypologyQuestions(); `state`, `caseId` and
 * `canGenerate` come from useClaimTypology(); `onGenerate` asks the panel
 * for its confirmation.
 */
export default function ClaimTypologyQuestion({ question, state, caseId, canGenerate, onGenerate }) {
  const { t } = useTranslation();
  const typology = question.typology;

  return (
    <section className="design-viewer-question-typology" aria-label={t('claim_typology_title')}>
      <h6 className="design-viewer-question-typology-title">
        <i className="fa-solid fa-sitemap me-1" aria-hidden="true" />
        {t('claim_typology_title')}
      </h6>
      {question.tutorMode && (
        <TutorModeNote question={question} caseId={caseId} canGenerate={canGenerate} onGenerate={onGenerate} />
      )}
      {question.outOfDate && (
        <p className="text-warning-emphasis small">
          <i className="fa-solid fa-clock-rotate-left me-1" aria-hidden="true" />
          {t('claim_typology_question_out_of_date')}
        </p>
      )}
      {!typology && state === 'pending' && (
        <p className="text-body-secondary small mb-0">
          <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
          {t('claim_typology_question_pending')}
        </p>
      )}
      {!typology && state !== 'pending' && (
        <p className="text-body-secondary small mb-0">{t('claim_typology_question_missing')}</p>
      )}
      {typology && (
        <>
          <p className="mb-2">
            <span className="text-body-secondary">{`${t('claim_typology_focal_action')}: `}</span>
            {typology.focalAction}
          </p>
          <ul className="list-unstyled design-viewer-claim-types">
            {typology.types.map((type, index) => <ClaimType key={`${type.id}-${index}`} type={type} />)}
          </ul>
        </>
      )}
    </section>
  );
}
