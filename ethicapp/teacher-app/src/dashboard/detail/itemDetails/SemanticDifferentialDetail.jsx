import { useId } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { scaleOptions } from '@ethicapp/teacher-helpers/response-detail.js';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * A semantic differential item in the response detail panel (#1531), the
 * port of item-detail-semantic-differential.template.html: the item's text,
 * then each answer on the item's scale between its poles, with the
 * justification when the item asks for one. A group's answers carry their
 * member's name.
 * @param {{
 *   item: object,
 *   answers: Array<{ key: string|number, name: string|null, value: number|null, comment: string|null }>,
 *   named: boolean
 * }} props - `item` is a phaseItems() entry; `named` shows each answer's
 *     name (a group's members).
 */
export default function SemanticDifferentialDetail({ item, answers, named }) {
  const { t } = useTranslation();
  const baseId = useId();
  const options = scaleOptions(item);
  const text = typeof item.text === 'string' ? item.text.trim() : '';

  return (
    <>
      {text ? <RichText text={item.text} contentType={item.contentType} /> : <p>{t('no_response')}</p>}
      {answers.length === 0 && <p className="text-body-secondary">{t('no_response')}</p>}
      {answers.map((answer, index) => {
        const answerId = `${baseId}-${index}`;
        return (
          <div key={answer.key ?? index} className={named ? 'response-detail-member' : undefined}>
            {named && <strong className="response-detail-member-name">{answer.name}</strong>}
            <div className="response-detail-scale">
              <strong className="response-detail-pole">{item.leftPole || t('left_pole_label')}</strong>
              <span className="response-detail-scale-options">
                {options.map((option) => (
                  <span key={option} className="response-detail-scale-option">
                    <input
                      type="radio"
                      className="btn-check"
                      id={`${answerId}-${option}`}
                      name={answerId}
                      checked={Number(answer.value) === option}
                      disabled
                      readOnly
                    />
                    <label className="btn btn-sm btn-outline-primary" htmlFor={`${answerId}-${option}`}>{option}</label>
                  </span>
                ))}
              </span>
              <strong className="response-detail-pole">{item.rightPole || t('right_pole_label')}</strong>
            </div>
            {item.justify && (
              <div className="response-detail-justification">
                <strong>{t('comment')}</strong>
                <p>{answer.comment || t('no_response')}</p>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
