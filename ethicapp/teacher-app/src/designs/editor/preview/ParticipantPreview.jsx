import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { findPhase } from '../../model/index.js';
import { createInstanceIds, participantPhases } from './participantPhases.js';
import { participantLine, previewTitle } from './previewLabels.js';
import PreviewPhasePage from './PreviewPhasePage.jsx';
import { PREVIEW_DEVICES, usePreview } from './previewState.js';
import './design-preview.scss';

/**
 * The participant preview (#1560, decision 4 and frames J and K of
 * docs/design/design-editor/): the selected phase as participants see it in
 * the student app, drawn with the student app's own components from
 * frontend-shared/, over the inspector. It follows the editor: it is built
 * again from the draft on every change, shows the selected phase, and marks
 * the selected question.
 *
 * Nothing is sent. The fields can be filled to try the rules, "Enviar
 * respuesta" is off, and the previous responses and the chat are samples.
 * The only request is the case, when its tab is opened.
 *
 * `inDrawer`: below 1200 px the editor's drawer gives the title and ✕, so
 * the panel leaves them out. `caseApi` is for tests (the dashboard's
 * tabsApi otherwise).
 */
export default function ParticipantPreview({ state, inDrawer = false, caseApi }) {
  const { t } = useTranslation();
  const { device, setDevice, close } = usePreview();
  const titleId = useId();
  // One per panel: an item keeps its instance id, and its draft, while it moves.
  const [instanceIdOf] = useState(createInstanceIds);
  const [drafts, setDrafts] = useState({});
  const { document, selection, columns } = state;
  const phases = useMemo(() => participantPhases(document, { instanceIdOf }), [document, instanceIdOf]);
  const found = selection.phaseKey ? findPhase(document, selection.phaseKey) : null;
  const designPhase = found?.phase ?? null;
  const onDraftChange = useCallback((itemInstanceId, change) => {
    setDrafts((current) => ({ ...current, [itemInstanceId]: { ...(current[itemInstanceId] ?? {}), ...change } }));
  }, []);
  const panelRef = useRef(null);

  // Over the inspector the focus moves into the panel when it opens, and
  // back to where it was (the bar's button) when it closes; the drawer does
  // the same below 1200 px.
  useEffect(() => {
    if (inDrawer) {
      return undefined;
    }
    const opener = window.document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (opener && typeof opener.focus === 'function' && opener.isConnected) {
        opener.focus();
      }
    };
  }, [inDrawer]);

  return (
    <section
      ref={panelRef}
      className={`design-preview design-preview-${device}`}
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <div className={`design-preview-head${inDrawer ? ' visually-hidden' : ''}`}>
        <h2 className="h6 mb-0" id={titleId}>
          <i className="fa-solid fa-eye me-2" aria-hidden="true" />
          {previewTitle(found, t)}
        </h2>
        {!inDrawer ? (
          <button type="button" className="btn-close" aria-label={t('design_editor_close')} onClick={close} />
        ) : null}
      </div>
      <div className="design-preview-tools">
        <div className="btn-group btn-group-sm" role="group" aria-label={t('design_editor_preview_device_label')}>
          {[
            { id: PREVIEW_DEVICES.PHONE, icon: 'fa-mobile-screen', label: 'design_editor_preview_device_phone' },
            { id: PREVIEW_DEVICES.DESKTOP, icon: 'fa-desktop', label: 'design_editor_preview_device_desktop' }
          ].map((option) => (
            <button
              key={option.id}
              type="button"
              className={`btn ${device === option.id ? 'btn-primary' : 'btn-outline-primary'}`}
              aria-pressed={device === option.id ? 'true' : 'false'}
              onClick={() => setDevice(option.id)}
            >
              <i className={`fa-solid ${option.icon} me-1`} aria-hidden="true" />
              {t(option.label)}
            </button>
          ))}
        </div>
        {designPhase ? <span className="small text-body-secondary">{participantLine(designPhase, t)}</span> : null}
      </div>
      <p className="design-preview-notice small mb-0" role="note">{t('design_editor_preview_notice')}</p>
      <div className="design-preview-stage">
        {found ? (
          <div className="design-preview-screen" aria-label={t('design_editor_preview_screen_label')} role="region">
            <PreviewPhasePage
              document={document}
              phases={phases}
              phaseIndex={found.phaseIndex}
              caseId={columns.caseId ?? null}
              drafts={drafts}
              onDraftChange={onDraftChange}
              selectedItemKey={selection.itemKey}
              caseApi={caseApi}
            />
          </div>
        ) : (
          <p className="text-body-secondary small m-3">{t('design_editor_preview_choose_phase')}</p>
        )}
      </div>
    </section>
  );
}

