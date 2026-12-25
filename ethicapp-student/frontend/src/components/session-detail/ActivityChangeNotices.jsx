import { activityNoticesView } from '../../pages/session-detail/activityChanges.js';

/**
 * The notices that the teacher corrected a question or the instructions of
 * the current phase, or restarted it (epic #1414, #1422). Shown above the
 * tabs, next to the deadline notice, each until the participant dismisses it
 * or the activity moves to another phase.
 *
 * The status region stays mounted, so a screen reader says each notice when
 * it appears.
 *
 * @param {object} props
 * @param {Array<object>} props.notices - useActivityChangeNotices()'s notices.
 * @param {(id: number) => void} props.onDismiss
 * @param {(key: string, params?: object) => string} props.t
 */
export default function ActivityChangeNotices({ notices, onDismiss, t }) {
  const view = activityNoticesView(notices, t);

  return (
    <div role={view.role} aria-live="polite">
      {view.notices.map((notice) => (
        <div
          key={notice.id}
          className={`alert alert-${notice.tone} d-flex align-items-start gap-2 py-2 mt-3 mb-0`}
        >
          <i className={`${notice.iconClass} mt-1`} aria-hidden="true" />
          <p className="flex-grow-1 mb-0">{notice.text}</p>
          <button
            type="button"
            className="btn-close"
            aria-label={notice.dismissLabel}
            onClick={() => onDismiss(notice.id)}
          />
        </div>
      ))}
    </div>
  );
}
