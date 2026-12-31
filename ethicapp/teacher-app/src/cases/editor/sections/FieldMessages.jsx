import { useTranslation } from '../../../i18n/useTranslation.js';
import { messagesId } from './fieldProps.js';

/**
 * A field's validation messages, under it, with Bootstrap's invalid style
 * (frame G): `messageKeys` are translation keys. Nothing when there are none.
 */
export default function FieldMessages({ fieldId, messageKeys }) {
  const { t } = useTranslation();
  if (messageKeys.length === 0) {
    return null;
  }
  return (
    <div id={messagesId(fieldId)} className="invalid-feedback d-block">
      {messageKeys.map((key) => <div key={key}>{t(key)}</div>)}
    </div>
  );
}
