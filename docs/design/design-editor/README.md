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
  - I shows a save refused because the design changed elsewhere, at 1366 × 768.
  - J shows the participant preview at phone width, at 1920 × 1080, and K at desktop width, at 1366 × 768.
  - `wireframes.html?frame=A`, and likewise for B to K, renders one frame alone at its real size; `&theme=light` or `&theme=dark` forces a theme.
- `frames/` holds each frame rendered as a PNG (light theme).

- `current/` holds screenshots of today's editor at 1920 × 1080, 1366 × 768 and 1024 × 768 (first screen and whole page). They were taken on the local stack, in es-CL, with the canonical design "Caso Sebastián (Cinco Fases, con servicios mock de IA)": five phases with one semantic differential question each.

## Today's editor

The page is one Bootstrap 3 `.container`, the same fixed width at every viewport. Top to bottom:

1. title, tags, language and associated case;
2. the error summary, "Agregar fase" and "Guardar";
3. the planned duration;
4. one accordion panel per phase. Each panel holds, in this order: the mode, anonymity, chat and duration switches; the grouping method and group size; "Mostrar respuestas de fases anteriores"; the AI services, each with its settings form, and the picker of the questions the agents receive; the instructions; the questions, each with its delete, duplicate and move controls; and a phase mover at the bottom of the panel.

### The problem, measured

Measured with headless Chrome on that design, with every phase open, as the editor loads it:

| Block, top to bottom | Top, in px |
| --- | --- |
| Title "Editar Diseño" | 120 |
| "Título del diseño" | 275 |
| "Caso asociado" | 497 |
| "Resumen de Validaciones" | 655 |
| "Agregar fase", "Guardar diseño" | 778 |
| Fase 1: heading | 865 |
| Fase 1: instructions | 1,216 |
| Fase 1: its question | 1,504 |
| Fase 1: the control that moves the phase | 1,859 |
| Fase 2: heading | 1,901 |
| Fase 5: heading | 5,525 |
| Fase 5: its question | 6,163 |
| End of the page | 6,715 |

The numbers are the same at 1920 and 1366 px wide, because the column does not grow: it is 1,050 px at both, which leaves 626 px of the content area empty at 1920. At 1024 the column is 896 px and the page 6,835 px long.

- **A phase with one question takes about 1,040 px**, and about 350 px of it are settings ("Características", "Duración", "Servicios externos") before the instructions. More questions or an AI service's settings make it longer.
- **"Guardar diseño" is at 778 px**, so it leaves the screen as soon as the teacher scrolls to the first phase; saving after editing phase 5 means scrolling back about 5,500 px.
- **Moving a phase** is a single arrow ("▾") at the bottom right of its open panel, about 1,000 px under its heading.
- **The pole fields have a fixed width**, so a long pole is cut: "Lo ayudo a contestar el exame…" in the first question.
- **AI services are listed by their catalog label and description**, which on the development stack are the mock services' technical ids, in English.

What that costs a teacher:

