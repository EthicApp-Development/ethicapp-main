/**
 * A label of the case model: a translation key with its parameters, or
 * plain text (`{ key, params }` or `{ text }`).
 * @param {(key: string, params?: object) => string} t
 * @param {{ key?: string, params?: object, text?: string }|null|undefined} label
 */
export function labelText(t, label) {
  if (!label) {
    return '';
  }
  return label.key ? t(label.key, label.params) : (label.text ?? '');
}
