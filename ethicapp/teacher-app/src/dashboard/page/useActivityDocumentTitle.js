import { useEffect, useRef } from 'react';
import { activityDocumentTitleKeeper } from '@ethicapp/teacher-helpers/activity-title.js';

/**
 * Titles the browser tab by the activity while the dashboard is open
 * ("<name> · <description> – EthicApp"), as the AngularJS dashboard does
 * (#973), and puts the page's own title back when it closes.
 * @param {object|null} descriptor - The activity descriptor, null while it loads.
 */
export function useActivityDocumentTitle(descriptor) {
  const keeperRef = useRef(null);

  useEffect(() => {
    const keeper = activityDocumentTitleKeeper(typeof document === 'undefined' ? null : document);
    keeperRef.current = keeper;
    return () => {
      keeper.restore();
      keeperRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (descriptor) {
      keeperRef.current?.show(descriptor);
    }
  }, [descriptor]);
}
