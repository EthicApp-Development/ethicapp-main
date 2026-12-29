// How the response detail panel lays out a group (#1531, epic #1502): its
// answers above its chat with a splitter when the window is tall enough, as
// the tabs Respuestas and Chat otherwise, as the AngularJS panel decides
// (helpers/response-detail.js). A 1080 px tall window gives the split, a
// 768 px one the tabs. The panel's widths are the style sheet's
// (detail.scss, page/dashboard-page.scss).
import { useSyncExternalStore } from 'react';
import { detailPanelHeight, detailUsesTabs } from '@ethicapp/teacher-helpers/response-detail.js';

function subscribe(onChange) {
  if (typeof window === 'undefined') {
    return () => {};
  }
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function getSnapshot() {
  return typeof window !== 'undefined' && detailUsesTabs(detailPanelHeight(window.innerHeight));
}

/** Whether a group's answers and chat are tabs in this window now. */
export function useDetailUsesTabs() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
