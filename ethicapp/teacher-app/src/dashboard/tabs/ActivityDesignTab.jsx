import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor, selectDesign } from '../state/selectors.js';
import DesignTab from './DesignTab.jsx';
import { useActivityCase } from './hooks.js';

/**
 * The dashboard's Diseño tab (#1530, epic #1502): DesignTab over the
 * activity's store, with the design snapshot and the descriptor it holds,
 * so the tab follows each phase start and correction live. Video blocks in
 * the design's texts read the case's videos.
 */
export default function ActivityDesignTab({ store }) {
  const state = useActivitySnapshot(store);
  const activityCase = useActivityCase(store);

  return (
    <CaseVideosProvider videos={activityCase?.videos}>
      <DesignTab design={selectDesign(state)} descriptor={selectDescriptor(state)} />
    </CaseVideosProvider>
  );
}
