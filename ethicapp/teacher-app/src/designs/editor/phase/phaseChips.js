// The settings chips under the phase header (#1555, frame A of
// docs/design/design-editor/): one short line per group of settings, from
// the phase's facts (../phaseFacts.js). Sub-issue 09 (#1557) owns this
// folder and may name the AI services by their catalog labels.

const GROUPING_KEYS = Object.freeze({
  random: 'design_editor_chip_grouping_random',
  preserve: 'design_editor_chip_grouping_preserve'
});

/**
 * The chips of a phase, each `{ id, icon, text }`, translated.
 * @param {ReturnType<import('../phaseFacts.js').phaseFacts>} facts
 * @param {(key: string, params?: object) => string} t
 */
export function phaseChips(facts, t) {
  const chips = [];
  if (facts.team) {
    const parts = [t('design_editor_chip_team', { size: facts.teamSize ?? '?' })];
    if (GROUPING_KEYS[facts.grouping]) {
      // design_editor_chip_grouping_random, design_editor_chip_grouping_preserve
      parts.push(t(GROUPING_KEYS[facts.grouping]));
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
  if (facts.serviceIds.length > 0) {
    chips.push({
      id: 'services',
      icon: 'fa-solid fa-wand-magic-sparkles',
      text: t('design_editor_chip_services', { count: facts.serviceIds.length })
    });
  }
  return chips;
}
