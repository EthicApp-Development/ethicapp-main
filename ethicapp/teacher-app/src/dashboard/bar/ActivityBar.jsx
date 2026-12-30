import { useCallback, useEffect, useRef, useState } from 'react';
import { activityStatus, currentPhaseSummary } from '@ethicapp/teacher-helpers/activity-bar.js';
import { watchActivityBarLayout } from './activityBarLayout.js';
import { activityTitleParts, activityTitleText } from '@ethicapp/teacher-helpers/activity-title.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import PhaseRestartButton from '../corrections/PhaseRestartButton.jsx';
import { NEXT_PHASE_OUTCOMES } from '../state/activityStore.js';
import { useActivitySnapshot } from '../state/hooks.js';
import {
  selectDescriptor,
  selectDesign,
  selectIsFinished,
  selectLastPhaseReached,
  selectStudentCount
} from '../state/selectors.js';
import ActivityControls from './ActivityControls.jsx';
import CopyCodeButton from './CopyCodeButton.jsx';
import PhaseTimer from './PhaseTimer.jsx';
import { TOAST_TIMEOUTS_MS } from './useDashboardToasts.js';
import { useDismissibleTip } from './useDismissibleTip.js';

/**
 * Whether the activity is finished for the bar: the descriptor says so, or
 * the teacher ended it here and the finish has not failed.
 */
function useFinishState(store, descriptorFinished) {
  const [ended, setEnded] = useState(false);
  const [focusReports, setFocusReports] = useState(false);

  const endActivity = useCallback(async () => {
    setEnded(true);
    const result = await store.finishActivity();
    if (result.ok) {
      setFocusReports(true);
    } else {
      setEnded(false);
    }
  }, [store]);

  return { isFinished: descriptorFinished || ended, focusReports, endActivity };
}

/**
 * The activity bar (#1527, epic #1502), sticky at the top of the dashboard's
 * content: a port of the AngularJS `activity-bar` component with its
 * controls. It shows the activity's name and description as its heading,
 * the status, the current phase ("Phase 1 of 2 · Individual"), the phase
 * clock, the access code with a copy button, the connected participants and
 * the controls, all read from the activity store.
 *
 * A long title moves to a row of its own above the chips and the controls,
 * and its tooltip shows it whole (dashboard/bar/activityBarLayout.js, #951). The
 * bar publishes its height as `--activity-bar-height` on its parent, the
 * dashboard page, so what sticks under it can follow a taller bar.
 *
 * `onToast` shows a message in the dashboard's toasts (useDashboardToasts).
 * `openTarget`, when given, goes to the reports page's link target
 * (ActivityControls).
 */
