import DesignChangedBanner from './DesignChangedBanner.jsx';
import SaveRefusalAlert from './SaveRefusalAlert.jsx';
import { useDesignSaverContext, useSaverState } from './useDesignSaver.js';
import './saving.scss';

/**
 * Under the editor bar (#1556): the banner of a save refused with
 * DESIGN_CHANGED, or why the last save was refused. Nothing without a
 * saving controller.
 *
 * Props: `{ store, state }`.
 */
export default function SaveNotices({ store, state }) {
  const saver = useDesignSaverContext();
  const saving = useSaverState(saver);
  if (!saving) {
    return null;
  }
  if (saving.conflict) {
    return (
      <div className="design-editor-save-notices">
        <DesignChangedBanner store={store} state={state} />
      </div>
    );
  }
  if (!saving.message) {
    return null;
  }
  return (
    <div className="design-editor-save-notices">
      <SaveRefusalAlert message={saving.message} document={state.document} onDismiss={() => saver.dismissMessage()} />
    </div>
  );
}
