# Teacher activity dashboard: layout proposal

Low-fidelity proposal for reorganizing the teacher's activity dashboard in legacy EthicApp (AngularJS, route `#!/activities/:id`, template `ethicapp/frontend/assets/static/views/teacher/activity.view.html`). The goal is to give the students' live responses the most space on screen, keep the activity controls always reachable, and keep everything else accessible without it pushing the responses down.

Files:

- `wireframes.html`: frames drawn at their real viewport size, with the fold marked and numbered notes. A to C show the layout at 1920 × 1080, 1366 × 768 and 1024 × 768; D to F show the response detail in a side panel at the same three sizes; G to K show the results by item type (see below). Open it in a browser; it has no dependencies. `?theme=light` or `?theme=dark` forces a theme.
- `frames/`: each wireframe frame rendered as a PNG (light theme), for viewing without opening the HTML.
- `current/`: screenshots of today's dashboard at 1920 × 1080, 1366 × 768 and 1024 × 768 (first screen and whole page), taken on the local stack from a finished two-phase activity.

## The problem, measured

The page stacks everything in one fixed-width column (Bootstrap 3 `.container`, 1050 px at every viewport width):

| Block, top to bottom | Top, in px |
| --- | --- |
| Tabs Información / Usuarios / Diseño, activity card | 180 |
| Activity controls (next phase, end, reports) | 507 |
| "Progreso de la Actividad", case and phase tabs | 610–660 |
| Phase features, instructions, questions, AI services | 700–1360 |
| **Responses heading** | **1370** |
| **First response row** | **1399** |

Measured with headless Chrome on an activity whose phase has one question; the numbers are the same at 1920, 1366 and 1024 px wide, because the column does not grow. At 1920 × 1080 the first response row is about 320 px under the fold, and more than half of the screen width is empty. Each extra question, a longer instruction or another AI service pushes the responses further down. During a live activity the controls also scroll out of view as soon as the teacher scrolls down to the responses.

## Proposal

### Principles

1. Responses are the main content: they start in the first screen at every supported width.
2. The controls (start next phase, end activity, reports) are always one click away, in a sticky bar.
3. Everything else stays, but as context next to or under the responses, condensed or collapsed, never above them.
4. The page uses the width it has: two columns from 1200 px, one column below.

### Layout from 1200 px: two columns

- **Activity bar, sticky** at the top of the content: name, status, current phase, access code (copy), connected students, and the controls. Once the activity is finished, the controls give way to "Reportes de actividad".
  - The controls keep today's hold-to-confirm: the button must be held for 2.5 s, which prevents starting the next phase by accident.
  - On hover and focus, a tooltip explains it: "Mantén presionado 2,5 s para iniciar la fase siguiente". While held, the button fills from left to right; releasing it early cancels.
