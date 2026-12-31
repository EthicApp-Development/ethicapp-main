import { useEffect, useId, useRef, useState } from 'react';
import { moveFocusDirection } from '@ethicapp/teacher-helpers/ordered-list.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useReorderDrag } from '../../../designs/editor/common/useReorderDrag.js';
import { MATERIAL_SUPPORT } from '../useCaseFormOptions.js';

/**
 * The list and the add field the videos and the documents sections share
 * (#1607; frames C, E and F), a port of the AngularJS form's videos and of
 * `case-attached-documents-editor`, without the "El caso incluye…" checkbox
 * (decision of 2026-12-31): the list in the case's order, empty or not, and
 * under it the URL field. "Agregar" (or Enter) checks the URL and asks for
 * its preview; "Agregar al caso" adds it, "Descartar" drops it. Items move
 * with ↑ ↓, which keep the keyboard on the moved item, or by dragging their
 * handle, and are removed one by one; each change is announced to screen
 * readers, as today. A case in use shows the list only.
 *
 * Props:
 * - `idPrefix`: the elements' ids (`${idPrefix}Url`, `${idPrefix}-<key>-up`);
 * - `keys`: the section's translation keys;
 * - `items`, `onChange(items, { removed })`;
 * - `itemKey(item)`, `controlKey(item)`, `itemName(item)`;
 * - `max`, `support` (MATERIAL_SUPPORT), `locked`, `placeholder`;
 * - `checkUrl(items, url)`, `checkItem(items, item)`: `{ ok, errorKey }`;
 * - `addItem(items, item)`, `moveItem(items, index, offset)`,
 *   `removeItem(items, index)`;
 * - `requestPreview(url)`: resolves the item to add; `previewErrorKey(error)`;
 * - `renderItem(item)`, `renderPreview(item, titleId)`: their details.
 */
