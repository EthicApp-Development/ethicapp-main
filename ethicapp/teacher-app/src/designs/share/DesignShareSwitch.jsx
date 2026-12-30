// The switch that shares a design with other teachers (#1553, epic #1505):
// the library's Compartido column, and the viewer (#1554) mounts it too.
//
// Props:
// - `design` (required): the design as GET /designs lists it or GET
//   /designs/:id answers it. The switch reads `id`, `visibility`,
//   `archived`, `complete`, `available`, `caseId` and, when the list gives
//   it, `associatedCase`; without it, a design with a case reads its case
//   from GET /designs/:id/case when it is shared.
// - `title`: the design's title, for the accessible name
//   "<designs_share_switch_label>: <title>".
// - `onChanged({ visibility, associatedCase })` (required): after the design
//   was shared or stopped being shared, with its new visibility; and after
//   the case publication dialog saved the case's sharing, with the case as
//   saved (`associatedCase`, else null). The caller updates its copy of the
//   design: the switch shows `design.visibility`.
// - `onNotice(notice)`: why sharing failed, as a notice of
//   @ethicapp/teacher-helpers/design-action-feedback.js
//   (`{ messageKey, params, tone, actions }`, tone "danger" or "warning").
//   Without it, the switch shows the message under itself.
// - `disabled`: the caller's own reason to hold the switch (another action
//   on the design is running).
// - `designsApi`, `casesApi`: for tests; the page's API modules otherwise.
//
// The switch is disabled, with the reason in its title and description, for
// an archived design, one with errors, and one not available yet
// (sharingState of designs-table.js). Sharing a design whose case is not
// public opens the case publication dialog (CasePublicationDialog.jsx).
import { failureNotice } from '@ethicapp/teacher-helpers/design-action-feedback.js';
import { isDesignShared, sharingState } from '@ethicapp/teacher-helpers/designs-table.js';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { casesApi as defaultCasesApi } from '../api/casesApi.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import CasePublicationDialog from './CasePublicationDialog.jsx';
import { SHARING_OUTCOMES, toggleDesignSharing } from './designPublication.js';
import './design-share-switch.scss';

function warningNotice(messageKey) {
  return { messageKey, params: {}, tone: 'warning', actions: [] };
}

export default function DesignShareSwitch({
  design,
  title = '',
  onChanged,
  onNotice,
  disabled = false,
  designsApi = defaultDesignsApi,
  casesApi = defaultCasesApi
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [publication, setPublication] = useState(null);
  const [ownNotice, setOwnNotice] = useState(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const shared = isDesignShared(design);
  const sharing = sharingState(design, { archived: design?.archived === true });
  const reasonId = `designs-sharing-reason-${design.id}`;
  const reason = sharing.reasonKey ? t(sharing.reasonKey) : '';

  const notify = (notice) => {
    if (onNotice) {
      onNotice(notice);
    } else if (mounted.current) {
      setOwnNotice(notice);
    }
  };

  const requestCasePublication = (caseItem) => new Promise((resolve) => {
    setPublication({ caseItem, resolve });
  });

  const closePublication = (sharingFields) => {
    publication?.resolve(sharingFields);
    setPublication(null);
  };

  const toggle = async () => {
    if (sharing.disabled || disabled || busy) {
      return;
    }
    setBusy(true);
    setOwnNotice(null);
    try {
      const outcome = await toggleDesignSharing(design, { designsApi, casesApi, requestCasePublication });
      if (outcome.status === SHARING_OUTCOMES.CASE_NOT_READY) {
        notify(warningNotice('case_publication_settings_not_public'));
      }
      if (outcome.status !== SHARING_OUTCOMES.CANCELLED) {
        onChanged({ visibility: outcome.visibility, associatedCase: outcome.associatedCase });
      }
    } catch (error) {
      console.error('[DesignShareSwitch] Could not change the design\'s visibility.', error);
      notify(failureNotice('design_visibility_update_error'));
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  return (
    <>
      <span className="designs-switch-wrapper" title={reason || undefined}>
        <button
          type="button"
          role="switch"
          className={`designs-switch${shared ? ' is-on' : ''}`}
          aria-checked={shared ? 'true' : 'false'}
          aria-label={`${t('designs_share_switch_label')}: ${title}`}
          aria-describedby={reason ? reasonId : undefined}
          aria-busy={busy ? 'true' : undefined}
          disabled={sharing.disabled || disabled || busy}
          onClick={toggle}
        >
          <span className="designs-switch-knob" aria-hidden="true" />
        </button>
        {reason && <span className="visually-hidden" id={reasonId}>{reason}</span>}
      </span>
      {ownNotice && (
        <span className={`designs-switch-notice small text-${ownNotice.tone}`} role="alert">
          {t(ownNotice.messageKey, ownNotice.params)}
        </span>
      )}
      {publication && (
        <CasePublicationDialog
          caseItem={publication.caseItem}
          casesApi={casesApi}
          designsApi={designsApi}
          onSubmit={closePublication}
          onCancel={() => closePublication(null)}
        />
      )}
    </>
  );
}