export default function ActivityBar({ store, sessionId, onToast, openTarget, api, now }) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const descriptor = selectDescriptor(state);
  const totalPhases = selectDesign(state)?.phases?.length ?? 0;
  const { isFinished, focusReports, endActivity } = useFinishState(store, selectIsFinished(state));
  const statusName = activityStatus(descriptor?.status, isFinished);
  const phaseSummary = currentPhaseSummary(descriptor, totalPhases);
  const waitingForFirstPhase = Boolean(descriptor) && !phaseSummary && statusName !== 'finished' && totalPhases > 0;
  const connectedCount = selectStudentCount(state);
  const title = activityTitleParts(descriptor);
  const titleText = activityTitleText(descriptor);
  const titleTip = useDismissibleTip();

  const hostRef = useRef(null);
  const layoutRef = useRef(null);

  useEffect(() => {
    const layout = watchActivityBarLayout(hostRef.current, window);
    layoutRef.current = layout;
    return () => {
      layout.stop();
      layoutRef.current = null;
    };
  }, []);

  // The title usually arrives after the bar; lay the bar out for it.
  useEffect(() => {
    layoutRef.current?.refresh();
  }, [titleText]);

  const startNextPhase = useCallback(async () => {
    const result = await store.startNextPhase();
    if (result.outcome === NEXT_PHASE_OUTCOMES.MISSING_CASE_INPUTS) {
      onToast?.({
        type: 'danger',
        messageKey: 'dashboard_phase_missing_case_inputs_toast',
        params: { number: result.refusal?.phaseNumber ?? '' },
        timeout: TOAST_TIMEOUTS_MS.MISSING_CASE_INPUTS
      });
    }
  }, [store, onToast]);

  return (
    <div className="activity-bar-host" ref={hostRef}>
      <section className="activity-bar" aria-label={t('activity_bar_region_label')}>
        {/* The title is the name followed by the description, which is cut
            first (#973). A cut title takes a tab stop (set by the layout),
            and its tooltip shows it whole on hover and keyboard focus;
            Escape hides it. Screen readers read the heading, which holds
            the whole title, so the tooltip is hidden from them. */}
        <div
          className={`activity-bar-title${titleTip.dismissed ? ' activity-bar-title-tip-dismissed' : ''}`}
          {...titleTip.ownerProps}
        >
          <h2 className="activity-bar-name">
            <span className="activity-bar-name-line">
              <span className="activity-bar-name-text">{title.name}</span>
              {title.description && (
                <span className="activity-bar-description">
                  <span className="activity-bar-separator">·</span>
                  {title.description}
                </span>
              )}
            </span>
          </h2>
          <span className="activity-bar-name-tip" aria-hidden="true">
            <span className="activity-bar-name-tip-body">{titleText}</span>
          </span>
        </div>

        {statusName && (
          <span className={`activity-bar-chip activity-bar-status activity-bar-status-${statusName}`}>
            <i className="fa-solid fa-circle activity-bar-status-dot me-1" aria-hidden="true" />
            {t(statusName)}
          </span>
        )}

        {phaseSummary && (
          <span className="activity-bar-chip activity-bar-phase">
            {t('activity_bar_phase_label', {
              number: phaseSummary.number,
              total: phaseSummary.total,
              mode: t(phaseSummary.modeKey)
            })}
          </span>
        )}
        {waitingForFirstPhase && (
          <span className="activity-bar-chip activity-bar-phase">{t('activity_bar_no_phase')}</span>
        )}

        <PhaseTimer
          store={store}
          sessionId={sessionId}
          isFinished={statusName === 'finished'}
          onToast={onToast}
          {...(api ? { api } : {})}
          {...(now ? { now } : {})}
        />

        {descriptor?.code && (
          <span className="activity-bar-chip activity-bar-code">
            {/* A real space after the label, so the text reads "Code k00108" to
                screen readers, copy and paste and the characterization tests; the
                chip's flex gap draws it, and the space adds no width at the end of
                the label's flex item. */}
            {t('activity_bar_access_code')}{' '}
            <span className="activity-bar-code-value">{descriptor.code}</span>
            <CopyCodeButton code={descriptor.code} />
          </span>
        )}

        {descriptor && (
          <span className="activity-bar-chip activity-bar-connected">
            <span aria-hidden="true">
              <i className="fa-solid fa-users me-1" />
              {connectedCount}
              <span className="activity-bar-connected-label"> {t('activity_bar_connected_label')}</span>
            </span>
            <span className="visually-hidden">{t('activity_bar_connected_description', { count: connectedCount })}</span>
          </span>
        )}

        <div className="activity-bar-controls">
          {descriptor && (
            <ActivityControls
              sessionId={sessionId}
              isFinished={statusName === 'finished'}
              isLastPhase={selectLastPhaseReached(state)}
              pending={state.pending}
              focusReports={focusReports}
              openTarget={openTarget}
              onStartNextPhase={startNextPhase}
              onEndActivity={endActivity}
              restartControl={(
                <PhaseRestartButton
                  store={store}
                  onToast={onToast}
                  disabled={Boolean(state.pending.nextPhase || state.pending.finish)}
                />
              )}
            />
          )}
        </div>
      </section>
    </div>
  );
}
