# Design editor: layout proposal

Low-fidelity proposal for the design editor that epic 5 of roadmap #904 builds in React (#1497). It replaces today's AngularJS editor (route `#!/designs/:id/edit`, template `ethicapp/frontend/assets/static/views/teacher/design.edit.html`, `DesignEditorController`), and it has to handle phases that mix item types: semantic differential today, then open response, rankable list and multiple choice (roadmap #1294, step 11).

Files:

- `wireframes.html` draws the frames at their real viewport size, with the fold marked and numbered notes. It has no dependencies; open it in a browser.
  - A shows a team phase with two item types at 1920 × 1080, a question selected.
  - B shows the phase's settings, with an AI service, at 1366 × 768.
  - C shows the picker of item types under an open response question, at 1366 × 768.
  - D shows the phase menu, and E the delete confirmation, at 1366 × 768.
  - F shows the problems list before saving, at 1366 × 768.
  - G shows the editor in two areas at 1024 × 768, with the inspector as a drawer.
  - H shows the design's data at 1366 × 768.
  - `wireframes.html?frame=A`, and likewise for B to H, renders one frame alone at its real size; `&theme=light` or `&theme=dark` forces a theme.
- `frames/` holds each frame rendered as a PNG (light theme).

Screenshots and measurements of today's editor (`current/`) are still to be taken on the local stack.

## Today's editor

The page is one Bootstrap 3 `.container`, the same fixed width at every viewport. Top to bottom:

1. title, tags, language and associated case;
2. the error summary, "Agregar fase" and "Guardar";
3. the planned duration;
4. one accordion panel per phase. Each panel holds, in this order: the mode, anonymity, chat and duration switches; the grouping method and group size; "Mostrar respuestas de fases anteriores"; the AI services, each with its settings form, and the picker of the questions the agents receive; the instructions; the questions, each with its delete, duplicate and move controls; and a phase mover at the bottom of the panel.

What that costs a teacher:

