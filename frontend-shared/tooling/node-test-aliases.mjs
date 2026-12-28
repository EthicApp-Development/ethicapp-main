// The aliases of shared-config.mjs for the Node test runner (#1508). A consuming
// app loads this before its tests (`node --import <setup> --test ...`) and
// passes the URL of its own package.json. The resolve hook then:
// - maps `@ethicapp/shared/...` and `@ethicapp/common/...` to their folders, as
//   Vite's resolve.alias does in the app's build;
// - resolves a bare import (`markdown-it`, `react`) made from a shared file as
//   if the app had made it, as Vite's resolve.dedupe does. Node's own lookup
//   walks up from frontend-shared/ and would miss the app's node_modules.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SHARED_ALIASES } from './shared-config.mjs';

const ALIAS_URLS = Object.entries(SHARED_ALIASES).map(([alias, directory]) => [alias, pathToFileURL(directory).href]);
const SHARED_ROOT_URLS = ALIAS_URLS.map(([, directoryUrl]) => `${directoryUrl}/`);

function isBareSpecifier(specifier) {
  return !/^[./#]/u.test(specifier) && !/^[a-z][a-z0-9+.-]*:/iu.test(specifier);
}

function aliasTarget(specifier) {
  for (const [alias, directoryUrl] of ALIAS_URLS) {
    if (specifier === alias || specifier.startsWith(`${alias}/`)) {
      return `${directoryUrl}${specifier.slice(alias.length)}`;
    }
  }
  return null;
}

/**
 * Registers the resolve hook for this process and the test files it runs.
 * @param {URL|string} appPackageJsonUrl - The consuming app's package.json.
 */
export function registerSharedAliases(appPackageJsonUrl) {
  const appParentUrl = new URL(appPackageJsonUrl).href;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const target = aliasTarget(specifier);
      if (target) {
        return nextResolve(target, context);
      }
      const fromSharedFile = SHARED_ROOT_URLS.some((rootUrl) => context.parentURL?.startsWith(rootUrl));
      if (fromSharedFile && isBareSpecifier(specifier)) {
        return nextResolve(specifier, { ...context, parentURL: appParentUrl });
      }
      return nextResolve(specifier, context);
    }
  });
}
