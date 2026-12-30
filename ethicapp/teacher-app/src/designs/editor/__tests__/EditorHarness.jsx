import DesignEditor from '../DesignEditor.jsx';
import { useEditorState } from '../useDesignEditor.js';

/** The editor over a store, re-rendering as the store changes (#1555's tests). */
export default function EditorHarness({ store, slots, apis }) {
  const state = useEditorState(store);
  return <DesignEditor store={store} state={state} slots={slots} apis={apis} />;
}
