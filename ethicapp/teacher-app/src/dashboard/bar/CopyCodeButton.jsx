import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';

const FEEDBACK_MS = 2000;

const FEEDBACK_KEYS = Object.freeze({
  copied: 'copy_tooltip_copied',
  failed: 'copy_tooltip_error'
});

/**
 * Copies the activity's access code (#1527), as the AngularJS
 * `copy-to-clipboard` directive does in the bar: "Copied!" for two
 * seconds, or the error, in the button's tooltip and a polite live region.
 */
export default function CopyCodeButton({ code, clipboard = globalThis.navigator?.clipboard }) {
  const { t } = useTranslation();
  const [feedback, setFeedback] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const copy = async () => {
    let result = 'copied';
    try {
      await clipboard.writeText(String(code));
    } catch (error) {
      console.error('Could not copy the access code.', error);
      result = 'failed';
    }
    setFeedback(result);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setFeedback(null), FEEDBACK_MS);
  };

  const label = t('activity_bar_copy_code');

  return (
    <>
      <button
        type="button"
        className="btn btn-link btn-sm activity-bar-copy"
        aria-label={label}
        title={feedback ? t(FEEDBACK_KEYS[feedback]) : t('copy_tooltip_click_to_copy')}
        onClick={copy}
      >
        <i className={`fa-solid ${feedback === 'copied' ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
      </button>
      <span className="visually-hidden" role="status">{feedback ? t(FEEDBACK_KEYS[feedback]) : ''}</span>
    </>
  );
}
