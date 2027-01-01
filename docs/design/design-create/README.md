# Design create page: layout proposal

Low-fidelity proposal for a new create design page in the React teacher app (#1640, roadmap #904), drawn before it is built. Today's page, `/teacher/designs/new` (`ethicapp/teacher-app/src/designs/create/NewDesignPage.jsx`, built by #1553 in epic #1505), is a plain form that looks older than the rest of the teacher app and differs from the case editor's create page (`cases/editor/`, #1607 and #1608, prototype `docs/design/case-editor/`). The teacher reviews this proposal and decides its open questions below; a follow-up issue then builds the page from the decisions.

Files:

- `wireframes.html` draws the frames at their real viewport size, with the fold marked and numbered notes. It has no dependencies; open it in a browser.
  - A shows the page empty at 1920 × 1080, and B at 1366 × 768.
  - C shows a search for a case, with its results, at 1366 × 768.
  - D shows a chosen case with its preview, another teacher's case in English, at 1366 × 768.
  - E shows the page opened from a case (`?caseId=`), at 1366 × 768.
  - F and G show the notices when the case of `?caseId=` cannot be used: the teacher's own archived case (F), and a case that is not available (G), at 1366 × 768.
  - H shows the problems found before creating, at 1366 × 768.
  - I shows the page at 1024 × 768, with the sidebar as icons.
  - J shows the question when leaving with unsaved changes, at 1366 × 768.
  - `wireframes.html?frame=A`, and likewise for B to J, renders one frame alone at its real size; `&theme=light` or `&theme=dark` forces a theme.
- `frames/` holds each frame rendered as a PNG (light theme), named after its frame: `A-1920x1080-empty.png` to `J-1366x768-unsaved-changes.png`.
- `current/` holds screenshots of today's page, in es-CL, on the local stack, at 1920 × 1080, 1366 × 768 and 1024 × 768, first screen (`-fold`) and whole page (`-full`):
  - `current-empty-*`: the page as it opens;
  - `current-case-chosen-*`: a case chosen through the search, and a title typed;
  - `current-validation-*`: after "Siguiente" with no title;
  - `current-from-case-*`: opened with `?caseId=` of one of the teacher's cases;
  - `current-search-1366x768-fold.png`: the search's result list for "Sebas";
  - `current-from-archived-case-1366x768-*`: opened with `?caseId=` of the teacher's archived case.

How the screenshots were taken: on a Compose stack of `main` at `c15a3dc4`, with headless Google Chrome driven by the Playwright of `e2e/teacher`, signed in as the seeded teacher, with the browser in es-CL and the profile's `preferred_locale` answered as `es_CL`. Three cases were created through `POST /cases` for them: "Sebastián y la prueba filtrada" (private, two authors, two tags, three pages), "Seguridad del paciente en el turno de noche" (public) and "Sesgo en la selección de personal" (archived afterwards with `PATCH /cases/:id/archive`). The seeded "Caso Sebastián" also appears in the search. For `current-validation-*`, Playwright scrolled "Siguiente" into view to click it, as a teacher has to at 1366 × 768 and 1024 × 768; `-fold` is what the teacher sees after the click. No design was created.

## Today's page

One `container-fluid`, at most 960 px wide and centered in the content area: 960 px at 1920 (358 px of margin each side) and at 1366 (81 px), and 924 px at 1024, where the sidebar shows only icons. Top to bottom:

1. the heading "Crear Diseño de Actividad" (`design_create_activity_design`), in title case, with a paintbrush icon;
2. "Volver a la página anterior" (`go_back`), which goes back in the browser's history, or to Diseños without one;
3. "Indicaciones", with two bullets: the case is optional and can be created later (with a link to creating a case), and the design needs a title while tags help find it;
4. "Caso para este diseño": `CaseSearchSelector`, a search field ("Caso asociado") whose results are "Title (first author)", then "No hay caso asociado." or "Caso actual: <the case, as a link> Quitar";
5. "Título y etiquetas": the title (required), `TagSelector` (up to 5 tags) and the language (required), a select of 24 languages that starts on the UI's language;
6. the save failure alert, a rule, and "Siguiente", which sends `POST /designs` and opens the new design in the editor.

`?caseId=` preselects a case (`useCasePreselection.js`, #1019) and removes the parameter from the address without a new history entry. A case the teacher may not use is not chosen, and a line of red text under the field says why (`design_new_from_case_archived`, `design_new_from_case_not_available` or `design_new_from_case_load_failed`). A `POST /designs` refused because the case stopped being available clears the case and says so in the same place (`save_design_case_not_available`).

### The problem, measured

Measured with headless Chrome on the stack above, as the page loads, in page pixels:

| Block, top to bottom | 1920 × 1080 | 1366 × 768 | 1024 × 768 |
| --- | --- | --- | --- |
| Heading | 88 | 88 | 88 |
| "Volver a la página anterior" | 130 | 130 | 128 |
| "Indicaciones" | 177 | 177 | 175 |
| "Caso para este diseño" | 297 | 297 | 295 |
| "Título y etiquetas" | 456 | 456 | 454 |
| Title field | 520 | 520 | 518 |
| Tags | 599 | 599 | 597 |
| Language | 742 | 742 | 740 |
| "Siguiente" | 829 | 829 | 827 |
| End of the page | 1,080 (fits) | 955 | 953 |

A chosen case adds its "Caso actual" line at 403 px and moves what follows 2 px down; the title's message moves what follows 25 px down; the notice of an archived case, at 440 px, moves it 37 px down.

- "Siguiente" is at 829 px, below the fold at 1366 × 768 and at 1024 × 768. The page has four fields, and the teacher still scrolls to create the design.
- "Indicaciones" takes 120 px before the first field, for two bullets that repeat what the fields could say next to them ("se recomienda fuertemente buscar etiquetas semánticas…"). Its "creado" link leaves the form without asking.
- A result of the case search says only "Title (first author)": not the language, whether the case is private or shared, whether it is another teacher's, or whether its PDF is ready. Two cases with similar titles look alike (`current-search-1366x768-fold.png`: "Sebastián y la prueba filtrada" and "Caso Sebastián"). The chosen case then shows twice, in the field and in the "Caso actual" line.
- The language starts on the UI's language whatever the case's language, so an English case in a Spanish session gives a Spanish design unless the teacher notices.
- The notices of `?caseId=` are small red text (`text-danger small`) under the field, the style of an error, for an outcome that asks the teacher to choose another case or go on without one.
- The title's message is the only validation, and focus stays on "Siguiente"; on a page this short the message is in view once the teacher has scrolled to the button.
- "Siguiente" suggests a next step, and it creates the design. From the code: the editor is pushed on top of the create page (`navigate(designEditorTarget(id))`), so Back from the editor returns to an empty create page while the design exists in "Mis diseños", and a second "Siguiente" creates a second design.
- Leaving the page with a case chosen or a title typed does not ask, and nothing of it is saved.
- The look: a title-case heading with an icon and a back button under it, where the case editor and the design editor have a sticky bar with "← Casos" or "← Diseños", the page's title, the state and the actions.

## Proposal

### Principles

1. The page stays short: every field and the create button fit on the first screen at 1366 × 768.
2. It looks and behaves like the case editor's create page: the sticky editor bar, sections as cards, the problem summary, the question before leaving.
3. Choosing a case shows enough of it to be sure it is the right one.
4. The page says what happens after creating, and that every choice here can be changed later in the editor.
5. The pieces React already has are reused.

### Layout

| Viewport | Areas |
| --- | --- |
| From 1200 px (frames A to H, J) | The editor bar, sticky; the form column, 820 px; "Después de crear", 230 px, at its right, where the case editor has its section index. At 1366 they fit next to the full sidebar, as in the case editor. |
| 768 to 1199 px (frame I) | The sidebar shows only icons, as the React shell does; the form takes the content's width; "Después de crear" moves under the form. |

Editor bar: "← Diseños" (the library), the page's title "Crear diseño", the form's state ("Sin guardar" once something changed, "1 problema" after a refused create), "Cancelar" and "Crear diseño". The end of the form repeats "Cancelar" and "Crear diseño".

Sections, in order:

| Section | Holds | Today |
| --- | --- | --- |
| Caso (opcional) | the search, or the chosen case's preview with "Ver caso", "Cambiar caso" and "Quitar"; a help text on what the case is for, with "Crear caso"; the notices of `?caseId=` and of a refused create | "Caso para este diseño" and the first bullet of "Indicaciones" |
| Título, idioma y etiquetas | the title and the language side by side, then the tags (`TagSelector`), each with its help text | "Título y etiquetas" and the second bullet of "Indicaciones" |

"Después de crear": the editor opens, where the teacher adds phases and questions, and the design saves itself there; the case, title, language and tags can be changed in "Datos del diseño"; to start from an existing design, duplicate one of "Mis diseños" or import one of "Compartidos por otros".

The case search: from two characters, as today (`GET /cases/search`: the teacher's own cases and other teachers' public ones, not archived, 20 at most). Each result gives the title with the match in bold, the authors, the language, "Privado" or "Compartido", and "De otro docente" for another teacher's case; the list ends with how many cases matched and "Crear caso". While the field is focused and empty it lists "Tus casos recientes": the teacher's own cases from `GET /cases`, the five changed last (`updatedAt`). The keyboard works as today.

The chosen case's preview: the title, the authors, the language, "Privado" or "Compartido", "De otro docente", the PDF's pages and state with the Cases page's labels ("Listo", "Procesando PDF", "PDF con error"), the tags and the material (videos and documents). For a private case, a line says that sharing the design later will ask to make the case public (`CasePublicationDialog`); for another teacher's case, that it can be used but not edited. `GET /cases/search` and `GET /cases/:id` already return all of it: no server change.

### States

| State | Frame | What the page does |
| --- | --- | --- |
| Empty | A, B | The search, the title, the language on the profile's language, no tags. "Crear diseño" is enabled. |
| Searching | C | The result list under the field, as described above. |
| Case chosen | D | The preview replaces the search. While the teacher has not chosen a language, the language follows the case, with "Tomado del caso, que está en este idioma." |
| From a case (`?caseId=`) | E | The case is loaded and previewed ("Cargando el caso..." meanwhile) and focus goes to the title. "Cancelar" and Back return to the case. |
| Case of `?caseId=` not usable | F, G | Today's texts, in a warning at the top of the case section; an archived case of the teacher's offers "Ver casos archivados", a failed load "Reintentar". |
| Case no longer available on create | G | The same warning with `save_design_case_not_available`; the case is removed. |
| Problems before creating | H | Nothing is created. The problem summary at the top, each problem a link to its field, focus on the summary; the bar counts the problems. The title is the only field that can be missing. |
| Leaving with unsaved changes | J | "¿Salir sin guardar?" with "Quedarme" and "Salir sin guardar", as the case editor; the browser's own question on closing or reloading the tab. A chosen case or any typed text counts; the language's default does not. |
| After creating | | The editor opens in place of the create page in the history (question 8). |

## Open questions

Each question lists its options; the frames draw the recommendation. Questions 1 to 5 come from the issue; 6 to 9 came up while drawing.

1. A create page, or none.
   - (a) A short create page in the case editor's style (the frames).
   - (b) No separate page: "Nuevo diseño" creates a blank design, and the editor asks for the title, language and case, for example by opening on "Datos del diseño".

   Recommendation: (a). The design editor saves by itself, so with (b) every click on "Nuevo diseño" leaves a design in "Mis diseños", also when the teacher changes their mind, as "Diseño sin título" with its problems. The case and the language decide what participants read, and the entry from a case (`?caseId=`) needs a place that shows which case was taken, or why it was refused. The page costs one screen and one click.

2. How the case is chosen.
   - (a) The inline search, as today, with richer results, the recent cases on focus and a preview of the chosen case (frames C and D).
   - (b) A dialog with the case library's filters: "Mis casos" and "Compartidos por otros", the search and the status chips.
   - (c) Cards of the teacher's cases on the page.

   Recommendation: (a). The search already returns what a teacher needs to tell cases apart, so the richer rows and the preview need no server change. The library's status chips ("Listo", "En uso", "Compartido", "PDF con error") serve managing cases and add little to choosing one; a dialog adds a step and a second search to learn. Cards take the page's height and grow with the teacher's cases, pushing the title below the fold. The recent cases cover browsing without typing. If teachers with many cases ask to browse, a "Ver todos los casos" dialog can be added later beside the search.

3. The language a new design starts in.
   - (a) The profile's language, as today.
   - (b) The chosen case's language, while the teacher has not chosen one; the profile's otherwise.

   Recommendation: (b). Participants read the case and the design's questions in the same activity, so a design in another language than its case is the exception. The search returns the case's `languageCode`. A design's language locks once an activity uses it, so a wrong default costs more later. A language the teacher chose by hand stays when the case changes or is removed, and the help text says when the language came from the case.

4. Starting points on this page.
   - (a) Only a new design here, with a pointer to the library's "Duplicar" and "Importar" ("Después de crear").
   - (b) Three starting points on this page: a new design, a copy of one of my designs, a shared design.

   Recommendation: (a). Both already exist in Diseños with their own rules: importing is refused when the shared design's case is no longer public, and the library shows "Importado · Ver copia". A copy keeps its own case and language, so the rest of this page would not apply to it. The pointer keeps both in reach.

5. What replaces "Indicaciones".
   - (a) Help text under each field, and "Después de crear" beside the form (the frames).
   - (b) Nothing.

   Recommendation: (a). That the case is optional, what it is for and that it can change later is not clear from the field alone, and neither is what tags are for. "Después de crear" says what happens next, which today's box does not.

6. The create button's label.
   - (a) "Siguiente", as today.
   - (b) "Crear diseño", in the bar and at the end of the form.

   Recommendation: (b). The button creates the design; "Siguiente" reads as a step of a wizard with nothing saved yet.

7. Leaving with unsaved changes.
   - (a) No question, as today.
   - (b) Ask, as the case editor does (frame J).

   Recommendation: (b). Nothing exists until "Crear diseño", so leaving loses the case and the title without a word.

8. What the history holds after creating.
   - (a) As today: the editor is pushed on top of the create page, and Back from the editor returns to an empty create page.
   - (b) The editor replaces the create page, so Back from the editor returns to where the teacher started (Diseños, or the case).

   Recommendation: (b). With (a), Back and a second click create a second design.

9. A section index.
   - (a) "En esta página", as the case editor.
   - (b) No index; "Después de crear" in its column (the frames).

   Recommendation: (b). The page has two sections and fits on one screen, so an index would list what is already in view.

## What React already has

- `cases/editor/CaseEditorBar.jsx` and its styles (`case-editor.scss`: `.case-editor-bar`, `.case-editor-layout` with the 820 px column and the 230 px one). The component is tied to the case form (`form.mode`, `CaseFormState`, `SectionsMenu`, `casesListTarget`), and the design editor's `EditorBar.jsx` has the same structure: the follow-up can extract a shared bar with slots for the state and the actions, or give the create page its own bar with the same classes.
- `cases/editor/CaseFormState.jsx`, for the bar's state: its keys ("Sin guardar", "n problemas") fit as they are; it reads `form.shownProblems`, `form.dirty` and `form.mode`.
- `cases/editor/ProblemSummary.jsx`, as it is, with problems shaped `{ id, fieldId, labelKey, messageKey }`. Its heading says "antes de guardar" (`case_editor_problems_heading_*`), so it needs a heading key as a prop, or the page passes its own keys.
- `cases/editor/CaseLeaveGuard.jsx`, as it is, once its body key (`case_editor_leave_body`) becomes a prop.
- `cases/editor/SectionIndex.jsx` is not used (question 9).
- `designs/create/CaseSearchSelector.jsx`: its search and keyboard handling stay; the result rows get the richer content, the "Caso actual" line becomes the preview, and the recent cases need `GET /cases`. The design editor's `designData/CaseField.jsx` uses it too (read-only while the editor is), so the change must keep that use working.
- `designs/create/TagSelector.jsx`, as it is.
- `designs/create/useCasePreselection.js` and `cases/model/newDesignFromCase.js`, as they are, for `?caseId=` and its notices.
- `designs/create/newDesignForm.js`: `defaultLanguageCode` gains the case's language (question 3).
- The case library's filters (`cases/library/CasesSearch.jsx`, the status chips of `CasesTabSection.jsx`, `cases/model/casesFilters.js`) are what option (b) of question 2 would reuse; the recommendation does not need them.
- The Cases page's labels for the PDF's state (`cases_status_*`) and the case's visibility (`case_view_chip_private`, `case_view_chip_shared`), and `case_editor_pdf_pages_*`.

## Labels

The frames take es-CL labels from `ethicapp/teacher-app/src/i18n/locales/es_CL.json` where a key exists. Existing keys reused: `design_title_input_label`, `language`, `semantic_tags`, `tag_search_placeholder`, `tag_selector_limit_hint`, `design_title_required_error`, `design_associated_case_label`, `design_associated_case_placeholder`, `designs_create_case_no_results`, `design_new_from_case_loading`, `design_new_from_case_archived`, `design_new_from_case_not_available`, `design_new_from_case_load_failed`, `save_design_case_not_available`, `designs_page_title`, `designs_tab_mine`, `designs_tab_shared`, `design_editor_design_data`, `design_editor_save_state_unsaved`, `design_editor_saving_leave_title`, `design_editor_saving_leave_confirm`, `design_editor_saving_leave_stay`, `case_editor_section_content`, `case_editor_section_optional`, `case_editor_problems_one`, `case_editor_problems_other`, `case_editor_view_case`, `case_editor_pdf_pages_other`, `ethical_cases_new_title`, `cases_status_ready`, `cases_status_processing`, `cases_status_pdf_error`, `case_view_chip_private`, `case_view_chip_shared`, `required_field_note`, `cancel`, `remove`.

These have no key yet; the follow-up adds them in `es_CL` and `en_US`: "Crear diseño" (the title and the button), "Caso" as the section's heading, the case's help text, "Tus casos recientes", the count line of the results, "De otro docente", "Caso elegido", "Elegido desde la vista del caso", "Cambiar caso", the preview's "Etiquetas:" and "Material:" lines, its private case and other teacher's case lines, the two help texts of the language, the longer help text of the tags, "Después de crear" and its three paragraphs, "Ver casos archivados", the problem summary's heading for creating (one and other), and the create page's version of the leave question's body. It also checks which of today's keys become unused (`design_create_activity_design`, `design_new_indications_heading`, `design_new_indication_*`, `design_new_case_section`, `design_associated_case_current`, `design_no_case_associated`).

## Decisions

2027-01-01. The teacher accepted the proposal as drawn: every recommendation above is the decision.

1. A short create page in the case editor's style (option a).
2. The case is chosen with the inline search, with richer results, the recent cases on focus and a preview of the chosen case (option a).
3. A new design starts in the chosen case's language until the teacher picks one; otherwise in the profile's language (option b).
4. Only a new design on this page, with a pointer to the library's "Duplicar" and "Importar" (option a).
5. Help text under each field and "Después de crear" beside the form replace "Indicaciones" (option a).
6. The button reads "Crear diseño", in the bar and at the end of the form (option b).
7. Leaving with unsaved changes asks first, as the case editor does (option b).
8. The editor replaces the create page in the history (option b).
9. No section index (option b).

## Built

2027-01-01. #1644 built the page from these decisions in PR #1646 (`ethicapp/teacher-app/src/designs/create/`). `design_associated_case_current` and `design_no_case_associated` stay: the design editor's case field still reads them. The text above is kept as the proposal was reviewed.
