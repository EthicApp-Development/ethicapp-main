import { useParams } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../DesignLink.jsx';
import { designsLibraryTarget } from '../designLinks.js';
import DesignEditor from './DesignEditor.jsx';
import { EDITOR_STATUS } from './editorStore.js';
import LeaveGuard from './saving/LeaveGuard.jsx';
import { useDesignSaver } from './saving/useDesignSaver.js';
import { useDesignEditorStore, useEditorState } from './useDesignEditor.js';

function designIdOf(param) {
  const id = Number(param);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function Message({ children }) {
  const { t } = useTranslation();
  return (
    <div className="container py-5 text-center">
      {children}
      <DesignLink target={designsLibraryTarget()} className="btn btn-outline-primary btn-sm mt-3">
        <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
        {t('designs_page_title')}
      </DesignLink>
    </div>
  );
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <Message>
      <h1 className="h3">{t('resource_not_found')}</h1>
      <p>{t('resource_not_found_explanation')}</p>
    </Message>
  );
}

function EditorForDesign({ designId, api, slots, apis, saving }) {
  const { t } = useTranslation();
  const store = useDesignEditorStore(designId, { api });
  const state = useEditorState(store);
  const saver = useDesignSaver(store, { ...saving, ...(api ? { api } : {}) });

  switch (state.status) {
    case EDITOR_STATUS.READY:
      return (
        <>
          <DesignEditor store={store} state={state} slots={slots} apis={apis} saver={saver} />
          <LeaveGuard saver={saver} />
        </>
      );
    case EDITOR_STATUS.NOT_FOUND:
      return <NotFound />;
    case EDITOR_STATUS.UNSUPPORTED:
      return <Message><p className="alert alert-warning" role="alert">{t('design_editor_not_v2')}</p></Message>;
    case EDITOR_STATUS.NOT_OWNED:
      return <Message><p className="alert alert-warning" role="alert">{t('design_editor_not_owned')}</p></Message>;
    case EDITOR_STATUS.FAILED:
      return (
        <Message>
          <p className="alert alert-danger" role="alert">{t('design_editor_load_failed')}</p>
          <button type="button" className="btn btn-primary btn-sm mt-3 me-2" onClick={() => store.load()}>
            {t('design_editor_retry')}
          </button>
        </Message>
      );
    default:
      return (
        <div className="container py-5 text-center text-body-secondary" role="status">
          <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
          {t('loading')}
        </div>
      );
  }
}

/**
 * The design editor's route, /teacher/designs/:id/edit (#1555, epic #1505),
 * with the icons-only sidebar (decision 5 of docs/design/design-editor/).
 * The editor saves as the teacher types (saving/, #1556) and asks before
 * the teacher leaves with something unsaved.
 * `api`, `slots`, `apis` and `saving` are for tests: the designs API, slot
 * overrides, the tags and cases APIs, and the saving controller's
 * `debounceMs` and `retryDelaysMs`.
 */
export default function DesignEditorPage({ api, slots, apis, saving } = {}) {
  const { id } = useParams();
  const designId = designIdOf(id);
  if (designId === null) {
    return <NotFound />;
  }
  return <EditorForDesign key={designId} designId={designId} api={api} slots={slots} apis={apis} saving={saving} />;
}
