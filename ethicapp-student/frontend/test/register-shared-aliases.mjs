// Loaded before the tests (`node --import`, package.json "test"), so that
// `@ethicapp/shared/...` and `@ethicapp/common/...` resolve as they do in
// vite.config.js, and shared files find this app's packages (#1508).
import { registerSharedAliases } from '../../../frontend-shared/tooling/node-test-aliases.mjs';

registerSharedAliases(new URL('../package.json', import.meta.url));
