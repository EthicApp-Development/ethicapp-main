import { useCallback, useEffect, useRef, useState } from 'react';
import {
  crossedThreshold,
  extendRefusalMessageKey,
  formatClock,
  nextTickDelayMs,
  timerView,
  WARNING_MS
} from '@ethicapp/teacher-helpers/phase-timer.js';
import { teacherApi } from '../../api/teacherApi.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectPhaseClock } from '../state/selectors.js';
import { extendPhaseClock } from './phaseClockApi.js';
import { TOAST_TIMEOUTS_MS } from './useDashboardToasts.js';
import { useLatest } from './useLatest.js';

const ANNOUNCEMENT_DELAY_MS = 100;

const ANNOUNCEMENT_KEYS = Object.freeze({
  [WARNING_MS]: 'phase_timer_announce_one_minute',
  0: 'phase_timer_announce_time_up'
});

const STATE_ICONS = Object.freeze({
  advancing: 'fa-hourglass-half'
});

/**
 * The phase clock and "+1 min" in the activity bar (#1527), a port of the
 * AngularJS `phase-timer` component (#1115) on the store's clock.
 *
 * The time left is always worked out from the deadline and the server's
 * offset (helpers/phase-timer.js); a tick lands just after each shown second
 * changes, and again when the clock changes or the tab becomes visible.
 * The digits are hidden from screen readers, which read the time left in
 * whole minutes; a polite live region announces only the last minute, the
 * end of the time and a minute added here.
 *
 * "+1 min" is aria-disabled while its request runs, so it keeps the focus;
 * a refusal is told in the dashboard's toast (`onToast`).
 */
export default function PhaseTimer({
  store,
  sessionId,
  isFinished = false,
  onToast,
  api = teacherApi,
  now = Date.now
}) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const clock = selectPhaseClock(state);
  const [nowMs, setNowMs] = useState(() => now());
  const [extending, setExtending] = useState(false);
  const [announcementKey, setAnnouncementKey] = useState('');

  const clockRef = useLatest(clock);
  const finishedRef = useLatest(isFinished);
  const nowRef = useLatest(now);
  // The previous reading of the current deadline, for the announcements.
  const lastReadingRef = useRef(null);
  const announcementTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const view = timerView(clock, { localNowMs: nowMs, isFinished });

  // The live region is emptied first and filled a moment later, so the same
  // words are announced again.
  const announce = useCallback((key) => {
    clearTimeout(announcementTimerRef.current);
    setAnnouncementKey('');
    announcementTimerRef.current = setTimeout(() => {
      announcementTimerRef.current = null;
      setAnnouncementKey(key);
    }, ANNOUNCEMENT_DELAY_MS);
  }, []);

  const tick = useCallback(() => {
    const localNowMs = nowRef.current();
    const reading = timerView(clockRef.current, { localNowMs, isFinished: finishedRef.current });
    const last = lastReadingRef.current;
    const crossed = last && last.deadline === reading.deadline
      ? crossedThreshold(last.remainingMs, reading.remainingMs)
      : null;

    lastReadingRef.current = { deadline: reading.deadline, remainingMs: reading.remainingMs };
    setNowMs(localNowMs);
    if (crossed !== null) {
      announce(ANNOUNCEMENT_KEYS[crossed]);
    }
  }, [announce, clockRef, finishedRef, nowRef]);

  // A new clock, or the activity finished: read the time now.
  useEffect(() => {
    const timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [clock, isFinished, tick]);

  // The next tick, just after the shown second changes.
  useEffect(() => {
    if (view.state === 'none') {
      return undefined;
    }
    const timer = setTimeout(tick, nextTickDelayMs(view.remainingMs));
    return () => clearTimeout(timer);
  }, [nowMs, view.state, view.remainingMs, tick]);

  // Background tabs may hold timers back.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [tick]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(announcementTimerRef.current);
    };
  }, []);

  const extendDisabled = extending || !view.canExtend;

  const extend = async () => {
    const kept = clockRef.current;
    if (extendDisabled || !kept?.phaseId || !kept.endsAt) {
      return;
    }

    setExtending(true);
    const outcome = await extendPhaseClock({
      api,
      store,
      sessionId,
      phaseId: kept.phaseId,
      expectedEndsAt: kept.endsAt
    });
    if (!mountedRef.current) {
      return;
    }
    setExtending(false);
    tick();

    if (outcome.ok) {
      announce('phase_timer_announce_extended');
      return;
    }
    onToast?.({
      type: outcome.code ? 'warning' : 'danger',
      messageKey: extendRefusalMessageKey(outcome.code, { isLastPhase: kept.isLastPhase === true }),
      timeout: TOAST_TIMEOUTS_MS.PHASE_CLOCK
    });
  };

  const shown = view.state !== 'none';
  const automaticLabel = t('phase_timer_sr_automatic', { number: view.nextPhaseNumber });

  return (
    <>
      {shown && (
        <span className={`activity-bar-chip phase-timer-chip phase-timer-${view.state}`} data-testid="phase-timer">
          <i className={`fa-solid phase-timer-icon ${STATE_ICONS[view.state] ?? 'fa-stopwatch'}`} aria-hidden="true" />
          <span className="phase-timer-text" aria-hidden="true">
            {view.state === 'warning' && view.automatic && (
              <>
                <span className="phase-timer-wide">{t('phase_timer_next_phase_in', { number: view.nextPhaseNumber })}</span>
                <span className="phase-timer-medium">{t('phase_timer_next_phase_in_short', { number: view.nextPhaseNumber })}</span>
              </>
            )}
            {view.state === 'advancing' && (
              <>
                <span className="phase-timer-from-1200">{t('phase_timer_advancing')}</span>
                <span className="phase-timer-narrow">{t('phase_timer_advancing_short')}</span>
              </>
            )}
            {view.state === 'time-up' && <span>{t('phase_timer_time_up')}</span>}
            {view.showDigits && <span className="phase-timer-digits">{formatClock(view.remainingMs)}</span>}
            {view.state === 'running' && view.automatic && (
              <span className="phase-timer-marker" title={automaticLabel}>
                <i className="fa-solid fa-forward" />
                <span className="phase-timer-wide">{t('phase_timer_automatic')}</span>
              </span>
            )}
          </span>
          {view.spoken && <span className="visually-hidden">{t(view.spoken.key, view.spoken.params)}</span>}
          {view.automatic && view.state !== 'advancing' && <span className="visually-hidden">{automaticLabel}</span>}
        </span>
      )}
      {shown && (
        <button
          type="button"
          className={`btn btn-outline-secondary btn-sm phase-timer-extend${extendDisabled ? ' disabled' : ''}`}
          aria-disabled={extendDisabled ? 'true' : 'false'}
          aria-label={t('phase_timer_extend_label')}
          title={t('phase_timer_extend_label')}
          onClick={extend}
        >
          {t('phase_timer_extend_button')}
        </button>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">
        {announcementKey ? t(announcementKey) : ''}
      </span>
    </>
  );
}
