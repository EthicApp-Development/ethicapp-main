// The participant preview's labels (#1560), shared by the panel and the
// editor's drawer, which names the panel below 1200 px.

/** "Vista previa · Fase n" for the selected phase, or "Vista previa" without one. */
export function previewTitle(found, t) {
  return found
    ? t('design_editor_preview_title', { number: found.phaseIndex + 1 })
    : t('design_editor_preview_button');
}

/** Who the preview stands for: a participant, or member A of a group. */
export function participantLine(designPhase, t) {
  if (designPhase.mode !== 'team') {
    return t('design_editor_preview_as_participant');
  }
  const size = Number.isInteger(designPhase.stdntAmount) ? designPhase.stdntAmount : 2;
  return t('design_editor_preview_as_member', { letter: 'A', size });
}
