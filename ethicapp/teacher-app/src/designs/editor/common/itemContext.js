/**
 * Whether deleting the item takes it away from what the phase's AI services
 * receive: an explicit list of context items that names it, in a phase with
 * a service on (#1555; frame E, note 1: a question asks before it goes only
 * then).
 */
export function itemIsAgentContext(phase, itemKey) {
  const services = phase?.externalServices;
  const enabled = Array.isArray(services?.enabledServiceIds) && services.enabledServiceIds.length > 0;
  return enabled && Array.isArray(services.contextItemKeys) && services.contextItemKeys.includes(itemKey);
}
