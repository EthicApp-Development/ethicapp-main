import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  canAddTopic,
  canEditTopicListing,
  canRemoveTopic,
  createEmptyTopic,
  createTopicKeys,
  createTopicListingDraft,
  isTopicListingReviewed,
  moveDraftTopic,
  removeDraftTopic,
  TOPIC_LISTING_LIMITS,
  topicCountKey,
  topicListingDraftDocument,
  topicListingSaveError,
  topicListingTopics
} from '@ethicapp/teacher-helpers/topic-listing.js';
import { moveFocusDirection } from '@ethicapp/teacher-helpers/ordered-list.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { httpRejectionOf } from '../caseAnalysisRefusals.js';
import { useMountedRef } from '../useMountedRef.js';
import { isBlankText, topicListingDraftMissesTexts, trimmedTopicListingDraft } from './analysisDrafts.js';

/**
 * The topic listing tab (#1605, #845), as the AngularJS
 * `case-topic-listing-view`: the review panel of the
 * `case-analyst-topic-listing` analysis (document topic-listing/v1). The
 * teacher reads the topics participants must address, edits, adds, removes
 * and reorders them, and saves the listing as reviewed (PUT
 * /cases/:id/analyses/:serviceId). The keyboard stays on the topic moved,
 * added or removed, and a live region says what changed. "Generate again"
 * and the generation status belong to the panel. A reloaded analysis
 * replaces what is read; a draft being edited is kept until it is saved or
 * cancelled.
 */