export default function MaterialListEditor({
  idPrefix,
  keys,
  items,
  onChange,
  itemKey,
  controlKey,
  itemName,
  max,
  support,
  locked = false,
  placeholder,
  checkUrl,
  checkItem,
  addItem,
  moveItem,
  removeItem,
  requestPreview,
  previewErrorKey,
  renderItem,
  renderPreview
}) {
  const { t } = useTranslation();
  const previewTitleId = useId();
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState(null);
  const [errorKey, setErrorKey] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [focusTarget, setFocusTarget] = useState(null);
  // Answers to an earlier preview request are ignored once another starts.
  const requestRef = useRef(0);

  const urlId = `${idPrefix}Url`;
  const full = items.length >= max;
  const canAdd = !locked && support === MATERIAL_SUPPORT.ENABLED;
  const controlId = (item, control) => `${idPrefix}-${controlKey(item)}-${control}`;

  useEffect(() => {
    if (focusTarget) {
      document.getElementById(focusTarget.id)?.focus();
    }
  }, [focusTarget]);

  const focus = (id) => setFocusTarget({ id });
  const announce = (item, key, values) => setAnnouncement(`${t(key, values)} ${itemName(item)}`);
  const resetInput = () => {
    requestRef.current += 1;
    setUrl('');
    setPreview(null);
    setErrorKey('');
    setPreviewing(false);
  };

  const askPreview = async () => {
    if (!canAdd || full || previewing) {
      return;
    }
    setPreview(null);
    const check = checkUrl(items, url);
    if (!check.ok) {
      setErrorKey(check.errorKey);
      return;
    }
    setErrorKey('');
    setPreviewing(true);
    requestRef.current += 1;
    const requestId = requestRef.current;
    try {
      const item = await requestPreview(url.trim());
      if (requestId === requestRef.current) {
        setPreview(item);
        announce(item, keys.previewReady);
      }
    } catch (error) {
      if (requestId === requestRef.current) {
        setErrorKey(previewErrorKey(error));
      }
    } finally {
      if (requestId === requestRef.current) {
        setPreviewing(false);
      }
    }
  };

  const confirmPreview = () => {
    if (!preview || !canAdd) {
      return;
    }
    const check = checkItem(items, preview);
    if (!check.ok) {
      setErrorKey(check.errorKey);
      setPreview(null);
      return;
    }
    onChange(addItem(items, preview), { removed: null });
    announce(preview, keys.added);
    resetInput();
    focus(urlId);
  };

  const discardPreview = () => {
    resetInput();
    focus(urlId);
  };

  const move = (index, offset) => {
    const moved = moveItem(items, index, offset);
    if (moved === items) {
      return;
    }
    const item = items[index];
    const position = index + offset;
    onChange(moved, { removed: null });
    announce(item, keys.moved, { position: position + 1, count: moved.length });
    focus(controlId(item, moveFocusDirection(offset, position, moved.length)));
  };

  const remove = (index) => {
    const item = items[index];
    const next = removeItem(items, index);
    onChange(next, { removed: item });
    announce(item, keys.removed);
    const following = next[Math.min(index, next.length - 1)];
    if (following) {
      focus(controlId(following, 'remove'));
    } else {
      focus(canAdd ? urlId : `${idPrefix}List`);
    }
  };

  const drag = useReorderDrag({
    keys: items.map(itemKey),
    disabled: locked,
    onMove(key, toIndex) {
      const index = items.findIndex((item) => itemKey(item) === key);
      if (index >= 0) {
        move(index, toIndex - index);
      }
    }
  });

  let supportKey = '';
  if (!locked && support === MATERIAL_SUPPORT.DISABLED) {
    supportKey = keys.notConfigured;
  } else if (!locked && support === MATERIAL_SUPPORT.ERROR) {
    supportKey = keys.supportError;
  }

  return (
    <div className="case-editor-material">
      {items.length === 0 ? (
        <p id={`${idPrefix}List`} className="text-body-secondary small" tabIndex={-1}>
          {t(locked ? keys.none : keys.empty)}
        </p>
      ) : (
        <ol id={`${idPrefix}List`} className="case-editor-material-list list-unstyled" aria-label={t(keys.list)} tabIndex={-1}>
          {items.map((item, index) => {
            const name = itemName(item);
            return (
              <li key={itemKey(item)} className="case-editor-material-item" {...(locked ? {} : drag.rowProps(itemKey(item)))}>
                {!locked && (
                  <span className="case-editor-drag-handle" title={t('case_editor_drag_to_reorder')} {...drag.handleProps(itemKey(item))}>
                    <i className="fa-solid fa-grip-vertical" aria-hidden="true" />
                  </span>
                )}
                <span className="case-editor-material-position" aria-hidden="true">{`${index + 1}.`}</span>
                <div className="case-editor-material-body">{renderItem(item)}</div>
                {!locked && (
                  <div className="case-editor-material-actions">
                    <button
                      type="button"
                      id={controlId(item, 'up')}
                      className="btn btn-outline-secondary btn-sm"
                      disabled={index === 0}
                      title={t(keys.moveUp)}
                      aria-label={`${t(keys.moveUp)}: ${name}`}
                      onClick={() => move(index, -1)}
                    >
                      <i className="fa-solid fa-arrow-up" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      id={controlId(item, 'down')}
                      className="btn btn-outline-secondary btn-sm"
                      disabled={index === items.length - 1}
                      title={t(keys.moveDown)}
                      aria-label={`${t(keys.moveDown)}: ${name}`}
                      onClick={() => move(index, 1)}
                    >
                      <i className="fa-solid fa-arrow-down" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      id={controlId(item, 'remove')}
                      className="btn btn-outline-danger btn-sm"
                      title={t(keys.remove)}
                      aria-label={`${t(keys.remove)}: ${name}`}
                      onClick={() => remove(index)}
                    >
                      <i className="fa-solid fa-trash" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {supportKey && (
        <p className="form-text">
          <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
          {t(supportKey)}
        </p>
      )}

      {canAdd && (
        <div className="case-editor-field">
          <label className="form-label" htmlFor={urlId}>{t(keys.urlLabel)}</label>
          <div className="case-editor-material-add">
            <input
              id={urlId}
              type="text"
              inputMode="url"
              autoComplete="off"
              className={`form-control${errorKey ? ' is-invalid' : ''}`}
              placeholder={placeholder}
              value={url}
              readOnly={full}
              aria-describedby={`${urlId}Help`}
              onChange={(event) => {
                // Editing the URL drops its preview, and any on its way.
                requestRef.current += 1;
                setUrl(event.target.value);
                setPreview(null);
                setErrorKey('');
                setPreviewing(false);
              }}
              onKeyDown={(event) => {
                // Enter previews the item instead of saving the case.
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  askPreview();
                }
              }}
            />
            <button
              type="button"
              id={`${idPrefix}PreviewButton`}
              className="btn btn-outline-primary"
              disabled={!url || previewing || full}
              onClick={askPreview}
            >
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t(keys.add)}
            </button>
          </div>
          <p id={`${urlId}Help`} className="form-text">{t(keys.urlHelp)}</p>
          {previewing && (
            <p className="form-text">
              <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />
              {t(keys.previewing)}
            </p>
          )}
          {errorKey && <p className="invalid-feedback d-block" role="alert">{t(errorKey)}</p>}
          {full && <p className="form-text">{t(keys.limitReached, { max })}</p>}
          {preview && (
            <div className="case-editor-material-preview" role="group" aria-labelledby={previewTitleId}>
              <p className="case-editor-material-preview-heading">{t(keys.previewHeading)}</p>
              {renderPreview(preview, previewTitleId)}
              <div className="case-editor-material-preview-actions">
                <button type="button" id={`${idPrefix}PreviewConfirm`} className="btn btn-primary btn-sm" onClick={confirmPreview}>
                  <i className="fa-solid fa-plus me-1" aria-hidden="true" />
                  {t(keys.addToCase)}
                </button>
                <button type="button" id={`${idPrefix}PreviewDiscard`} className="btn btn-outline-secondary btn-sm" onClick={discardPreview}>
                  {t(keys.discard)}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <p className="visually-hidden" aria-live="polite">{announcement}</p>
    </div>
  );
}
