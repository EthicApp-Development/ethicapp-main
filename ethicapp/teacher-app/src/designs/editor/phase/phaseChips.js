// The settings chips under the phase header (#1555, #1557, frame A of
// docs/design/design-editor/): one short line per group of the "Fase" tab's
// settings, from the phase's facts (../phaseFacts.js), so they follow every
// change made there. The AI services are named by their catalog labels once
// the catalog has loaded.

/**
 * The chips of a phase, each `{ id, icon, text }`, translated.
 * @param {ReturnType<import('../phaseFacts.js').phaseFacts>} facts
 * @param {(key: string, params?: object) => string} t
 * @param {{ serviceName?: (serviceId: string) => string }} [options] -
 *     `serviceName`: a service's name, once the catalog has loaded; without
 *     it the services chip counts them.
 */
export function phaseChips(facts, t, { serviceName } = {}) {
  const chips = [];
  if (facts.team) {
    // A phase keeping the groups of an earlier one has no size of its own.
    const parts = facts.grouping === 'preserve'
      ? [t('design_editor_phase_mode_team'), t('design_editor_chip_grouping_preserve')]
      : [t('design_editor_chip_team', { size: facts.teamSize ?? '?' })];
    if (facts.grouping === 'random') {
      parts.push(t('design_editor_chip_grouping_random'));
    }
    chips.push({ id: 'mode', icon: 'fa-solid fa-users', text: parts.join(' · ') });
    let chatKey = 'design_editor_chip_no_chat';
    if (facts.chat) {
      chatKey = facts.anonymous ? 'design_editor_chip_chat_anonymous' : 'design_editor_chip_chat_identified';
    }
    // design_editor_chip_no_chat, design_editor_chip_chat_anonymous,
    // design_editor_chip_chat_identified
    chips.push({ id: 'chat', icon: 'fa-regular fa-comments', text: t(chatKey) });
  } else {
    chips.push({ id: 'mode', icon: 'fa-solid fa-user', text: t('design_editor_mode_individual') });
  }
  chips.push({
    id: 'duration',
    icon: 'fa-regular fa-clock',
    text: facts.durationMinutes === null
      ? t('design_editor_no_duration')
      : t('phase_duration_minutes', { minutes: facts.durationMinutes })
  });
  if (facts.previousPhaseNumbers.length > 0) {
    chips.push({
      id: 'previous',
      icon: 'fa-solid fa-reply',
      text: t('design_editor_chip_previous', { numbers: facts.previousPhaseNumbers.join(', ') })
    });
  }
  if (facts.serviceIds.length > 0 && serviceName) {
    for (const serviceId of facts.serviceIds) {
      chips.push({ id: `service-${serviceId}`, icon: 'fa-solid fa-wand-magic-sparkles', text: serviceName(serviceId) });
    }
  } else if (facts.serviceIds.length > 0) {
    chips.push({
      id: 'services',
      icon: 'fa-solid fa-wand-magic-sparkles',
      text: t('design_editor_chip_services', { count: facts.serviceIds.length })
    });
  }
  return chips;
}
