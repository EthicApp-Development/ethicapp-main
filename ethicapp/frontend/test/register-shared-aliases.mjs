// Loaded before the tests (`node --import`, package.json "test"), so that
// `@ethicapp/shared/...` and `@ethicapp/common/...` resolve as the esbuild
// bundle resolves them (scripts/build-frontend-assets.sh), and shared files
// find this app's packages: the ProseMirror helpers of
// frontend-shared/rich-text-editor/ import prosemirror-* and markdown-it
// (#1550).
import { registerSharedAliases } from "../../../frontend-shared/tooling/node-test-aliases.mjs";

registerSharedAliases(new URL("../package.json", import.meta.url));
