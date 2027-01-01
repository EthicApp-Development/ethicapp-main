import { Link } from 'react-router';
import './case-editor.scss';

/**
 * The sticky bar of an editor page, drawn with the case editor's styles
 * (`.case-editor-bar`, #1607): a link back to the page's list, a separator,
 * the page's title, the form's state, and the page's actions at the end.
 * The case editor's bar (CaseEditorBar) and the design create page's bar
 * (#1644, designs/create/NewDesignPage.jsx) place their own parts in it.
 *
 * Props: `{ backTo, backLabel, title, state, children }`: `backTo`, a router
 * target; `state`, the form's state (CaseFormState); `children`, the
 * actions.
 */
export default function EditorBarLayout({ backTo, backLabel, title, state = null, children = null }) {
  return (
    <header className="case-editor-bar">
      <Link to={backTo} className="case-editor-back">
        <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
        {backLabel}
      </Link>
      <span className="case-editor-bar-separator" aria-hidden="true">/</span>
      <h1 className="case-editor-bar-title">{title}</h1>
      {state}
      <div className="case-editor-bar-end">{children}</div>
    </header>
  );
}