- **Moving between phases** means scrolling and opening panels. Nothing shows the whole design at once except the closed accordion, which says only "Fase 1", "Fase 2"…
- **Operations are scattered.** Duplicating and deleting a phase are icons in its heading; moving it is a control at the bottom of the open panel, under all its questions; moving a question is a control under the question.
- **Settings and content are mixed.** A phase's settings come before its instructions and questions, so every phase starts with a block of switches, and with an AI service the questions start far down.
- **One item type.** The questions are `sd-item-editor` components: the editor cannot add, show or edit another type. A design holding another type is refused with a notice (#1329).

## Decisions

Taken on 2026-12-28, in the first review:

1. **Layout.** Three areas from 1200 px: the outline ("Estructura") at the left, the selected phase in the middle, the inspector at the right.
2. **Saving.** The editor saves as the teacher types; there is no "Guardar" button. Concurrent edits are rare, but every save carries the design's content revision, and a save refused with 409 `DESIGN_CHANGED` (#1438) stops the saving and asks the teacher to reload (frame I).
3. **Reordering.** Phases and questions reorder both by dragging and from the menus.
4. **Participant preview.** "Vista previa", the participant's view of a phase, is part of epic 5. It opens as a panel over the inspector (frames J and K).
5. **Side menu.** The teacher app's side menu shrinks to icons in the editor.
6. **Questions stay in their phase** for now. Moving a question to another phase is desirable but not a priority, so the editor's model keeps it possible: questions keep their stable keys, and a move is one operation of the model, not a delete followed by an add, so adding the cross-phase move later does not rework the editor.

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

Back to "Diseños", the title, the save state ("Guardando…", "Guardado", or "Sin guardar" after a refused save), the problems counter and "Vista previa". It never scrolls out of view.

### Outline (frames A, D)

- "Datos del diseño" first (frame H): title, description, tags, case and language, with today's lock on the case and language once an activity uses the design.
- One row per phase: its mode, duration, number of questions, an AI mark, and a red mark when it has problems.
- The selected phase lists its questions by code, type and text; a click selects the question.
- Rows reorder by dragging their handle; the "⋯" menu duplicates, moves up, down or to a position, and deletes. Questions reorder the same way, within their phase.

### Phase and questions (frames A, C)

- The phase header names the phase and holds its actions: duplicate, move up, move down, delete.
- Under it, chips summarize the settings (mode and groups, chat and anonymity, duration, previous phases, AI services). A click on a chip opens the phase's settings in the inspector.
- The instructions keep today's Markdown editor, with the checkbox of #1491.
- Questions are cards with a code (Í1, Í2…), a type tag, the text and their own actions: duplicate, delete and "⋯" (move up or down within the phase). The selected card opens its content; the others stay collapsed to one line.
  - Changed on 2027-01-01 (#1639): every card opens by default, on load and when a question is added or copied, so reviewing an existing design takes no clicks. Each card's header folds it to one line and opens it again; the selection still follows a click or the focus inside a card, and folding does not change it.
- "Agregar pregunta" opens a picker of item types. Types not yet available show "Próximamente" and cannot be chosen.

### What goes in the card and what goes in the inspector

The card holds what the participant reads; the inspector holds how the question behaves.

| Item type | In the card | In the inspector |
| --- | --- | --- |
| Diferencial semántico | question, left and right poles, a preview of the scale | points of the scale, justification required, minimum length |
| Lista ordenable | question, the elements, reordered by dragging, added and removed | justification on, of each element or of the whole order, which elements ask for it, minimum length |
| Respuesta abierta | the prompt, with formatting | minimum and maximum length, formatting allowed |
| Opción múltiple (not drawn) | question, the options | one or several answers, a correct answer if any, shuffling |

### Participant preview (frames J, K)

- "Vista previa" in the editor bar opens a panel over the inspector; closing it brings the inspector back. The outline and the phase stay in view and editable.
- The panel shows the selected phase as the student app shows it: the case and phase tabs, the timer, the instructions, the previous phases' responses, the questions with their justification and word counts, "Enviar respuesta" and, in a team phase, "Abrir Chat".
- It follows the editor: it changes as the teacher types, selecting another phase shows that phase, and the selected question is marked and scrolled into view.
- "Teléfono" keeps the panel at the inspector's width with a phone-sized screen; "Escritorio" widens it over part of the phase.
- Nothing is sent. The fields can be filled in to try the rules (scale, word minimum), but "Enviar respuesta" is off. The previous responses and the chat show sample content, marked as such; the chat says where an AI agent would intervene without calling it.
- The preview renders with the student app's own components, from the shared frontend package of #904 epic 1, so the teacher sees what participants get, also for item types added later. Each item type then provides an editor (card and inspector) and a participant view, which the preview reuses.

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
| Move a question | `item-mover` under the question | the card's "⋯" menu and dragging the card, within its phase |
| Edit settings | inline, before the instructions | inspector, "Fase" or "Pregunta" tab |
| See problems | error summary at the top, messages in place | problems counter and list with "Ir" (frame F), marks in the outline, messages in place |
| Save | "Guardar" at the top | automatic, as the teacher types; the editor bar shows the state |
| Planned duration | line above the phases | outline footer, and the design summary (frame H) |

### Problems (frame F)

The problems are today's completeness errors, from the server's stored errors and the client's checks. The counter opens a list grouped by phase; "Ir" selects the phase or question and focuses the field. An incomplete design is saved like any other, as today's "Guardar" saves it: the designs list shows it "Con errores" and it cannot be launched.

### Saving (frame I)

- Every change is saved shortly after the teacher stops typing, and at once for structural changes (adding, duplicating, moving or deleting a phase or a question). One save is in flight at a time, as in today's editor (#1438).
- Duplicating, deleting and moving show a notice with "Deshacer" for a few seconds; "Deshacer" saves the design as it was.
- A save refused with 409 `DESIGN_CHANGED`, because the design was saved meanwhile in another tab or by someone else, stops the saving. The bar says "Sin guardar"; a banner lists the changes that were not saved and offers "Recargar el diseño", which loads the stored version, and "Copiar mis cambios", which puts that list on the clipboard first. The editor is read-only until the reload.
- A failed save for another reason (network, server error) retries, and the bar says so; leaving the page with unsaved changes asks first.

## Open questions

1. **Multiple choice:** which settings it needs (a correct answer, shuffling) is for its own epic; the table above is only a placeholder.
2. **Preview of the case tab:** the case document in the preview, or only the phase? The frames show the tab without opening it.

## Next steps

- Frames for corrections to a running activity (#1414), whose item editors the new editor should share.
