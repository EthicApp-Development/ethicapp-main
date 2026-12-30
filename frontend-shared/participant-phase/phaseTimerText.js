/**
 * What the phase timer shows (epic #1105, #1117), shared by the student app
 * and the design editor's participant preview (#1560): its states, the time
 * left as digits and in words, and the words its live region says. Moved
 * from the student app's utils/phaseClock.js, which keeps the clock itself
 * (reading the server's clock, counting, milestones) and re-exports these.
 * Every function here is pure; `t` reads the `phaseTimer` keys of
 * i18n/componentCatalogs.js.
 */

export const TIMER_STATES = Object.freeze({
  // No clock: mode "none", a phase without a duration, no phase started
  // yet, a finished activity, or no clock read yet.
  HIDDEN: 'hidden',
  RUNNING: 'running',
  // Less than a minute left (00:59 or less on screen).
  LAST_MINUTE: 'lastMinute',
  // Hard mode at 00:00, with a next phase: the server starts it.
  ADVANCING: 'advancing',
  // Soft mode at 00:00, or hard mode at 00:00 on the last phase: the
  // teacher decides what comes next.
  TIME_UP: 'timeUp'
});

function twoDigits(value) {
  return String(value).padStart(2, '0');
}

/**
 * mm:ss, or h:mm:ss from one hour on. Phases last up to 180 minutes.
 *
 * @param {number} seconds - remainingSeconds()
 */
export function formatRemaining(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;

  return hours > 0
    ? `${hours}:${twoDigits(minutes)}:${twoDigits(rest)}`
    : `${twoDigits(minutes)}:${twoDigits(rest)}`;
}

/**
 * The time left in whole hours, minutes and seconds, for the text a screen
 * reader reads in place of the digits.
 */
export function remainingParts(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60
  };
}

/**
 * The time left in words, for screen readers: "12 minutos y 34 segundos",
 * or hours and minutes from one hour on. `roundToMinutes` rounds a minute or
 * more to whole minutes, for announcements made a moment after a phase
 * started or time was added.
 *
 * @param {number} seconds
 * @param {(key: string) => string} t - Reads the `phaseTimer` unit keys.
 * @param {{ roundToMinutes?: boolean }} [options]
 */
export function spokenRemaining(seconds, t, { roundToMinutes = false } = {}) {
  let total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  if (roundToMinutes && total >= 60) {
    total = Math.round(total / 60) * 60;
  }

  const parts = remainingParts(total);
  const unit = (value, one, many) => `${value} ${t(value === 1 ? one : many)}`;
  const words = [];

  if (parts.hours > 0) {
    words.push(unit(parts.hours, 'phaseTimer.hour', 'phaseTimer.hours'));
    if (parts.minutes > 0) words.push(unit(parts.minutes, 'phaseTimer.minute', 'phaseTimer.minutes'));
  } else {
    if (parts.minutes > 0) words.push(unit(parts.minutes, 'phaseTimer.minute', 'phaseTimer.minutes'));
    if (parts.seconds > 0 || words.length === 0) {
      words.push(unit(parts.seconds, 'phaseTimer.second', 'phaseTimer.seconds'));
    }
  }

  return words.join(` ${t('phaseTimer.and')} `);
}

/**
 * The words the phase timer's polite live region says for a tracker
 * announcement (the student app's pages/session-detail/phaseClockTracker.js),
 * or '' for none: the region is then emptied. A restarted phase (epic
 * #1414) has its own words, never those of a new phase.
 *
 * @param {{ kind: string, remainingSeconds: number|null }|null} announcement
 * @param {(key: string, params?: object) => string} t
 * @returns {string}
 */
export function phaseTimerAnnouncement(announcement, t) {
  if (!announcement) return '';

  const time = () => spokenRemaining(announcement.remainingSeconds, t, { roundToMinutes: true });
  switch (announcement.kind) {
    case 'fiveMinutes':
      return t('phaseTimer.announceFiveMinutes');
    case 'oneMinute':
      return t('phaseTimer.lastMinute');
    case 'timeUp':
      return t('phaseTimer.timeUp');
    case 'advancing':
      return t('phaseTimer.advancing');
    case 'newPhase':
      return t('phaseTimer.announceNewPhase', { time: time() });
    case 'restarted':
      return t('phaseTimer.announceRestarted', { time: time() });
    case 'extended':
      return t('phaseTimer.announceExtended', { time: time() });
    default:
      return '';
  }
}
