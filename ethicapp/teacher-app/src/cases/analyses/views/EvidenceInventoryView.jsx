import { useId, useMemo, useState } from 'react';
import {
  canEditEvidenceInventory,
  countQuotesNotFound,
  createEditableInventory,
  evidenceInventorySaveError,
  groupFacts,
  isEvidenceInventoryReviewed
} from '@ethicapp/teacher-helpers/evidence-inventory.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { httpRejectionOf } from '../caseAnalysisRefusals.js';
import { useMountedRef } from '../useMountedRef.js';
import {
  createInventoryDraft,
  createLocalKeys,
  inventoryDraftDocument,
  inventoryDraftMissesStatements,
  isBlankText,
  newInventoryExclusion,
  newInventoryFact
} from './analysisDrafts.js';

function SaveAlert({ alert }) {
  const { t } = useTranslation();
  if (!alert) {
    return null;
  }
  // case_evidence_inventory_saved, case_evidence_inventory_error_invalid,
  // case_evidence_inventory_error_not_editable,
  // case_evidence_inventory_error_processing,
  // case_evidence_inventory_error_generic
  return (
    <div className={`alert alert-${alert.type}`} role="alert">
      {t(alert.messageKey)}
      {alert.details.length > 0 && (
        <ul className="mb-0">
          {alert.details.map((detail, index) => <li key={index}>{detail}</li>)}
        </ul>
      )}
    </div>
  );
}

function ReadInventory({ inventory }) {
  const { t } = useTranslation();
  const factGroups = groupFacts(inventory.facts);
  const quotesNotFound = countQuotesNotFound(inventory.facts);

  return (
    <div>
      {quotesNotFound > 0 && (
        <div className="alert alert-warning">
          <i className="fa-solid fa-quote-left me-1" aria-hidden="true" />
          {t('case_evidence_inventory_quotes_not_found_summary', { count: quotesNotFound })}
        </div>
      )}

      <h4 className="case-evidence-inventory-section-title">{t('case_evidence_inventory_facts')}</h4>
      {inventory.facts.length === 0 && <p className="text-body-secondary">{t('case_evidence_inventory_no_facts')}</p>}
      {factGroups.map((group, groupIndex) => (
        <section className="case-evidence-inventory-group" key={groupIndex}>
          <h5 className="case-evidence-inventory-group-title">{group.name}</h5>
          {group.facts.map((fact, index) => (
            <div className="case-evidence-inventory-item" key={index}>
              <p className="case-evidence-inventory-line">
                <span className="badge text-bg-primary me-1">{fact.id}</span>
                <strong>{fact.label}</strong>{`: ${fact.statement ?? ''}`}
              </p>
              {fact.sourceQuote && (
                <p className="case-evidence-inventory-line case-evidence-inventory-quote">
                  <i className="fa-solid fa-quote-left text-body-secondary me-1" aria-hidden="true" />
                  <span className="visually-hidden">{`${t('case_evidence_inventory_field_source_quote')}: `}</span>
                  {fact.sourceQuote}
                  {!fact.sourceQuoteFound && (
                    <span className="badge text-bg-warning ms-1">{t('case_evidence_inventory_quote_not_found')}</span>
                  )}
                </p>
              )}
              {fact.countingNote && (
                <p className="case-evidence-inventory-line form-text">
                  <i className="fa-solid fa-calculator me-1" aria-hidden="true" />
                  {`${t('case_evidence_inventory_counting_note')}: ${fact.countingNote}`}
                </p>
              )}
            </div>
          ))}
        </section>
      ))}

      <h4 className="case-evidence-inventory-section-title">{t('case_evidence_inventory_exclusions')}</h4>
      {inventory.exclusions.length === 0 && (
        <p className="text-body-secondary">{t('case_evidence_inventory_no_exclusions')}</p>
      )}
      {inventory.exclusions.map((exclusion, index) => (
        <div className="case-evidence-inventory-item" key={index}>
          <p className="case-evidence-inventory-line">
            <span className="badge text-bg-secondary me-1">{exclusion.id}</span>
            <strong>{exclusion.label}</strong>{`: ${exclusion.statement ?? ''}`}
          </p>
          {exclusion.reason && <p className="case-evidence-inventory-line form-text">{exclusion.reason}</p>}
        </div>
      ))}
    </div>
  );
}

// The header of a fact or an exclusion being edited: its id, or "New", and
// "Remove".
function EditItemHeader({ id, badgeClass, onRemove }) {
  const { t } = useTranslation();
  return (
    <div className="case-evidence-inventory-edit-item-header">
      {id
        ? <span className={`badge ${badgeClass}`}>{id}</span>
        : <span className="badge text-bg-info">{t('case_evidence_inventory_new_item')}</span>}
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onRemove}>
        <i className="fa-solid fa-trash text-danger me-1" aria-hidden="true" />
        {t('case_evidence_inventory_remove')}
      </button>
    </div>
  );
}

