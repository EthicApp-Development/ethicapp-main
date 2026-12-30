import RichTextEditor from '@ethicapp/shared/rich-text-editor/RichTextEditor.jsx';

/**
 * The design editor's rich text field (epic #1505): the shared
 * RichTextEditor (#1550) with what the design adds to it. The phase
 * instructions (sub-issue 09, #1557) and the question texts (sub-issue 10,
 * #1558) both use it, so the case's videos are wired in one place.
 *
 * For now it offers no case videos. Sub-issue 09 owns this folder and adds
 * them here (`pickVideo` with the case's video picker, `videoStatus` from
 * `@ethicapp/teacher-helpers/case-video-embeds.js`), reading the case from
 * `state.columns.case`; callers do not change.
 *
 * Props: `store` and `state` (the editor's), then RichTextEditor's own:
 * `ref`, `text`, `contentType`, `onChange({ text, contentType })`, `label`,
 * `labelledBy`, `describedBy`, `placeholder`, `invalid`, `className`.
 */
export default function DesignRichTextEditor(props) {
  // `store` and `state` are for the case's videos (09); RichTextEditor gets the rest.
  const editorProps = { ...props };
  delete editorProps.store;
  delete editorProps.state;
  return <RichTextEditor {...editorProps} />;
}
