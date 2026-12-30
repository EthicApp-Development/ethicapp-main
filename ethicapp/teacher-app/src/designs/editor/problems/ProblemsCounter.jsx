import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { hasUnsavedChanges } from '../../model/index.js';
import { useDesignProblems, useGoToProblem } from './problemsContext.js';
import { problemCountText } from './problemText.js';
import './problems.scss';

function ProblemEntry({ problem, onGo }) {
  const { t } = useTranslation();
  const messageId = useId();
  return (
    <li className="design-editor-problems-entry">
      <span id={messageId}>
        {problem.itemNumber && (
          <>
            <span className="design-editor-code">{`${t('design_editor_item_code', { number: problem.itemNumber })}:`}</span>
            {' '}
          </>
        )}
        {t(problem.messageKey, problem.params)}
      </span>
      {problem.targetId && (
        <button
          type="button"
          className="btn btn-link btn-sm design-editor-problems-go"
          aria-describedby={messageId}
          onClick={() => onGo(problem)}
        >
          {t('design_editor_problems_go')}
          <i className="fa-solid fa-arrow-right ms-1" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/**
 * The editor bar's problems counter (slot `ProblemsCounter`, #1559, frame F
 * of docs/design/design-editor/): how many problems the design has
 * (designProblems.js: the server's completeness errors of the last save and
 * the editor's own checks), in a live region. With problems it is a button
 * that opens the list, grouped by phase, with "Ir" on each entry
 * (ProblemsProvider's goTo). Escape or "Cerrar" closes the list and goes
 * back to the button; "Ir" closes it and focuses the field. While changes
 * wait to be saved, the list says it follows the saves.
 *
 * Props: `{ store, state }`.
 */
export default function ProblemsCounter({ state }) {
  const { t } = useTranslation();
  const baseId = useId();
  const problems = useDesignProblems(state);
  const goTo = useGoToProblem();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const { count } = problems;
  const label = problemCountText(t, count);
  const isOpen = open && count > 0;

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    panelRef.current?.focus();
    const closeOutside = (event) => {
      if (!containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [isOpen]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };
  const go = (problem) => {
    setOpen(false);
    goTo(problem);
  };
  const groupId = (group) => `${baseId}-${group.phaseKey ?? 'design'}`;

  return (
    <div className="design-editor-problems" ref={containerRef}>
      <span role="status" className="design-editor-problems-status">
        {count === 0 ? (
          <span className="design-editor-problems-none">
            <i className="fa-solid fa-check me-1" aria-hidden="true" />
            {label}
          </span>
        ) : (
          <button
            ref={buttonRef}
            type="button"
            className="btn btn-sm btn-outline-warning design-editor-problems-button"
            aria-expanded={isOpen ? 'true' : 'false'}
            aria-controls={isOpen ? `${baseId}-list` : undefined}
            onClick={() => setOpen((value) => !value)}
          >
            <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
            {label}
          </button>
        )}
      </span>
      {isOpen && (
        <section
          ref={panelRef}
          className="card design-editor-problems-list"
          id={`${baseId}-list`}
          aria-labelledby={`${baseId}-title`}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="card-header design-editor-problems-head">
            <h2 className="h6 mb-0" id={`${baseId}-title`}>{label}</h2>
            <button type="button" className="btn-close" aria-label={t('design_editor_close')} onClick={close} />
          </div>
          <div className="design-editor-problems-body">
            {problems.groups.map((group) => (
              <section key={groupId(group)} aria-labelledby={groupId(group)}>
                <h3 className="design-editor-problems-group" id={groupId(group)}>
                  {group.phaseKey
                    ? t('design_editor_phase_name', { number: group.phaseNumber })
                    : t('design_editor_design_data')}
                </h3>
                <ul className="list-unstyled mb-0">
                  {group.entries.map((problem) => <ProblemEntry key={problem.id} problem={problem} onGo={go} />)}
                </ul>
              </section>
            ))}
          </div>
          {state.history && hasUnsavedChanges(state.history) && (
            <p className="design-editor-problems-note form-text mb-0">{t('design_editor_problems_after_save')}</p>
          )}
        </section>
      )}
    </div>
  );
}
