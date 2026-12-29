import { useId } from 'react';

// A card of the rail (#1528, epic #1502). With `collapsible` its title is a
// disclosure button that opens and closes its body, with `summary` beside it
// while closed: the "Activity" card in the rail, and every card as a
// collapsed section below 1200 px. Otherwise the title is a heading and the
// body always shows, with `action` beside the title. `lead` shows between
// the title and the body whether the card is open or not, as the "will not
// run" notice of the AI services card does.
export default function RailCard({
  className = '',
  title,
  collapsible = false,
  open = true,
  onToggle,
  summary = null,
  action = null,
  lead = null,
  children
}) {
  const titleId = useId();
  const bodyId = useId();
  const showBody = !collapsible || open;

  return (
    <section className={`dashboard-card ${className}`.trim()} aria-labelledby={titleId}>
      {collapsible ? (
        <h3 className="dashboard-card-title" id={titleId}>
          <button
            type="button"
            className="dashboard-card-disclosure"
            aria-expanded={open ? 'true' : 'false'}
            aria-controls={bodyId}
            onClick={onToggle}
          >
            <span>{title}</span>
            <span className="dashboard-card-summary">{!open && summary}</span>
            <i className={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'}`} aria-hidden="true" />
          </button>
        </h3>
      ) : (
        <div className="dashboard-card-header">
          <h3 className="dashboard-card-title" id={titleId}>{title}</h3>
          {action}
        </div>
      )}
      {lead}
      {showBody && (
        <div className="dashboard-card-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}
