import { useId, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { TAG_SEARCH_MIN_LENGTH } from '../api/tagsApi.js';
import { MAX_DESIGN_TAGS } from './newDesignForm.js';
import { useSearchResults } from './useSearchResults.js';

/**
 * A design's tags (#1553, epic #1505): the tags chosen,
 * each with its remove button, and a search (GET /tags/search, from two
 * characters) whose suggestions add a tag, up to MAX_DESIGN_TAGS.
 *
 * - `tags`, `onChange(tags)`;
 * - `search(query)`: tagsApi.search for the design scope;
 * - `disabled`: shows the tags without changing them (the design editor
 *   while it is read-only, #1555);
 * - `hintKey`: the help text under the field while more tags fit, with
 *   `max`; the create page (#1644) says what tags are for.
 */
export default function TagSelector({ tags, onChange, search, disabled = false, hintKey = 'tag_selector_limit_hint' }) {
  const { t } = useTranslation();
  const inputId = useId();
  const [text, setText] = useState('');
  const canAddMore = tags.length < MAX_DESIGN_TAGS;
  const { results } = useSearchResults(canAddMore ? text : '', search, { minLength: TAG_SEARCH_MIN_LENGTH });
  const isChosen = (tag) => tags.some((chosen) => Number(chosen.id) === Number(tag.id));
  const suggestions = results.filter((tag) => !isChosen(tag));

  const add = (tag) => {
    if (!canAddMore || isChosen(tag)) {
      return;
    }
    onChange([...tags, tag]);
    setText('');
  };

  const remove = (tag) => onChange(tags.filter((chosen) => Number(chosen.id) !== Number(tag.id)));

  return (
    <div className="design-tag-selector">
      <label className="form-label" htmlFor={inputId}>{t('semantic_tags')}</label>
      {tags.length > 0 && (
        <ul className="list-unstyled d-flex flex-wrap gap-2 mb-2">
          {tags.map((tag) => (
            <li key={tag.id} className="badge rounded-pill text-bg-light border design-tag-chip">
              {tag.label}
              <button
                type="button"
                className="btn-close btn-close-sm ms-1 design-tag-chip-remove"
                aria-label={`${t('remove_tag')}: ${tag.label}`}
                disabled={disabled}
                onClick={() => remove(tag)}
              />
            </li>
          ))}
        </ul>
      )}
      <input
        id={inputId}
        type="text"
        className="form-control"
        autoComplete="off"
        placeholder={t('tag_search_placeholder')}
        value={text}
        disabled={disabled || !canAddMore}
        onChange={(event) => setText(event.target.value)}
      />
      <p className={`form-text${canAddMore ? '' : ' text-body-secondary'}`}>
        {canAddMore
          ? t(hintKey, { max: MAX_DESIGN_TAGS })
          : t('tag_selector_limit_reached', { max: MAX_DESIGN_TAGS })}
      </p>
      {suggestions.length > 0 && (
        <div className="list-group design-tag-suggestions">
          {suggestions.map((tag) => (
            <button key={tag.id} type="button" className="list-group-item list-group-item-action" onClick={() => add(tag)}>
              <strong>{tag.label}</strong>
              <span className="text-body-secondary"> - {tag.categoryLabel}</span>
              {tag.description && <span className="d-block small text-body-secondary">{tag.description}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