- **Moving between phases** means scrolling and opening panels. Nothing shows the whole design at once except the closed accordion, which says only "Fase 1", "Fase 2"…
- **Operations are scattered.** Duplicating and deleting a phase are icons in its heading; moving it is a control at the bottom of the open panel, under all its questions; moving a question is a control under the question.
- **Settings and content are mixed.** A phase's settings come before its instructions and questions, so every phase starts with a block of switches, and with an AI service the questions start far down.
- **One item type.** The questions are `sd-item-editor` components: the editor cannot add, show or edit another type. A design holding another type is refused with a notice (#1329).

## Proposal

### Principles

1. The whole design is always in view: every phase, and the selected phase's questions, in an outline at the left.
2. The selected phase gets the width: its instructions and questions, the texts participants read.
3. Settings live next to what they set, in an inspector, so the phase's content starts at the top.
4. Every operation on a phase or a question is one click away, in the same place for every phase and every question, and has a menu equivalent for keyboard users.
5. Item types are explicit: each question shows its type, and adding a question starts by choosing one.

### Layout

From 1200 px, three areas under a sticky editor bar:

| Area | Width at 1920 / 1366 | Holds |
| --- | --- | --- |
| Estructura (outline) | 300 / 250 px | "Datos del diseño", one row per phase, the selected phase's questions, "Agregar fase", the planned duration |
| Phase | the rest | the phase header and its actions, a summary of its settings, the instructions, the questions as cards, "Agregar pregunta" |
| Inspector | 380 / 340 px | the selection's settings: "Fase" or "Pregunta Í*n*" |

Each area scrolls on its own. At 1366 px the teacher app's side menu shrinks to icons in the editor, so the three areas fit.

Below 1200 px (frame G), two areas: the outline becomes a strip of phase pills above the phase, with "Estructura" opening the full outline as a drawer, and the inspector opens as a drawer from "Ajustes".

### Editor bar

Back to "Diseños", the title, the save state ("Guardado hace 1 min" or "Cambios sin guardar"), the problems counter, "Vista previa" and "Guardar". It never scrolls out of view.

### Outline (frames A, D)

- "Datos del diseño" first (frame H): title, description, tags, case and language, with today's lock on the case and language once an activity uses the design.
- One row per phase: its mode, duration, number of questions, an AI mark, and a red mark when it has problems.
- The selected phase lists its questions by code, type and text; a click selects the question.
- Rows reorder by dragging their handle; the "⋯" menu duplicates, moves up, down or to a position, and deletes.

### Phase and questions (frames A, C)

- The phase header names the phase and holds its actions: duplicate, move up, move down, delete.
- Under it, chips summarize the settings (mode and groups, chat and anonymity, duration, previous phases, AI services). A click on a chip opens the phase's settings in the inspector.
- The instructions keep today's Markdown editor, with the checkbox of #1491.
- Questions are cards with a code (Í1, Í2…), a type tag, the text and their own actions: duplicate, delete and "⋯" (move up, down or to another phase). The selected card opens its content; the others stay collapsed to one line.
- "Agregar pregunta" opens a picker of item types. Types not yet available show "Próximamente" and cannot be chosen.

### What goes in the card and what goes in the inspector

The card holds what the participant reads; the inspector holds how the question behaves.

| Item type | In the card | In the inspector |
| --- | --- | --- |
| Diferencial semántico | question, left and right poles, a preview of the scale | points of the scale, justification required, minimum length |
| Lista ordenable | question, the elements, reordered by dragging, added and removed | justification on, of each element or of the whole order, which elements ask for it, minimum length |
| Respuesta abierta | the prompt, with formatting | minimum and maximum length, formatting allowed |
| Opción múltiple (not drawn) | question, the options | one or several answers, a correct answer if any, shuffling |

### Phase settings (frame B)

In the order of today's editor: individual or team; for a team phase, the grouping method, group size, chat and anonymity; the duration; the previous phases whose responses are shown; the AI services, each with its switch, its settings form and the case analyses it needs; and the questions the agents receive as context.

### Operations, today and proposed

| Operation | Today | Proposed |
| --- | --- | --- |
| Add a phase | "Agregar fase", at the top of the page | "＋ Agregar fase" at the end of the outline |
| Duplicate a phase | icon in the accordion heading | phase header, outline "⋯" menu |
| Move a phase | control at the bottom of the open panel | phase header (↑ ↓), outline "⋯" menu, dragging the row |
| Delete a phase | icon in the heading, with `phase-deleter` | phase header, outline "⋯" menu; a confirmation that lists what changes (frame E) |
| Jump to a phase | scroll and open its panel | click its row in the outline, or its pill below 1200 px |
| Add a question | "Agregar pregunta" in the panel | "Agregar pregunta", then a type (frame C) |
| Duplicate, delete a question | `item-duplicator`, `item-deleter` under the question | the card's actions |
| Move a question | `item-mover` under the question | the card's "⋯" menu, dragging the card, including onto another phase |
| Edit settings | inline, before the instructions | inspector, "Fase" or "Pregunta" tab |
| See problems | error summary at the top, messages in place | problems counter and list with "Ir" (frame F), marks in the outline, messages in place |
| Save | "Guardar" at the top | "Guardar" in the editor bar, with the save state |
| Planned duration | line above the phases | outline footer, and the design summary (frame H) |

### Problems and saving (frame F)

The problems are today's completeness errors, from the server's stored errors and the client's checks. The counter opens a list grouped by phase; "Ir" selects the phase or question and focuses the field. Saving an incomplete design still works, as today: the designs list shows it "Con errores" and it cannot be launched.

Duplicating, deleting and moving show a notice with "Deshacer" for a few seconds. Nothing reaches the server until "Guardar".

## Open questions

For the maintainer to decide in the first review:

1. **Three areas or two** from 1200 px: an inspector, or the settings inside the phase, between the header and the instructions?
2. **Saving:** explicit "Guardar" with an unsaved-changes indicator, as today, or saving as the teacher types? Autosave would need the conflict handling of #1438 (409 `DESIGN_CHANGED`) on every change.
3. **Reordering:** drag and drop, the menus, or both? Both is proposed; dragging needs a library and keyboard support.
4. **Participant preview** ("Vista previa"): in epic 5, or later?
5. **The side menu** shrinks to icons in the editor below 1600 px. Acceptable, or keep it as on every other page?
6. **Moving a question to another phase:** allowed? It changes the question's phase and, with it, the AI services' context of both phases.
7. **Multiple choice:** which settings (correct answer, shuffling) it needs is for its own epic; the table above is only a placeholder.

## Next steps

- Screenshots and measurements of today's editor in `current/`.
- The decisions of the first review, recorded here and in `wireframes.html`.
- Frames for corrections to a running activity (#1414), whose item editors the new editor should share.
