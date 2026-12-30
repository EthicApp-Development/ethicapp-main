import { useTranslation } from '../../i18n/useTranslation.js';

/** A search box with a visually hidden label and the magnifying glass. */
export default function SearchField({ id, labelKey, placeholderKey, value, onChange, className = '' }) {
  const { t } = useTranslation();

  return (
    <div className={`designs-search-field ${className}`.trim()}>
      <label htmlFor={id} className="visually-hidden">{t(labelKey)}</label>
      <input
        id={id}
        className="form-control"
        type="search"
        autoComplete="off"
        placeholder={t(placeholderKey)}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <i className="fa-solid fa-magnifying-glass designs-search-icon" aria-hidden="true" />
    </div>
  );
}