export default function TopicListingView({ analysis, caseId, onAnalysisUpdated, caseAnalysesApi, logger = console }) {
  const { t } = useTranslation();
  const baseId = useId();
  const [nextKey] = useState(() => createTopicKeys(`${baseId}-topic`));
  const [draft, setDraft] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  // The element to focus once the next render is on screen.
  const pendingFocus = useRef(null);
  const mounted = useMountedRef();
  const document = analysis?.document;
  const topics = useMemo(() => topicListingTopics(document), [document]);

  useEffect(() => {
    if (pendingFocus.current) {
      globalThis.document.getElementById(pendingFocus.current)?.focus();
      pendingFocus.current = null;
    }
  });

  const editing = draft !== null;
  const editable = canEditTopicListing(analysis);
  const canEdit = !editing && !saving && editable;
  const canSave = !saving && editable;
  const missingTexts = editing && topicListingDraftMissesTexts(draft);

  const elementId = (name) => `${baseId}-${name}`;
  const controlId = (topic, control) => `${topic.key}-${control}`;
  const focusLater = (id) => {
    pendingFocus.current = id;
  };

  // The name screen readers hear for a topic: its text, or its position.
  const topicName = (topic, index) => {
    const name = typeof topic?.topic === 'string' ? topic.topic.trim() : '';
    return name || t('case_topic_listing_topic_fallback', { position: index + 1 });
  };

  const startEditing = () => {
    const created = createTopicListingDraft(document, nextKey);
    setDraft(created);
    setSubmitted(false);
    setAlert(null);
    setAnnouncement('');
    if (created.topics[0]) {
      focusLater(controlId(created.topics[0], 'topic'));
    }
  };

  const cancelEditing = () => {
    setDraft(null);
    setSubmitted(false);
    setAlert(null);
    setAnnouncement('');
    focusLater(elementId('edit'));
  };

  const updateTopic = (index, field, value) => {
    setDraft((previous) => ({
      ...previous,
      topics: previous.topics.map((topic, position) => (position === index ? { ...topic, [field]: value } : topic))
    }));
  };

  const addTopic = () => {
    if (!canAddTopic(draft)) {
      return;
    }
    const topic = createEmptyTopic(nextKey);
    const topicsAfter = [...draft.topics, topic];
    setDraft({ ...draft, topics: topicsAfter });
    setAnnouncement(t('case_topic_listing_added_announcement', { position: topicsAfter.length }));
    focusLater(controlId(topic, 'topic'));
  };

  const moveTopic = (index, offset) => {
    const moved = moveDraftTopic(draft, index, offset);
    if (moved === draft) {
      return;
    }
    const topic = draft.topics[index];
    const position = index + offset;
    setDraft(moved);
    // Names are appended to the translated text, as the AngularJS view does.
    setAnnouncement(`${t('case_topic_listing_moved_announcement', {
      position: position + 1,
      count: moved.topics.length
    })} ${topicName(topic, position)}`);
    focusLater(controlId(topic, moveFocusDirection(offset, position, moved.topics.length)));
  };

  const removeTopic = (index) => {
    const removed = removeDraftTopic(draft, index);
    if (removed === draft) {
      return;
    }
    const topic = draft.topics[index];
    setDraft(removed);
    setAnnouncement(`${t('case_topic_listing_removed_announcement')} ${topicName(topic, index)}`);
    const next = removed.topics[Math.min(index, removed.topics.length - 1)];
    focusLater(controlId(next, 'remove'));
  };

  const save = async (event) => {
    event.preventDefault();
    if (topicListingDraftMissesTexts(draft)) {
      setSubmitted(true);
      return;
    }
    if (!canSave) {
      return;
    }
    setSaving(true);
    setAlert(null);
    try {
      const saved = await caseAnalysesApi.save(
        caseId,
        analysis?.serviceId,
        topicListingDraftDocument(trimmedTopicListingDraft(draft))
      );
      if (!mounted.current) {
        return;
      }
      setDraft(null);
      setSubmitted(false);
      setAlert({ type: 'success', messageKey: 'case_topic_listing_saved', details: [] });
      onAnalysisUpdated?.(saved);
      focusLater(elementId('edit'));
    } catch (error) {
      logger.error('[TopicListingView] Could not save the topic listing.', error);
      if (mounted.current) {
        setAlert({ type: 'danger', ...topicListingSaveError(httpRejectionOf(error)) });
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
      }
    }
  };

  const invalid = (value) => submitted && isBlankText(value);

  return (
    <div className="case-topic-listing">
      <div className="case-topic-listing-header">
        {isTopicListingReviewed(analysis)
          ? <span className="badge text-bg-success">{t('case_topic_listing_state_reviewed')}</span>
          : <span className="badge text-bg-warning">{t('case_topic_listing_state_draft')}</span>}
        <span className="text-body-secondary small">{t(topicCountKey(topics.length), { count: topics.length })}</span>
        {canEdit && (
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm case-topic-listing-edit-button"
            id={elementId('edit')}
            onClick={startEditing}
          >
            <i className="fa-solid fa-pen me-1" aria-hidden="true" />
            {t('edit')}
          </button>
        )}
      </div>

      <p className="form-text">{t('case_topic_listing_description')}</p>

      {alert && (
        // case_topic_listing_saved, case_topic_listing_error_invalid,
        // case_topic_listing_error_not_editable,
        // case_topic_listing_error_processing, case_topic_listing_error_generic
        <div className={`alert alert-${alert.type}`} role="alert">
          {t(alert.messageKey)}
          {alert.details.length > 0 && (
            <ul className="mb-0">
              {alert.details.map((detail, index) => <li key={index}>{detail}</li>)}
            </ul>
          )}
        </div>
      )}

      {!editing && (
        <div>
          {!isTopicListingReviewed(analysis) && (
            <div className="alert alert-warning">
              <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
              {t('case_topic_listing_draft_message')}
            </div>
          )}
          {topics.length === 0 ? (
            <p className="text-body-secondary">{t('case_topic_listing_no_topics')}</p>
          ) : (
            <ol className="case-topic-listing-list">
              {topics.map((topic, index) => (
                <li className="case-topic-listing-item" key={index}>
                  <span className="badge text-bg-primary case-topic-listing-id">{topic.id}</span>
                  <div className="case-topic-listing-body">
                    <p className="case-topic-listing-name"><strong>{topic.topic}</strong></p>
                    <p className="case-topic-listing-description">{topic.description}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {editing && (
        <form noValidate onSubmit={save}>
          {!editable && document && (
            <div className="alert alert-info" role="status">
              <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
              {t('case_topic_listing_generation_running')}
            </div>
          )}

          <p className="form-text">{t('case_topic_listing_edit_help')}</p>

          <ol className="case-topic-listing-edit-list">
            {draft.topics.map((topic, index) => {
              const name = topicName(topic, index);
              return (
                <li className="card case-topic-listing-edit-item" key={topic.key}>
                  <div className="card-body">
                    <div className="case-topic-listing-edit-header">
                      <span className="case-topic-listing-edit-position">{`${index + 1}.`}</span>
                      {topic.id
                        ? <span className="badge text-bg-primary">{topic.id}</span>
                        : <span className="badge text-bg-info">{t('case_topic_listing_new_topic')}</span>}
                      <div className="case-topic-listing-edit-actions">
                        <button
                          type="button"
                          className="btn btn-outline-secondary btn-sm"
                          id={controlId(topic, 'up')}
                          onClick={() => moveTopic(index, -1)}
                          disabled={index === 0}
                          title={t('case_topic_listing_move_up')}
                          aria-label={`${t('case_topic_listing_move_up')}: ${name}`}
                        >
                          <i className="fa-solid fa-arrow-up" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline-secondary btn-sm"
                          id={controlId(topic, 'down')}
                          onClick={() => moveTopic(index, 1)}
                          disabled={index === draft.topics.length - 1}
                          title={t('case_topic_listing_move_down')}
                          aria-label={`${t('case_topic_listing_move_down')}: ${name}`}
                        >
                          <i className="fa-solid fa-arrow-down" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline-secondary btn-sm"
                          id={controlId(topic, 'remove')}
                          onClick={() => removeTopic(index)}
                          disabled={!canRemoveTopic(draft)}
                          title={t('case_topic_listing_remove')}
                          aria-label={`${t('case_topic_listing_remove')}: ${name}`}
                        >
                          <i className="fa-solid fa-trash text-danger" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <div className="mb-3">
                      <label className="form-label" htmlFor={controlId(topic, 'topic')}>{t('case_topic_listing_field_topic')}</label>
                      <input
                        id={controlId(topic, 'topic')}
                        type="text"
                        className={`form-control${invalid(topic.topic) ? ' is-invalid' : ''}`}
                        maxLength={TOPIC_LISTING_LIMITS.maxTopicLength}
                        required
                        aria-invalid={invalid(topic.topic) ? 'true' : undefined}
                        value={topic.topic}
                        onChange={(event) => updateTopic(index, 'topic', event.target.value)}
                      />
                    </div>
                    <div className="mb-3">
                      <label className="form-label" htmlFor={controlId(topic, 'description')}>
                        {t('case_topic_listing_field_description')}
                      </label>
                      <textarea
                        id={controlId(topic, 'description')}
                        className={`form-control${invalid(topic.description) ? ' is-invalid' : ''}`}
                        rows={2}
                        maxLength={TOPIC_LISTING_LIMITS.maxDescriptionLength}
                        required
                        aria-invalid={invalid(topic.description) ? 'true' : undefined}
                        value={topic.description}
                        onChange={(event) => updateTopic(index, 'description', event.target.value)}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="case-topic-listing-add">
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              onClick={addTopic}
              disabled={!canAddTopic(draft)}
              aria-describedby={elementId('limits')}
            >
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t('case_topic_listing_add_topic')}
            </button>
            <span className="form-text case-topic-listing-limits" id={elementId('limits')}>
              {t('case_topic_listing_limits', { max: TOPIC_LISTING_LIMITS.maxTopics })}
            </span>
          </div>

          {submitted && missingTexts && (
            <p className="text-danger" role="alert">{t('case_topic_listing_required')}</p>
          )}
          <div className="case-topic-listing-form-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!canSave}>
              <i className="fa-solid fa-circle-check me-1" aria-hidden="true" />
              {t('case_topic_listing_save_reviewed')}
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={cancelEditing} disabled={saving}>
              {t('cancel')}
            </button>
            {saving && (
              <span className="text-body-secondary">
                <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
                {t('case_topic_listing_saving')}
              </span>
            )}
          </div>
        </form>
      )}

      <p className="visually-hidden" aria-live="polite">{announcement}</p>
    </div>
  );
}
