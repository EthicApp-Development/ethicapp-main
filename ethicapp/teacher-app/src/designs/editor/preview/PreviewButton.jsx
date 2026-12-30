import { useTranslation } from '../../../i18n/useTranslation.js';
import { usePreview } from './previewState.js';

/**
 * "Vista previa" in the editor bar (slot `PreviewButton`, #1560): opens the
 * participant preview over the inspector, and closes it again (frames J and
 * K of docs/design/design-editor/). The preview's state is the editor's
 * (previewState.js), provided by DesignEditor.jsx.
 *
 * Props: `{ store, state }` (unused: the preview reads the state itself).
 */
export default function PreviewButton() {
  const { t } = useTranslation();
  const { open, toggle } = usePreview();

  return (
    <button
      type="button"
      className={`btn btn-sm ${open ? 'btn-primary' : 'btn-outline-primary'} design-editor-preview-button`}
      aria-pressed={open ? 'true' : 'false'}
      onClick={toggle}
    >
      <i className="fa-solid fa-eye me-1" aria-hidden="true" />
      {t('design_editor_preview_button')}
    </button>
  );
}
