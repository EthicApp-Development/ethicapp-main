import {
  archiveFailureNotice,
  archiveNotice,
  deleteFailureNotice,
  deleteNotice,
  duplicateFailureNotice,
  duplicateNotice,
  findDesignTitle,
  importFailureNotice,
  importNotice,
  restoreNotice
} from '@ethicapp/teacher-helpers/design-action-feedback.js';
import { buildSharedRows, importedCopyTitle } from '@ethicapp/teacher-helpers/designs-shared-table.js';
import { buildDesignTables } from '@ethicapp/teacher-helpers/designs-table.js';
import { isListedDesignAvailable } from '@ethicapp/teacher-helpers/listed-design.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DESIGN_REFUSAL_CODES, isDesignRefusal } from '../api/designRefusals.js';
import { legacyErrorShape } from './libraryServices.js';

/**
 * The library's data and its row actions (#1553, epic #1505), as the
 * AngularJS DesignsPageController keeps them: the designs (GET /designs) and
 * the teacher's activities (GET /activities), the tables built from them by
 * designs-table.js and designs-shared-table.js, which designs have an action
 * running, and the actions, each of which reports with `showNotice`.
 *
 * @param {object} services - `{ designsApi, activitiesApi }`.
 * @param {(notice: object) => void} showNotice
 */
export function useDesignsLibrary({ designsApi, activitiesApi }, showNotice) {
  const [designs, setDesigns] = useState([]);
  const [activities, setActivities] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyIds, setBusyIds] = useState(() => new Set());
  // The ids with an action running, read synchronously so a second click
  // does not repeat it.
  const running = useRef(new Set());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let active = true;

    (async () => {
      let list = [];
      let failed = false;
      try {
        list = await designsApi.list();
      } catch (error) {
        console.error('[DesignsLibrary] Could not load designs.', error);
        failed = true;
      }
      // Without the activities a design in use is still told by `inUse`;
      // only the number of activities is missing.
      let launched = [];
      try {
        launched = await activitiesApi.list();
      } catch (error) {
        console.warn('[DesignsLibrary] Could not load activities.', error);
      }
      if (active) {
        setDesigns(list);
        setActivities(launched);
        setLoadFailed(failed);
        setLoaded(true);
      }
    })();

    return () => {
      active = false;
      mounted.current = false;
    };
  }, [designsApi, activitiesApi]);

  const tables = useMemo(() => buildDesignTables(designs, activities), [designs, activities]);
  const sharedRows = useMemo(() => buildSharedRows(tables.shared, designs), [tables, designs]);

  const reload = useCallback(async () => {
    const list = await designsApi.list();
    if (mounted.current) {
      setDesigns(list);
    }
    return list;
  }, [designsApi]);

  const withBusy = useCallback(async (id, run) => {
    if (running.current.has(id)) {
      return;
    }
    running.current.add(id);
    setBusyIds(new Set(running.current));
    try {
      await run();
    } finally {
      running.current.delete(id);
      if (mounted.current) {
        setBusyIds(new Set(running.current));
      }
    }
  }, []);

  const setArchived = useCallback(async (id, archived, title) => {
    try {
      await designsApi.setArchived(id, archived);
      showNotice(archived ? archiveNotice(id, title) : restoreNotice(title));
    } catch (error) {
      console.error('[DesignsLibrary] Could not change the archived state.', error);
      showNotice(archiveFailureNotice());
      return;
    }
    await reload().catch((error) => console.warn('[DesignsLibrary] Could not reload designs.', error));
  }, [designsApi, reload, showNotice]);

  const titleOf = useCallback((id) => findDesignTitle(designs, id), [designs]);

  const actions = useMemo(() => ({
    /** Archives (`archived` true) or restores a design. */
    setArchived: (id, archived) => withBusy(id, () => setArchived(id, archived, titleOf(id))),

    /** Duplicates a design and names the copy, with "Edit copy" when it can be edited. */
    duplicate: (id) => withBusy(id, async () => {
      let copyId;
      try {
        copyId = (await designsApi.duplicate(id)).id;
      } catch (error) {
        console.error('[DesignsLibrary] Could not duplicate the design.', error);
        showNotice(duplicateFailureNotice());
        return;
      }
      let list = designs;
      try {
        list = await reload();
      } catch (error) {
        console.warn('[DesignsLibrary] Could not reload designs.', error);
      }
      const copy = list.find((design) => design?.id === copyId) ?? null;
      showNotice(duplicateNotice(copyId, findDesignTitle(list, copyId), {
        editable: isListedDesignAvailable(copy)
      }));
    }),

    /** Deletes a design the teacher confirmed deleting. */
    remove: (id) => withBusy(id, async () => {
      const title = titleOf(id);
      try {
        await designsApi.remove(id);
        showNotice(deleteNotice(title));
      } catch (error) {
        showNotice(deleteFailureNotice(legacyErrorShape(error)));
        return;
      }
      await reload().catch((error) => console.warn('[DesignsLibrary] Could not reload designs.', error));
    }),

    /** Imports a shared design: a private, editable copy in "My designs". */
    importDesign: (row) => withBusy(row.id, async () => {
      try {
        const copyId = (await designsApi.duplicate(row.id)).id;
        const list = await reload();
        showNotice(importNotice(copyId, importedCopyTitle(copyId, list, row.title)));
      } catch (error) {
        showNotice(importFailureNotice(legacyErrorShape(error)));
        if (isDesignRefusal(error, DESIGN_REFUSAL_CODES.DESIGN_CASE_NOT_IMPORTABLE)) {
          // The list was stale: reload it, so the row says why it cannot
          // be imported.
          await reload().catch((reloadError) => console.warn('[DesignsLibrary] Could not reload designs.', reloadError));
        } else {
          console.error('[DesignsLibrary] Could not import the design.', error);
        }
      }
    }),

    /**
     * The share switch changed the design's visibility, or its case's
     * sharing, which the teacher's other designs with that case show too.
     */
    applySharingChange: (id, { visibility, associatedCase }) => {
      setDesigns((list) => list.map((design) => {
        const sameCase = associatedCase && design?.associatedCase?.id === associatedCase.id;
        if (design?.id !== id) {
          return sameCase ? { ...design, associatedCase: { ...design.associatedCase, ...associatedCase } } : design;
        }
        return {
          ...design,
          visibility,
          public: visibility === 'public',
          ...(associatedCase ? { associatedCase } : {})
        };
      }));
    }
  }), [designs, designsApi, reload, setArchived, showNotice, titleOf, withBusy]);

  return { designs, loaded, loadFailed, tables, sharedRows, busyIds, actions, titleOf };
}
