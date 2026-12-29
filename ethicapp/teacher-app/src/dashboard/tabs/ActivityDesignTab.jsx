import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import CorrectionHistory from '../corrections/CorrectionHistory.jsx';
import { correctionsApi } from '../corrections/correctionsApi.js';
import DesignCorrectionDialog from '../corrections/DesignCorrectionDialog.jsx';
import { useDesignCorrections } from '../corrections/useDesignCorrections.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor, selectDesign } from '../state/selectors.js';
import DesignTab from './DesignTab.jsx';
import { useActivityCase } from './hooks.js';

/**
 * The dashboard's Diseño tab (#1530, epic #1502): DesignTab over the
 * activity's store, with the design snapshot and the descriptor it holds,
 * so the tab follows each phase start and correction live. Video blocks in
 * the design's texts read the case's videos.
 *
 * While the activity runs, the tab changes it (11/12,
 * src/dashboard/corrections/): "Edit" on an item or on a phase's
 * instructions and "Edit questions" open their dialogs, and the history of
 * changes closes the tab. `onToast` shows what a change saved in the
 * dashboard's toasts (useDashboardToasts). `api` is the corrections API
 * (src/dashboard/corrections/correctionsApi.js), the page's by default.
 */
export default function ActivityDesignTab({ store, onToast, api = correctionsApi }) {
  const state = useActivitySnapshot(store);
  const activityCase = useActivityCase(store);
  const corrections = useDesignCorrections(store, onToast);

  return (
    <CaseVideosProvider videos={activityCase?.videos}>
      <DesignTab
        design={selectDesign(state)}
        descriptor={selectDescriptor(state)}
        actions={corrections.actions}
        footer={<CorrectionHistory store={store} api={api} />}
      />
      <DesignCorrectionDialog store={store} api={api} open={corrections.open} onClose={corrections.close} />
    </CaseVideosProvider>
  );
}
