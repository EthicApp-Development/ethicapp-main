# Case editor: layout proposal

Low-fidelity proposal for the case create and edit pages that epic #1504 builds in React (#1603). Sub-issue 07 (#1607) builds the form's sections and sub-issue 08 (#1608) the two pages, following the decisions taken here. They replace today's AngularJS forms: routes `#!/cases/new` and `#!/cases/:id/edit`, templates `ethicapp/frontend/assets/static/views/teacher/cases.new.html` and `cases.edit.html`, `CasesController` and the `case-form-editor` component.

The case keeps what it holds today (epic #1504, decision of 2026-12-30): its text is its PDF, with YouTube videos and Google documents as its material. There is no rich text body.

Files:

- `wireframes.html` draws the frames at their real viewport size, with the fold marked and numbered notes. It has no dependencies; open it in a browser.
  - A shows the create page at 1920 × 1080, and B at 1366 × 768 with a PDF chosen.
  - C shows the whole edit page at 1366 × 768.
  - D shows the edit page of a case an activity has used, at 1366 × 768.
  - E shows a video being added, and F a Google document, at 1366 × 768.
  - G shows the problems found before saving, at 1366 × 768.
  - H shows a public case being made private, with the designs that become private, and I the publication notice of a case made public, at 1366 × 768.
  - J shows the edit page at 1024 × 768, with the sidebar as icons and a PDF still being processed.
  - K shows the question when leaving with unsaved changes, at 1366 × 768.
  - `wireframes.html?frame=A`, and likewise for B to K, renders one frame alone at its real size; `&theme=light` or `&theme=dark` forces a theme.
- `frames/` holds each frame rendered as a PNG (light theme), named after its frame: `A-1920x1080-create.png` to `K-1366x768-unsaved-changes.png`.
- `current/` holds screenshots of today's forms, in es-CL, on the local stack:
  - `current-create-*` and `current-edit-*` at 1920 × 1080, 1366 × 768 and 1024 × 768, first screen (`-fold`) and whole page (`-full`). The edit form shows a case with a three-page PDF, two YouTube videos, one Google document, two tags and two authors.
  - `current-locked-1366x768-*`: the edit form of a case an activity has used.
  - `current-create-1366x768-validation-*`: the create form after "Guardar" with nothing filled in and "Analizar este caso con herramientas de IA" on; `-fold` is what the teacher sees, `-full` the whole page.
  - `current-edit-1366x768-video-preview.png`: the videos section with a video preview open.

How the screenshots were taken: the stack could not reach YouTube or Google (`POST /cases` with videos answered 503 `CASE_VIDEOS_UNAVAILABLE`), so the videos and the document were written to `ethical_case_videos` and `ethical_case_documents` with SQL, and the browser answered their metadata (titles, durations, channels, the document's name and modification time) and the video preview with `page.route` fixtures. The YouTube ids are the two the test suites use; their titles in the screenshots are fictional. The stack's mock AI Additions service offers one case-scoped service, "Análisis de prueba", so the analysis options are captured live; the frames draw two production services with illustrative names instead.

## Today's form

Both pages are one Bootstrap 3 `.container` holding the title ("Crear caso" or "Editar caso"), "Volver a la página anterior" and the `case-form-editor` component. The form is 1,020 px wide at 1920 and at 1366, and 866 px at 1024; most fields are about 420 px wide inside it. Top to bottom:

1. on a case an activity has used, the lock notice;
2. "Título y etiquetas": the title and `tag-selector` (up to 5 tags);
3. "Autores": one `case-author-editor` panel per author (first name, last name, email), the first with "Yo soy el primer autor", which fills it from the profile and makes it read-only, and "Agregar autor";
4. "Idioma y visibilidad": the language, the visibility and the help text on what making a case public means;
5. "Derechos y licencia" (`case-rights-editor`): rights status, license, attribution, license notes, and the permission statement or commercial source the status asks for;
6. "PDF del caso": the browser's file input, required on creation; on edit, an "Archivo actual" link above it;
7. "Videos": the checkbox "El caso incluye videos", the list with ↑, ↓ and remove, the YouTube URL, "Agregar", the preview with "Agregar al caso" and "Descartar" (`helpers/case-videos-form.js`, up to 50);
8. "Documentos anexos" (`case-attached-documents-editor`): the same pattern for Google Docs, Sheets, Slides and Drive files (up to 20);
9. on creation only, "Análisis con IA" (`case-analysis-options`): a switch, then the case-scoped services to run;
10. "Guardar" or "Guardar Cambios", and "Cancelar".

Saving sends one multipart request with the PDF (`POST /cases`, `PATCH /cases/:id`). A save that makes the case public asks first with the publication notice (#939); a save that makes it private reports, in a notice after saving, the public designs it made private and how many designs of other teachers keep the case (#934, #939). After creating, the page goes to the cases list; after editing, it stays.

### The problem, measured

Measured with headless Chrome on the case described above, as each form loads it, in page pixels:

| Block, top to bottom | Edit | Create | Locked |
| --- | --- | --- | --- |
| Title | 120 | 120 | 120 |
| Lock notice | | | 211 |
| "Título y etiquetas" | 211 | 213 | 283 |
| "Autores" | 486 | 462 | 491 |
| "Idioma y visibilidad" | 939 | 749 | 904 |
| "Derechos y licencia" | 1,223 | 1,033 | 1,188 |
| "PDF del caso" | 1,610 | 1,420 | 1,610 |
| "Videos" | 1,765 | 1,545 | 1,765 |
| "Documentos anexos" | 2,264 | 1,636 | 2,041 |
| "Análisis con IA" | | 1,727 | |
| "Guardar" / "Guardar Cambios" | 2,578 | 1,873 | 2,216 |
| End of the page | 2,712 | 2,007 | 2,367 |

The numbers are the same at 1920, 1366 and 1024 px wide, because the form does not grow: at 1920 it leaves 656 px of the content area empty.

- **The save is at 2,578 px on the edit page**, more than three screens down at 1366 × 768. Changing the title means scrolling to the end and back.
- **The PDF, the case's text, is the sixth section**, at 1,610 px, after the authors and the rights. On edit it is a link, "Archivo actual", without the file's name, its pages or whether its page images are ready.
- **The material comes last**: the videos start at 1,765 px and the documents at 2,264 px. Each list sits behind a checkbox ("El caso incluye videos"); unchecking it with videos in the list asks, with the browser's `confirm`, to remove them all.
- **Validation leaves the teacher at the bottom.** "Guardar" with an empty create form keeps the page where it was (scrolled to 1,481 px at 1366 × 768): the PDF and analysis messages are in view, the title's and the three author fields' messages are not, and nothing says there are more (`current-create-1366x768-validation-fold.png`).
- **The locked form locks everything.** On a case an activity has used, every field is disabled or read-only, visibility and rights included, and "Guardar Cambios" is disabled. Epic #1008 decided on 2026-11-02 that the lock covers only the content and the deletion; the server already lets the sharing change through `PATCH /cases/:id/sharing`, which the case publication dialog of Diseños uses, while `PATCH /cases/:id` refuses any change to a locked case.
- **Small things:** the file input's "Choose File" and "No file chosen" come from the browser, in English, on an es-CL page. The email label is "Correo:", with a colon (key `email`). "Guardar Cambios" has a capital C. The first author, filled from the profile, still has "Quitar autor" when there are two authors. Leaving with unsaved changes does not ask.

## Proposal

### Principles

1. The save is always in view, and so is what is wrong before saving.
2. The case's content comes first: its title, its PDF and its material, then who wrote it and how it is shared.
3. Every section stays on one page: the teacher scrolls or jumps, never switches tabs to find a field or an error.
4. A locked case shows what cannot change as text, and leaves what can change editable.
5. The pieces React already has are reused: `TagSelector`, `CaseRightsFields`, `CasePublicationDialog`'s notice, the design editor's `LeaveGuard`.

### Layout

| Viewport | Areas |
| --- | --- |
| From 1200 px (frames A to I, K) | The editor bar, sticky; the form column, 820 px; the section index, 230 px, sticky at its right. At 1366 they fit next to the full sidebar. |
| 768 to 1199 px (frame J) | The sidebar shows only icons, as the React shell does; the form takes the content's width; the index becomes a "Secciones" menu in the bar. |

**Editor bar.** "← Casos", the page's title ("Crear caso", or the case's title on edit), the form's state ("Sin guardar" once something changed, "n problemas" after a refused save), "Ver caso" on edit, "Cancelar" and "Guardar" or "Guardar Cambios". The end of the form repeats "Cancelar" and the save.

**Section index ("En esta página").** One link per section, which scrolls to it and focuses its heading. The section in view is marked. A required section shows ✓ once complete, a section with problems shows how many, a locked section shows 🔒, and "Análisis con IA" says "opcional".

### Sections, in order

| Section | Holds | Today |
| --- | --- | --- |
| Título, idioma y etiquetas | title, language, tags (`TagSelector`) | "Título y etiquetas", plus the language from "Idioma y visibilidad" |
| PDF del caso | creation: a drop zone with its limits (PDF, 5 MB); after choosing, the file's name and size, "Cambiar archivo", "Quitar". Edit: the file, its pages, the render state, the first pages, "Abrir PDF", "Reemplazar PDF" | the file input, "Archivo actual" |
| Videos | the list (handle, position, title, source, duration, channel, ↑ ↓, remove), the URL, "Agregar", the preview | the same, behind "El caso incluye videos" |
| Documentos anexos | the same pattern for Google documents | the same, behind "El caso incluye documentos anexos" |
| Autores | one row per author: first name, last name, email, remove; "Autor principal" and "Yo soy el primer autor" on the first | one panel per author |
| Visibilidad, derechos y licencia | visibility with its help text, then `CaseRightsFields` | "Idioma y visibilidad" and "Derechos y licencia" |
| Análisis con IA | creation only: the switch, the services, the data notice. Edit: one line pointing to the case view | creation only |

**The PDF's render state** uses the Cases page's labels: "Listo", "Procesando PDF" (participants see the PDF meanwhile) and "PDF con error". It comes from `documentProcessing` of `GET /cases/:id`, refreshed while pending as the case view does. A replaced PDF is rendered again after saving.

**Reordering.** Videos and documents reorder by dragging the handle and with ↑ ↓, which keep today's focus handling and screen reader announcements.

### States

| State | Frame | What the page does |
| --- | --- | --- |
| Problems before saving | G | Nothing is saved. A summary at the top lists each problem as a link to its field, focus moves to it, the bar counts the problems and the index marks their sections. Each field keeps today's message. |
| Locked by an activity | D | The notice says what is locked and what is not, with "Duplicar para editar" and a link to the editable section. Content, material and authors show as text. Visibility, rights and license stay editable; the save sends only them, through `PATCH /cases/:id/sharing`. |
| Making a public case private | H | Before saving, a warning lists the public designs that will become private (`publicDesigns` of `GET /cases/:id`). After saving, today's notice. |
| Making a case public | I | Today's publication notice (#939), on creation and on edit. "Cancelar" saves nothing. |
| Leaving with unsaved changes | K | The design editor's question, "¿Salir sin guardar?", with "Quedarme" and "Salir sin guardar"; the browser's own question on closing or reloading the tab. |
| After saving | | Creation goes to the new case's view, where its pages and analyses appear (#1608). Edit stays, with "Caso actualizado". |

### What React already has

- `designs/create/TagSelector.jsx`, for the tags. Its limit, `MAX_DESIGN_TAGS`, is 5, the same as the cases'.
- `designs/share/CaseRightsFields.jsx` and `caseSharingForm.js`, for the rights and the license, as they are.
- `designs/share/CasePublicationDialog.jsx`: its notice texts (`case_publication_notice_*`) and its `ModalDialog` for frame I. The dialog itself asks for the rights too, which the form already shows, so the form uses a plain confirmation with the same texts.
- `designs/editor/saving/LeaveGuard.jsx` and its keys (`design_editor_saving_leave_*`) for frame K.
- `@ethicapp/teacher-helpers/case-videos-form` and the other case helpers, until sub-issue 09 moves them.

### Labels

The frames take es-CL labels from `ethicapp/frontend/assets/locales/es_CL.json` where a key exists. These have no key yet, and sub-issues 07 and 08 add them in `es_CL` and `en_US`: "Título, idioma y etiquetas", "Visibilidad, derechos y licencia", "En esta página", "Secciones", "Sin cambios", "n problemas", the drop zone's two lines, "Cambiar archivo", "se sube al guardar el caso", "n de 50" and "n de 20", the lock notice and "Ir a visibilidad, derechos y licencia", the error summary's heading, the warning of frame H, the analysis line of the edit page, and the case's version of `design_editor_saving_leave_body`. Existing keys reused: `cases_action_duplicate_to_edit`, `cases_action_replace_pdf`, `case_view_open_pdf`, `cases_status_ready`, `cases_status_processing`, `cases_status_pdf_error`, `design_editor_save_state_unsaved`, `design_editor_saving_leave_*`, `case_publication_notice_*`.

## Open questions

Each question lists its options; the frames draw the recommendation.

1. **One page or separate panes.**
   - (a) One long page, as today.
   - (b) One page with sections and a sticky index that jumps to them.
   - (c) Sections reached from a side index, one at a time, as tabs.
   - (d) A step-by-step wizard.

   Recommendation: (b). Every field and every problem stays on one page, and the index gives the overview a long page lacks. Tabs and steps hide problems in sections the teacher is not looking at, and an edit usually touches one field.

2. **The order of the sections.**
   - (a) Today's order.
   - (b) Content first: title, language and tags; PDF; videos; documents; authors; visibility, rights and license; analyses.

   Recommendation: (b). The PDF moves from sixth to second, and the language joins the title, since it describes the content.

3. **Where the PDF and its rendering state go.**
   - (a) As today: a file input after the rights, and "Archivo actual" on edit.
   - (b) The second section: on creation a drop zone; on edit the file's name and pages, the render state ("Listo", "Procesando PDF", "PDF con error"), the first pages, "Abrir PDF" and "Reemplazar PDF".

   Recommendation: (b).

4. **Where "Guardar" sits on a long page.**
   - (a) At the end only, as today.
   - (b) In a sticky editor bar, repeated at the end of the form.
   - (c) In a sticky bar at the bottom of the viewport.
   - (d) No button: saving as the teacher types, like the design editor.

   Recommendation: (b), like the design editor's bar. Not (d): a case save uploads a PDF, may ask the publication notice first and may make designs private, so it stays an explicit action.

5. **Whether the analysis options stay on creation only.**
   - (a) Creation only, with a line on the edit page pointing to the case view, where analyses are added and removed (#1039, #1040).
   - (b) Also on the edit page, for analyses not yet chosen.
   - (c) Only on the case view, also for a new case.

   Recommendation: (a). It keeps one place to manage the analyses of an existing case.

6. **The "El caso incluye videos" and "El caso incluye documentos anexos" checkboxes.**
   - (a) Keep them, with the confirmation to remove everything.
   - (b) Drop them: each section shows its list, empty or not, and the field to add.

   Recommendation: (b). The checkbox adds a step before adding the first video and a confirmation that removing items one by one does not need.

7. **What the locked form saves.** Epic #1008 decided that a case in use keeps its visibility, rights and license editable.
   - (a) The form sends only those fields to `PATCH /cases/:id/sharing`, which exists.
   - (b) `PATCH /cases/:id` accepts the sharing fields alone on a locked case.

   Recommendation: (a): no server change.

8. **Warning before a case becomes private.**
   - (a) After saving only, as today.
   - (b) Also before saving, listing the public designs that will become private (frame H).

   Recommendation: (b). The data is already in `GET /cases/:id`.

9. **Leaving with unsaved changes.**
   - (a) No question, as today.
   - (b) Ask, as the design editor does (frame K).

   Recommendation: (b).

10. **Where creating a case lands.**
    - (a) The cases list, as today.
    - (b) The new case's view.

    Recommendation: (b), as #1608 proposes: the teacher sees the pages being processed and the analyses they chose.

## Decisions

Taken on 2026-12-31 and recorded in epic #1504's Decisions. Sub-issue 07 (#1607) and sub-issue 08 (#1608) follow them.

- Question 1: one page with sections and a sticky index (b).
- Question 2: the sections put the content first, in the order title, language and tags; PDF; videos; documents; authors; visibility, rights and license; analyses (b).
- Question 3: the PDF is the second section, with a drop zone on creation and the file, its render state and its first pages on edit (b).
- Question 4: "Guardar" sits in a sticky editor bar and is repeated at the end of the form, with no autosave (b).
- Question 5: the analysis options stay on creation only, and the edit page points to the case view (a).
- Question 7: a locked case saves only its visibility, rights and license, through `PATCH /cases/:id/sharing` (a).
- Question 8: a save that makes the case private warns before saving and lists the public designs that will become private (b).
- Question 9: leaving with unsaved changes asks first, as the design editor does (b).
- Question 10: creating a case lands on the new case's view (b).

Still open, to settle before the sub-issue that needs it:

- Question 6, the videos and documents checkboxes. Needed by sub-issue 07. The frames draw the recommendation (b).
- Where an edit lands after saving. The "After saving" state above stays on the form with "Caso actualizado"; sub-issue 08 proposed the case view. Needed by sub-issue 08.
