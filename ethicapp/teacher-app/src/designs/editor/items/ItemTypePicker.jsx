import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { describedByOf } from '../problems/describedBy.js';
import FieldProblems from '../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../problems/problemsContext.js';
import { phaseTarget } from '../problems/problemTargets.js';
import { pickerOptions } from './pickerOptions.js';
import './design-editor-items.scss';

function TypeOption({ option, baseId, onChoose, buttonRef }) {
  const { t } = useTranslation();
  const { itemType, status, note } = option;
  const unavailable = status !== 'ready';
  const nameId = `${baseId}-${itemType.type}-name`;
  const detailId = `${baseId}-${itemType.type}-detail`;

  return (
    <li>
      <button
        ref={buttonRef}
        type="button"
        className={`design-editor-type-option${unavailable ? ' is-unavailable' : ''}${status === 'soon' ? ' is-soon' : ''}`}
        aria-labelledby={nameId}
        aria-describedby={detailId}
        aria-disabled={unavailable ? 'true' : undefined}
        onClick={() => {
          if (!unavailable) {
            onChoose(itemType.type);
          }
        }}
      >
        <span className="design-editor-type-option-name" id={nameId}>
          <i className={`${itemType.icon} me-2`} aria-hidden="true" />
          {t(itemType.labelKey)}
          {status === 'soon' && (
            <span className="badge rounded-pill design-editor-soon-badge ms-2">{t('design_editor_item_soon')}</span>
          )}
        </span>
        <span className="design-editor-type-option-detail" id={detailId}>
          <span className="d-block">{t(itemType.descriptionKey)}</span>
          {note && <span className="d-block text-warning-emphasis mt-1">{t(note.key, note.params)}</span>}
        </span>
      </button>
    </li>
  );
}

/**
 * "Agregar pregunta" at the end of the phase (slot `ItemTypePicker`, #1558,
 * frame C of docs/design/design-editor/): it opens the picker of item types,
 * one option per type of the registry with a line on what the participant
 * does. A type not available yet says "Próximamente", and a type the phase
 * is full of says why with the AngularJS editor's limit note, which also
 * shows under the button; neither can be chosen. Choosing a type adds a
 * question of it at the end of the phase, selected, and its card focuses
 * its text. Escape closes the picker and goes back to the button.
 *
 * The phase's errors about its questions as a whole (none, or more of a type
 * than a phase holds) show under the button, which is where "Ir" goes for
 * them (problems/, #1559).
 *
 * Props: `{ store, state, phase }`.
 */
export default function ItemTypePicker({ store, state, phase }) {
  const { t } = useTranslation();
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const toggleRef = useRef(null);
  const firstReadyRef = useRef(null);
  const options = pickerOptions(state.document, phase.key);
  const firstReady = options.find((option) => option.status === 'ready');
  const notes = options.filter((option) => option.status === 'full' && option.note);
  const isOpen = open && !state.readOnly;
  const itemsTarget = phaseTarget(phase.key, 'items');
  useProblemTarget(itemsTarget, toggleRef);
  const noteKeys = new Set(notes.map(({ note }) => note.key));
  const problems = useFieldProblems(state, itemsTarget).filter((problem) => !noteKeys.has(problem.messageKey));
  const problemsId = `${baseId}-problems`;

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    (firstReadyRef.current ?? containerRef.current?.querySelector('.design-editor-type-option'))?.focus();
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
    toggleRef.current?.focus();
  };
  const choose = (type) => {
    setOpen(false);
    store.addItem(phase.key, type);
  };

  return (
    <div className="design-editor-add-item" ref={containerRef}>
      <button
        ref={toggleRef}
        type="button"
        className="btn design-editor-add-button w-100"
        disabled={state.readOnly}
        aria-expanded={isOpen ? 'true' : 'false'}
        aria-controls={isOpen ? `${baseId}-picker` : undefined}
        aria-describedby={describedByOf(problems.length > 0 && problemsId)}
        onClick={() => setOpen((value) => !value)}
      >
        <i className="fa-solid fa-plus me-1" aria-hidden="true" />
        {t('add_question_button_text')}
      </button>
      {notes.map(({ itemType, note }) => (
        <p key={itemType.type} className="form-text">{t(note.key, note.params)}</p>
      ))}
      <FieldProblems id={problemsId} problems={problems} />
      {isOpen && (
        <div
          className="card design-editor-type-picker"
          id={`${baseId}-picker`}
          role="group"
          aria-labelledby={`${baseId}-title`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="card-header design-editor-type-picker-head">
            <span className="fw-semibold" id={`${baseId}-title`}>{t('design_editor_item_picker_title')}</span>
            <span className="small text-body-secondary">{t('design_editor_item_picker_escape')}</span>
          </div>
          <ul className="design-editor-type-options list-unstyled mb-0">
            {options.map((option) => (
              <TypeOption
                key={option.itemType.type}
                option={option}
                baseId={baseId}
                onChoose={choose}
                buttonRef={option === firstReady ? firstReadyRef : undefined}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
