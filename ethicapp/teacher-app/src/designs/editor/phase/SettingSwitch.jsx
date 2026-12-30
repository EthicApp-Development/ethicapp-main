/**
 * A setting's on/off switch in the "Fase" tab (#1557): Bootstrap's
 * `form-switch`, with `role="switch"`.
 *
 * Props: `id`, `label` (text or elements), `checked`, `disabled`,
 * `onChange(checked)`, `describedBy`, `className`.
 */
export default function SettingSwitch({ id, label, checked, disabled = false, onChange, describedBy, className = 'mb-2' }) {
  return (
    <div className={`form-check form-switch ${className}`.trim()}>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="form-check-input"
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label className="form-check-label" htmlFor={id}>{label}</label>
    </div>
  );
}