- **Left rail**, 320 px at 1920 (260 px at 1366):
  - **Phase navigator** replacing the case and phase tabs: one row per phase with its mode and "answered / participants", the current phase marked and selected by default.
  - Starting the next phase always selects the new phase, as today. Every phase already started stays selectable.
  - **This phase**, condensed: features as chips, instructions clamped to three lines, and the questions numbered Í1, Í2… as the legend of the table columns. At 1366 it starts collapsed to the questions.
  - **AI services and warnings** of the phase (today's external services summary and tutor-mode warnings), one line per service with details on demand; the "service not running" alert moves here.
  - **Activity details**, collapsed: description, design and case links, launch date.
- **Main column**, the rest of the width:
  - tabs **Respuestas** (default), **Caso**, **Diseño**, **Participantes (n)**. Case, design and the connected-users list keep their current components;
  - a toolbar with the phase, its progress, a participant search and an "Ocultar nombres" switch (see below);
  - the response table with a sticky header. A row opens the response detail in a side panel (see below).

In the 1920 × 1080 frame the first response row is at about 290 px, and about 19 rows (responses and group summaries) fit on the first screen; at 1366 × 768, about 11.

### Below 1200 px: one column

- The same sticky bar, on one line: the name truncates, the controls, the code and the connected count stay.
- The phase navigator becomes a row of pills above the main tabs, with the same behaviour: the new phase is selected when it starts, and earlier pills stay clickable.
- The rail cards move under the table as collapsed sections ("Esta fase", "Servicios de IA", "Actividad").
- With the question legend under the table, the Í column headers show their question text on hover and focus.

In the 1024 × 768 frame the first response row is at about 340 px, with about 10 rows on the first screen.

### Response detail in a side panel

Today a row opens a large modal (`sd-individual-response-modal`, `sd-group-response-modal`) with a static backdrop, so the table is hidden until it closes. The group modal lists each question with every member's answer, then the group chat (`teacher-group-chat`), where the teacher writes and replies live. The proposal keeps that content and moves it into a panel next to the table.

**How the panel behaves:**
- It is not modal. The table stays visible and live, and the selected rows are highlighted.
- Clicking another row replaces the panel's content. ‹ › and the ↑ ↓ keys move to the previous or next group or student; Esc or × closes it.
- It is sticky under the activity bar and as tall as the viewport, with its own scroll, so the chat composer never leaves the screen.
- New answers and messages arrive as they do in today's modal, through the existing group chat subscription.
- Starting the next phase closes it. The previous phase's chat closes for the students, and each phase has its own chat, so nothing carries over.

**At each width:**
- **1920 × 1080 (frame D):**
  - the panel is 600 px wide and the table narrows to about 680 px, still with every column and about 19 rows;
  - a group shows its answers and its chat stacked, with a draggable splitter, each about 310 px tall at first;
  - the composer is pinned to the bottom.
- **1366 × 768 (frame E, an anonymous group phase with names hidden):**
  - the rail folds into a 48 px strip of phase dots, so the table keeps about 510 px with every column;
  - the 480 × 600 px panel shows Respuestas and Chat as tabs, because a split would leave too little room for either;
  - a group opens on Respuestas, as a phase without chat does (the frame shows the Chat tab, to show its layout);
  - the Chat tab counts the messages that arrived since it was last viewed;
  - a one-line digest of the group's values sits above the transcript.
- **Below 1200 px (frame F):**
  - a 470 px panel slides over the right part of the table, without a backdrop;
  - the names and the first columns stay visible and clickable.
- **One student (frame F, an earlier individual phase with names hidden):**
  - each question with its scale, its poles and the full justification;
  - in a group phase, a link to that student's group and its chat.

**Implementation:**
- The answers reuse the modals' content as components, and the chat reuses `teacher-group-chat` unchanged. Only the container changes: from `$uibModal` to a panel the dashboard controller opens.
- Ranking designs have no detail modal today; they keep their tables.

### Hiding names

An "Ocultar nombres" switch in the toolbar lets the teacher project the dashboard without exposing students.
- **Where names are replaced:** in the table, the panel, the chat authors and the Participantes tab.
- **What replaces them** depends on the phase. Two schemes coexist, and the dashboard never shows both for the same phase.
  - **The rule: in a phase with groups, the group letter; in a phase without groups, the number.** Whether the phase is anonymous for the students does not change it.
  - **Group letters, in every group phase.**
    - Every group member has a letter within their group (A, B, C…, `teamusers.anon_mask`). `ethicapp/backend/controllers/groups.js` assigns it whenever a phase's groups are created, anonymous or not; the phase's anonymity only decides whether students see the letter or the real name.
    - With names hidden, the dashboard shows that letter, "Integrante B": in the table, the group panel, the chat authors, and the panel of one student in a group phase ("Respuesta de Integrante B · Grupo 2").
    - In an anonymous group phase, it is the same letter the students see. Letters are drawn again for every group phase, so students who meet again in another chat room cannot recognize each other. A number shown next to the letter would let anyone watching the screen match them through the answers, and follow one anonymous identity from room to room.
    - In a group phase that is not anonymous, members already know each other's names. With numbers, a member could match a teammate's number through the answers, and since the number lasts the whole activity, identify that teammate in every phase projected later. With letters, they learn only what they already knew, for that phase and group, and the rest of the class learns nothing.
  - **Numbers, in phases without groups:** "Participante NN" in individual phases and in the Participantes tab.
    - The numbers are drawn in a random order once per activity, so they do not follow the class list or the alphabetical order.
    - They stay the same in every phase. The teacher can still refer to a row aloud.
- **Order of the rows.** While names are hidden, rows are ordered by pseudonym: by letter within each group in a group phase, and by number in an individual phase. Ordering them by real name would give the class list away.
- **Numbers and letters never appear together** for the same phase.
- **What keeps its label:** the teacher's own messages and the AI agents.
- **Default:** the switch always starts off. The teacher turns it on before sharing or projecting the screen.
- **Scope:** display only. It changes no data and does not affect the phase's own anonymity setting for students.
- **Implementation note:** the server assigns each participant's number once and stores it per activity.
  - Each number is drawn at random among the ones still free in a range wider than the class, for example 1–99. So numbers are not consecutive, and they reveal neither the alphabetical order nor who joined late.
  - A student who joins late gets a new number, and nobody else's changes.
  - Deriving the numbers from an ordering instead, such as a keyed hash of the participants, would renumber everyone whenever a student joins late.

### Where today's pieces go

| Today | Proposal |
| --- | --- |
| Page title "Reporte de Actividad" | Activity name in the sticky bar |
| Tabs Información / Usuarios / Diseño | Main tabs Respuestas / Caso / Diseño / Participantes |
| `activity-description` card | Status, code and connected count in the bar; the rest in the collapsed "Actividad" card |
| `activity-controls` panel | Sticky bar |
| "Servicios no disponibles" alert | Rail, AI services card (one column: top of that section) |
| Case and phase tabs | Phase navigator (rail) or pills (one column); case in the Caso tab |
| `phase-description` (features, instructions, questions) | "Esta fase" card |
| External services summary, `tutor-mode-warnings` | "Servicios de IA" card |
| `phase-state` (responses) | Main column, Respuestas tab |
| `connected-users` | Participantes tab, count in the bar |
| `design-item`, `design-viewer` | Diseño tab |

### Implementation notes

- It fits the current stack: a page-level CSS grid (or Bootstrap 3 columns with a fluid container) inside the existing app shell, `position: sticky` for the bar and the table header, and the existing directives and components moved, not rewritten. The design-type templates (`sd-*`, `ranking-*`) keep working as the content of the "Esta fase" card and the Respuestas tab.
- The sticky bar's hold-to-confirm buttons keep their accessible names; the tooltip is also their description (`aria-describedby`).
- Selecting the new phase when it starts is today's behaviour, kept without a switch.

## Results by item type

Proposed on 2026-12-28 for roadmap #904, epic 2 (#1499). Frames G to K of `wireframes.html` draw it.

### Why the table is no longer enough

A phase can now mix item types (roadmap #1294, decision of 2026-12-21): up to three semantic differentials and one each of rankable list, open response and multiple choice, so up to six items. The response table has one column per item.
- **Semantic differential and multiple choice** fit a cell: a point of the scale, or the letter of the chosen option.
- **A rankable list answer** is an order of all its elements. Four elements take a whole cell, and the table cannot show what the class did as a whole: who comes first, and how many gave the same order.
- **An open response** is a text, and a cell holds a few words of it at most.

The dashboard already chooses how to show each item by its type: `ethicapp/frontend/assets/js/helpers/dashboard-item-views.js` is a registry of views (`describe`, `answer`, `groupFigures`, `detailTemplate`), with `UNAVAILABLE_ITEM_VIEW` for a type it cannot show yet, and its header says the React dashboard should reuse it. The proposal extends that registry with panels.

### Version 1, for reference

In version 1 a whole design was of one item type: a phase never mixed semantic differentials and rankings. The dashboard picked one layout for the whole activity from the activity's type (`selectedSes.type`), and the ranking layout lived in `archive/ethicapp-v1` (and in tag `1.0` and branch `ethicapp-v1-gdpr`):
- **Where:** `views/admin.ejs` from line 1278 ("ROLEPLAYING DASHBOARD", activity types `R` and `J`), with the helpers `computePosFreqTable` and `computeIndTable` in `public/js/StagesController.js` lines 760-850; introduced by commit `d6ce81cd`, 2020-06-02.
- **A position grid.** One row per position, one column per element ("actor"), and in each cell how many participants put that element in that position. Each cell was shaded in teal with an opacity of its count over the largest count of the grid (`getFreqColor` in `public/js/admin-ctrl.js`).
- **A table of individual orders.** One row per participant with the element in each position ("Pos 1", "Pos 2"…), a red asterisk where a justification was required and a check where one was given, the participant's jigsaw role and group, and chat counts.
- **"Cantidad Iguales".** Each order was encoded as a number, and each row showed how many participants gave the same order. The table was sorted by that count, then by the order's number, so identical orders sat together. The code also computed each order's Lehmer code, which numbers permutations in lexicographic order, though the sort used a simpler encoding.
- **Other charts.** The selection activity type (`S`) had bar charts (nvd3 `multiBarChart`) of score distributions, and a table of answers by confidence level. The semantic differential layout showed each group's values, mean and range, and coloured the group by its dispersion (`DFColor`).

The current application dropped the ranking dashboard with the rest of the ranking implementation, which returns as the rankable-list item type (#1294, step 11). The proposal keeps both ranking views: the grid becomes the "Posiciones" view, and "Cantidad Iguales" becomes the "Órdenes" view and the "=n" of the table cell.

### Two views of the responses

The Respuestas tab gets a switch in its toolbar: **Por ítem**, the panels (frames G, H, J, K), and **Por participante**, the table of frames A to F (frame I). Both show the same responses and update live. The side panel for one participant or group works from both.

### Panels

- **One panel per item, in the item's order.** The header gives the code (Í1, Í2…), the type, the question (one line, full text on hover), how many answered, "⤢" to expand and "▦" to see the view as a table.
- **Width.** A type declares whether its panel is narrow or wide. Narrow panels (semantic differential, multiple choice) go two to a row; wide ones (rankable list, open response) take the whole row. Below about 900 px of main column, every panel takes the whole row (frames J and K).
- **Expanded.** "⤢" gives one panel the whole main column, and "← Todos los ítems" goes back (frame H).
- **Views as strategies.** A type registers one or more views. The header shows a switch only when the type has more than one that fits, and "Por grupo" only in a phase with groups. A wide panel can show two views side by side (frame H, Posiciones and Órdenes); a narrow one shows one at a time (frame K).
- **Fallback.** A type without a registered view gets a generic panel with the number of answers, as `UNAVAILABLE_ITEM_VIEW` does today.
- **Numbers on every mark.** Colour never carries a value alone, and "▦" shows the same data as a plain table, for screen readers and for copying.

### Views by item type

| Item type | Panel | Views | Table cell | Group row of the table |
| --- | --- | --- | --- | --- |
| Semantic differential | narrow | Distribución: a bar per point with its count, the poles, the mean as a dashed line, and mean, standard deviation, coefficient of variation and justifications under it. Por grupo: each member's value as a dot on the scale and the group mean as a tick, with the coefficient of variation; over 0,5 it is marked. | the value, 📝 when justified (today) | mean and coefficient of variation (today) |
| Multiple choice | narrow | Distribución: a bar per option, in the order of the definition, with count and share; the correct option, when the item has one, is marked, and the footer gives the share of correct answers. Por grupo: a stacked bar per group. | the option's letter, with ✓ or ✗ when the item has a correct option | the most chosen option, or the share of correct answers when the item has a correct option |
| Rankable list | wide | Posiciones: the version 1 grid. Órdenes: the distinct orders and how many gave each. Por grupo: each group's order and its agreement. | the order as short labels, the first one marked, and "=n", the participants with the same order | the group's order by mean position, and how many members gave the most common order |
| Open response | wide | Respuestas: cards with author, word count and time, three lines each, most recent first; expanded, all of them with a search. | the word count and the first words | how many members answered |
| Without a view | narrow | answers out of participants | "no disponible" (today) | none |

Multiple choice has no definition schema yet. Its views assume one answer per participant among listed options, and an optional correct option that the teacher marks in the editor (decision of 2026-12-28), which the multiple choice epic adds to the definition. An item without a correct option, such as an opinion question, shows only the distribution.

### Rankable list

- **Posiciones (frame H).** One row per element and one column per position, transposed from version 1 so element names read as row labels. Each cell holds how many participants put that element in that position.
  - Shading is the cell's share of those who answered. Version 1 shaded by the share of the largest cell, so every cell changed colour when that one grew; with the share of respondents, a colour keeps its meaning as answers arrive.
  - Rows are ordered by mean position, shown at the end of each row. That order is also the "order by mean position" used for groups.
- **Órdenes (frame H).** The distinct orders, most frequent first, with a bar and a count. Orders with the same count follow the lexicographic order of their elements by their position in the definition, as the Lehmer code would number them, so orders that share their first positions sit together. A wide panel lists the five most frequent; expanded, all of them.
- **Selecting an order** lists the participants who gave it, by name or pseudonym when names are hidden. A name opens that participant's response in the side panel, and "Ver en la tabla" switches to Por participante with their rows highlighted (frame I).
- **Por grupo (frame J).** For each group: its order by the mean position of its members, how many members gave the most common order, and how many have not answered yet. Groups whose members disagree come first, as a cue for the teacher to join their chat; a row opens the group in the side panel.
- **Footer.** Distinct orders among those who answered, how many put the most frequent first element first, and the number of possible orders (4 elements, 24 orders; 6 elements, 720).
- **Justifications.** An element can ask for a justification (`elements[].just_required`). The side panel shows them next to the order; the panel itself shows none.

### Selection and the table

- Clicking a bar, an option or an order selects the participants behind it. The selection appears as a chip in the toolbar, "Í1 · orden To › Se › Co › Pr · 4" (frame I).
- In Por participante, the selected rows are highlighted. "Mostrar solo estos" hides the other rows and the group rows; ✕ clears the selection.
- One selection at a time. Selecting something else replaces it, and starting the next phase clears it.

### Group phases

In a team phase every member answers, and the views keep that: Distribución and Posiciones count members. "Por grupo" summarizes each group for the teacher's question during a group phase, which groups agree and which do not. The table keeps today's member rows and group rows.

### Hiding names

Panels show counts and charts, which name nobody. Names appear only in the open response cards and in the list of participants of a selected order, and there "Ocultar nombres" applies its rules: group letters in a phase with groups, numbers in a phase without them.

### Architecture

- **The view registry.** Each entry of `dashboard-item-views.js` gains:
  - `cell(answer)`, the compact cell of the table;
  - `panel`, with its width (`narrow` or `wide`) and its views, each `{ key, label, groups: true|false }`;
  - in React, a component per view, `itemViews/<type>/<View>.jsx`, with the props `{ definition, statistics, selection, onSelect }`.

  The panel container, the switch, "⤢", "▦" and the fallback belong to the dashboard; a view only draws its statistics.
- **Shared statistics.** Each type's statistics become a pure ES module in `ethicapp/common/modules/item-statistics/<type>.js`, read by both the backend item type registry (`responseStatistics`, for reports and the AI context) and the dashboard, as `ethicapp/common/modules/item-type-limits.js` is read by both today.
  - The input is the latest response of each participant and, in a team phase, the groups; the output is the type's aggregate, such as the distribution of a semantic differential or the position counts and distinct orders of a rankable list.
  - The dashboard computes them from the responses it already holds and recomputes them on each live update, so panels and table never disagree. No new endpoint is needed.
  - Each aggregate keeps, for every bar, option or order, the participants behind it, so a selection needs no second computation.
- **The selection** is dashboard state: `{ itemKey, label, participantIds }`, read by the table and cleared at phase change.
- **Drawing.** Bars, grids, dots and lists are plain SVG and CSS; no chart library is needed for these views. The colour of the grid is one sequential scale of the accent colour, with the count printed in each cell.
- **A new item type** adds its definition and response schemas (#1294), its statistics module and its views. It gets the fallback panel until its views exist.

## Decisions

- **2026-10-30: the layout of frames A to C is approved as implementable.** That includes the main tabs Respuestas, Caso, Diseño and Participantes, and the phases above them as a navigator, or as pills in one column, with the current phase marked.
- **2026-10-30: starting the next phase always moves the view to the new phase.** The teacher can still open any phase already started; there is no "follow current phase" switch.
- **2026-10-30: the hold-to-confirm button stays (2.5 s),** with a tooltip that explains it.
- **2026-10-30: the case stays a tab.** No split view of case and responses.
- **2026-10-30: no presentation density for projectors.** Instead, an "Ocultar nombres" switch.
- **2026-10-30: the response detail moves from the modal to a side panel,** as drawn in frames D to F.
- **2026-10-30: a group's panel opens on Respuestas,** as in a phase without chat.
- **2026-10-30: starting the next phase closes the panel.** Chats of successive phases are independent, and the previous one closes for the students, so an unsent message is not kept.
- **2026-10-30: "Ocultar nombres" always starts off.** Pseudonym numbers are random per activity and the rows are ordered by them, so neither follows the class list.
- **2026-10-30: with names hidden, a phase with groups shows the group letters; a phase without groups shows the numbers.** This holds whether the group phase is anonymous for the students or not.
  - The letters are the ones students see in anonymous chats, and they last a single phase.
  - Numbers never appear next to letters. So they cannot link the chat rooms of different group phases, and teammates who know each other's names cannot learn a number that would identify them in later phases.
- **2026-12-28: the view that opens is the teacher's last choice,** kept in the browser. The first time, Por ítem opens in a phase with a rankable list or an open response, and Por participante otherwise.
- **2026-12-28: agreement in a rankable list is the count of identical orders,** as in version 1. No rank agreement coefficient is shown.
- **2026-12-28: a multiple choice item can have a correct option,** marked by the teacher. The Distribución view marks it and gives the share of correct answers, the table cell shows ✓ or ✗, and the group row gives the group's share of correct answers.
- **2026-12-28: AI services in the teacher dashboard,** such as grouping open responses by theme, belong to another roadmap. It extends the external services architecture with the hooks and changes the teacher dashboard needs.

## Out of scope

- Phones: the dashboard is used on laptops and projectors; below 1024 px the one-column layout keeps working but is not optimized.
- The student app, and the responses report and its CSV files.
- A participant's response history (roadmap #1294, decision 4), which has its own epic in the React dashboard.
- AI services that work on the dashboard's data, such as grouping open responses by theme: another roadmap extends the external services architecture for the teacher dashboard (decision of 2026-12-28).
