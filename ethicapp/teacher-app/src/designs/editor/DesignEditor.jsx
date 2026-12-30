import { useCallback, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import ChangeAnnouncer from './ChangeAnnouncer.jsx';
import EditorDrawer from './common/EditorDrawer.jsx';
import EditorBar from './EditorBar.jsx';
import EditorActionsProvider from './EditorActionsProvider.jsx';
import { DEFAULT_EDITOR_SLOTS } from './editorSlots.js';
import Inspector from './inspector/Inspector.jsx';
import Outline from './outline/Outline.jsx';
import PhasePills from './outline/PhasePills.jsx';
import PhaseArea from './phaseArea/PhaseArea.jsx';
import ProblemsProvider from './problems/ProblemsProvider.jsx';
import SaveNotices from './saving/SaveNotices.jsx';
import UndoNotice from './saving/UndoNotice.jsx';
import { DesignSaverContext } from './saving/useDesignSaver.js';
import { useThreeAreas } from './useEditorLayout.js';
import './design-editor.scss';

/**
 * The design editor of a loaded design (#1555, epic #1505), after
 * docs/design/design-editor/: the editor bar, then from 1200 px the outline,
 * the phase and the inspector side by side, each scrolling on its own
 * (frame A); below, the phase pills above the phase, with the outline and
 * the inspector as drawers (frame G).
 *
 * `saver` is the page's saving controller (saving/designSaver.js, #1556):
 * the bar's save state, the notices under the bar and "Deshacer" read it.
 * Without one nothing is saved, as in the editor's tests of other
 * sub-issues. ProblemsProvider (problems/, #1559) holds the design's
 * problems and the fields "Ir" focuses.
 *
 * `slots` overrides DEFAULT_EDITOR_SLOTS (editorSlots.js); `apis` holds the
 * tags and cases APIs of the design's data, for tests.
 */
export default function DesignEditor({ store, state, slots: slotOverrides, apis, saver = null }) {
  const { t } = useTranslation();
  const threeAreas = useThreeAreas();
  const [drawer, setDrawer] = useState(null);
  const slots = slotOverrides ? { ...DEFAULT_EDITOR_SLOTS, ...slotOverrides } : DEFAULT_EDITOR_SLOTS;
  const openInspector = useCallback(() => {
    if (!threeAreas) {
      setDrawer('inspector');
    }
  }, [threeAreas]);
  const closeDrawer = () => setDrawer(null);
  const areaProps = { store, state, slots };

  return (
    <DesignSaverContext.Provider value={saver}>
      <EditorActionsProvider store={store} state={state} onOpenInspector={openInspector}>
        <ProblemsProvider store={store} state={state} onOpenInspector={openInspector}>
          <div className={`design-editor ${threeAreas ? 'design-editor-three-areas' : 'design-editor-two-areas'}`}>
            <EditorBar {...areaProps} />
            <SaveNotices store={store} state={state} />
            <ChangeAnnouncer state={state} />
            {threeAreas ? (
              <div className="design-editor-areas">
                <div className="design-editor-area design-editor-area-outline">
                  <Outline {...areaProps} />
                </div>
                <section className="design-editor-area design-editor-area-phase" aria-label={t('design_editor_phase_area_label')}>
                  <div className="design-editor-area-scroll">
                    <PhaseArea {...areaProps} apis={apis} narrow={false} />
                  </div>
                </section>
                <aside className="design-editor-area design-editor-area-inspector" aria-label={t('design_editor_inspector_label')}>
                  <div className="design-editor-area-scroll">
                    <Inspector {...areaProps} />
                  </div>
                </aside>
              </div>
            ) : (
              <>
                <PhasePills {...areaProps} onOpenOutline={() => setDrawer('outline')} />
                <section className="design-editor-area design-editor-area-phase" aria-label={t('design_editor_phase_area_label')}>
                  <div className="design-editor-area-scroll">
                    <PhaseArea {...areaProps} apis={apis} narrow />
                  </div>
                </section>
                {drawer === 'outline' && (
                  <EditorDrawer title={t('design_editor_outline_title')} side="start" onClose={closeDrawer}>
                    <Outline {...areaProps} showTitle={false} onNavigate={closeDrawer} />
                  </EditorDrawer>
                )}
                {drawer === 'inspector' && (
                  <EditorDrawer title={t('design_editor_inspector_label')} side="end" onClose={closeDrawer}>
                    <Inspector {...areaProps} />
                  </EditorDrawer>
                )}
              </>
            )}
            {saver && <UndoNotice store={store} state={state} />}
          </div>
        </ProblemsProvider>
      </EditorActionsProvider>
    </DesignSaverContext.Provider>
  );
}
