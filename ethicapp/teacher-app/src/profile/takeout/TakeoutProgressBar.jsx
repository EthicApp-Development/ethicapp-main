/**
 * The import's progress bar: `percent` from 0 to 100, or null while it is
 * not known, which draws a full striped, moving bar. `striped` draws one
 * also with a percent (an upload sent, the server still storing it).
 */
export default function TakeoutProgressBar({ percent, label, striped = false }) {
  const known = typeof percent === 'number';
  const moving = !known || striped;
  return (
    <div
      className="progress mb-2"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? percent : undefined}
    >
      <div
        className={`progress-bar${moving ? ' progress-bar-striped progress-bar-animated' : ''}`}
        style={{ width: `${known ? percent : 100}%` }}
      />
    </div>
  );
}