/**
 * The evidence inventory tab (#1605, #652), as the AngularJS
 * `case-evidence-inventory-view`: the review panel of the
 * `case-analyst-evidence-inventory` analysis (document
 * evidence-inventory/v1). The teacher reads the facts by theme with their
 * quotes, edits, adds and removes facts and exclusions, and saves the
 * inventory as reviewed (PUT /cases/:id/analyses/:serviceId), which checks
 * every quote again against the case text. "Generate again" and the
 * generation status belong to the panel. A reloaded analysis replaces what
 * is read; a draft being edited is kept until it is saved or cancelled.
 */
export default function EvidenceInventoryView({
  analysis,
  caseId,
  onAnalysisUpdated,
  caseAnalysesApi,
  logger = console
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const [nextKey] = useState(() => createLocalKeys(`${baseId}-item`));
  const [draft, setDraft] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState(null);
  const mounted = useMountedRef();
  const document = analysis?.document;
  const inventory = useMemo(() => createEditableInventory(document), [document]);

  const editing = draft !== null;
  const reviewed = isEvidenceInventoryReviewed(analysis);
  const editable = canEditEvidenceInventory(analysis);
  const canEdit = !editing && !saving && editable;
  const canSave = !saving && editable;
  const missingStatements = editing && inventoryDraftMissesStatements(draft);

  const startEditing = () => {
    setDraft(createInventoryDraft(document, nextKey));
    setSubmitted(false);
    setAlert(null);
  };

  const cancelEditing = () => {
    setDraft(null);
    setSubmitted(false);
    setAlert(null);
  };

  const updateRow = (list, index, field, value) => {
    setDraft((previous) => ({
      ...previous,
      [list]: previous[list].map((row, position) => (position === index ? { ...row, [field]: value } : row))
    }));
  };

  const removeRow = (list, index) => {
    setDraft((previous) => ({ ...previous, [list]: previous[list].filter((_row, position) => position !== index) }));
  };

  const addFact = () => {
    setDraft((previous) => ({
      ...previous,
      facts: [...previous.facts, newInventoryFact(previous.facts[previous.facts.length - 1], nextKey)]
    }));
  };

  const addExclusion = () => {
    setDraft((previous) => ({ ...previous, exclusions: [...previous.exclusions, newInventoryExclusion(nextKey)] }));
  };

  const save = async (event) => {
    event.preventDefault();
    if (inventoryDraftMissesStatements(draft)) {
      setSubmitted(true);
      return;
    }
    if (!canSave) {
      return;
    }
    setSaving(true);
    setAlert(null);
    try {
      const saved = await caseAnalysesApi.save(caseId, analysis?.serviceId, inventoryDraftDocument(draft));
      if (!mounted.current) {
        return;
      }
      setDraft(null);
      setSubmitted(false);
      setAlert({ type: 'success', messageKey: 'case_evidence_inventory_saved', details: [] });
      onAnalysisUpdated?.(saved);
    } catch (error) {
      logger.error('[EvidenceInventoryView] Could not save the inventory.', error);
      if (mounted.current) {
        setAlert({ type: 'danger', ...evidenceInventorySaveError(httpRejectionOf(error)) });
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
      }
    }
  };

  const fieldId = (row, field) => `${baseId}-${row.localKey}-${field}`;
  const invalid = (value) => submitted && isBlankText(value);

  return (
    <div className="case-evidence-inventory">
      <div className="case-evidence-inventory-header">
        {reviewed
          ? <span className="badge text-bg-success">{t('case_evidence_inventory_state_reviewed')}</span>
          : <span className="badge text-bg-warning">{t('case_evidence_inventory_state_draft')}</span>}
        <span className="text-body-secondary small">
          {t('case_evidence_inventory_counts', { facts: inventory.facts.length, exclusions: inventory.exclusions.length })}
        </span>
        {canEdit && (
          <button type="button" className="btn btn-outline-secondary btn-sm case-evidence-inventory-edit-button" onClick={startEditing}>
            <i className="fa-solid fa-pen me-1" aria-hidden="true" />
            {t('edit')}
          </button>
        )}
      </div>

      <p className="form-text">{t('case_evidence_inventory_description')}</p>

      <SaveAlert alert={alert} />

      {!editing && (
        <>
          {!reviewed && (
            <div className="alert alert-warning">
              <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
              {t('case_evidence_inventory_draft_message')}
            </div>
          )}
          <ReadInventory inventory={inventory} />
        </>
      )}

      {editing && (
        <form noValidate onSubmit={save}>
          {!editable && document && (
            <div className="alert alert-info" role="status">
              <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
              {t('case_evidence_inventory_generation_running')}
            </div>
          )}

          <fieldset>
            <legend className="h6">{t('case_evidence_inventory_facts')}</legend>
            {draft.facts.map((fact, index) => (
              <div className="card case-evidence-inventory-edit-item" key={fact.localKey}>
                <div className="card-body">
                  <EditItemHeader id={fact.id} badgeClass="text-bg-primary" onRemove={() => removeRow('facts', index)} />
                  <div className="row">
                    <div className="mb-3 col-sm-6">
                      <label className="form-label" htmlFor={fieldId(fact, 'group')}>{t('case_evidence_inventory_field_group')}</label>
                      <input
                        id={fieldId(fact, 'group')}
                        type="text"
                        className="form-control"
                        maxLength={80}
                        value={fact.group ?? ''}
                        onChange={(event) => updateRow('facts', index, 'group', event.target.value)}
                      />
                    </div>
                    <div className="mb-3 col-sm-6">
                      <label className="form-label" htmlFor={fieldId(fact, 'label')}>{t('case_evidence_inventory_field_label')}</label>
                      <input
                        id={fieldId(fact, 'label')}
                        type="text"
                        className="form-control"
                        maxLength={120}
                        value={fact.label ?? ''}
                        onChange={(event) => updateRow('facts', index, 'label', event.target.value)}
                      />
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(fact, 'statement')}>{t('case_evidence_inventory_field_statement')}</label>
                    <textarea
                      id={fieldId(fact, 'statement')}
                      className={`form-control${invalid(fact.statement) ? ' is-invalid' : ''}`}
                      rows={2}
                      maxLength={600}
                      required
                      aria-invalid={invalid(fact.statement) ? 'true' : undefined}
                      value={fact.statement ?? ''}
                      onChange={(event) => updateRow('facts', index, 'statement', event.target.value)}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(fact, 'quote')}>{t('case_evidence_inventory_field_source_quote')}</label>
                    <textarea
                      id={fieldId(fact, 'quote')}
                      className="form-control"
                      rows={2}
                      maxLength={600}
                      aria-describedby={fieldId(fact, 'quote-help')}
                      value={fact.sourceQuote ?? ''}
                      onChange={(event) => updateRow('facts', index, 'sourceQuote', event.target.value)}
                    />
                    <p className="form-text" id={fieldId(fact, 'quote-help')}>
                      {t('case_evidence_inventory_field_source_quote_help')}
                    </p>
                  </div>
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(fact, 'note')}>{t('case_evidence_inventory_field_counting_note')}</label>
                    <input
                      id={fieldId(fact, 'note')}
                      type="text"
                      className="form-control"
                      maxLength={400}
                      value={fact.countingNote ?? ''}
                      onChange={(event) => updateRow('facts', index, 'countingNote', event.target.value)}
                    />
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={addFact}>
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t('case_evidence_inventory_add_fact')}
            </button>
          </fieldset>

          <fieldset className="case-evidence-inventory-fieldset">
            <legend className="h6">{t('case_evidence_inventory_exclusions')}</legend>
            {draft.exclusions.map((exclusion, index) => (
              <div className="card case-evidence-inventory-edit-item" key={exclusion.localKey}>
                <div className="card-body">
                  <EditItemHeader id={exclusion.id} badgeClass="text-bg-secondary" onRemove={() => removeRow('exclusions', index)} />
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(exclusion, 'label')}>{t('case_evidence_inventory_field_label')}</label>
                    <input
                      id={fieldId(exclusion, 'label')}
                      type="text"
                      className="form-control"
                      maxLength={120}
                      value={exclusion.label ?? ''}
                      onChange={(event) => updateRow('exclusions', index, 'label', event.target.value)}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(exclusion, 'statement')}>
                      {t('case_evidence_inventory_field_exclusion_statement')}
                    </label>
                    <textarea
                      id={fieldId(exclusion, 'statement')}
                      className={`form-control${invalid(exclusion.statement) ? ' is-invalid' : ''}`}
                      rows={2}
                      maxLength={600}
                      required
                      aria-invalid={invalid(exclusion.statement) ? 'true' : undefined}
                      value={exclusion.statement ?? ''}
                      onChange={(event) => updateRow('exclusions', index, 'statement', event.target.value)}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label" htmlFor={fieldId(exclusion, 'reason')}>{t('case_evidence_inventory_field_reason')}</label>
                    <input
                      id={fieldId(exclusion, 'reason')}
                      type="text"
                      className="form-control"
                      maxLength={400}
                      value={exclusion.reason ?? ''}
                      onChange={(event) => updateRow('exclusions', index, 'reason', event.target.value)}
                    />
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={addExclusion}>
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t('case_evidence_inventory_add_exclusion')}
            </button>
          </fieldset>

          {submitted && missingStatements && (
            <p className="text-danger case-evidence-inventory-fieldset" role="alert">
              {t('case_evidence_inventory_required_statements')}
            </p>
          )}
          <div className="case-evidence-inventory-form-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!canSave}>
              <i className="fa-solid fa-circle-check me-1" aria-hidden="true" />
              {t('case_evidence_inventory_save_reviewed')}
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={cancelEditing} disabled={saving}>
              {t('cancel')}
            </button>
            {saving && (
              <span className="text-body-secondary">
                <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
                {t('case_evidence_inventory_saving')}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
