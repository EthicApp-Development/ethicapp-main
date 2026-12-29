# Dashboard state

The data layer of the React activity dashboard (#1526, epic #1502). It loads one activity, follows the events of its session room on the `/teacher` socket, and offers the actions that start the next phase and finish the activity. It has no UI; `/teacher/dev/activity/:id` (development builds only) shows what it holds.

It ports `ActivityStateService` and the loading and event handling of `DashboardController` from the AngularJS dashboard, which this dashboard replaced (12/12 of the epic, #1535). The plain modules the AngularJS dashboard and this one shared moved here with that switch (`activityDashboard.js`, `dashboardDataJoiners.js`, `phaseClockState.js`, `phaseDeadlineNotice.js`, `phaseTransitionSync.js` and `submittedResponses.js` in this folder; others beside the components that use them). The AngularJS helpers that remaining AngularJS pages still use are imported through the `@ethicapp/teacher-helpers` alias (`ethicapp/frontend/assets/js/helpers/`).

## Files

- `activityApi.js`: the endpoints, over the app's API client.
- `activityStore.js`: `createActivityStore`, one store per open activity.
- `selectors.js`: what components read from a store's state.
- `hooks.js`: the React hooks.
- `activityDashboard.js`: the selected phase and tab, one column or two, the phase navigator's rows and pills, the answered counts and the participant search, as plain functions.
- `dashboardDataJoiners.js`: a started phase's table rows from its responses, groups and chat counts.
- `phaseClockState.js`, `phaseDeadlineNotice.js` and `phaseTransitionSync.js`: the phase clock, the last phase's deadline notice, and what the dashboard does with an `onPhaseTransition` event.
- `submittedResponses.js`: the responses with a submitted one merged.

## Using it

The page opens the store and hands it to its parts:

```jsx
const store = useActivityStore(sessionId);
const state = useActivitySnapshot(store);
const startedPhases = useStartedPhases(store);
const { selectedPhaseId, selectedPhase, selectPhase } = useSelectedPhase(store);
useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, (notice) => { /* close the detail panel, ... */ });
```

A started phase's data is `{ descriptor, items, state, chatMessageCount }`, the shape `DashboardController` kept in `dashboardPhaseData`. The helpers of `activityDashboard.js`, `hiddenNameRules.js` and `responseDetail.js` take it as they are.

### Hooks

| Hook | Gives |
| --- | --- |
| `useActivityStore(sessionId)` | The store, loaded and following the session room while mounted. |
| `useActivitySnapshot(store)` | The state snapshot. |
| `useStartedPhases(store)` | Every started phase's data, in the page's language. |
| `usePhaseData(store, phaseId)` | One started phase's data, or null. |
| `useSelectedPhase(store)` | The selected phase: the teacher's choice, else the current phase, else the last started; it moves to each new phase and stays on a restart. |
| `usePseudonymNumbers(store, enabled)` | The pseudonym numbers; read while `enabled`, and again when a participant joins. |
| `useActivityNotice(store, type, handler)` | Calls `handler` with each notice of `type`. |

### Selectors

`selectDescriptor`, `selectDesign` (the descriptor's design snapshot), `selectActivityStatus`, `selectIsFinished`, `selectCurrentPhaseId`, `selectLastPhaseReached`, `selectParticipants`, `selectStudentCount`, `selectPseudonymNumbers`, `selectPhaseClock`, `selectLastPhaseDeadlineNotice`, `selectPhaseGroups` (each row also carries `groupId`, `groupNumber` and `groupLetter`), `selectGroupMessageCount`, `selectPhaseData`, `selectPhaseRows` and `selectStartedPhases`. Those that build objects return the same object while their inputs stay the same.

### Actions

- `startNextPhase()`: one call to `POST /activities/:id/phases/next`, then the activity is read again. It resolves to `{ outcome }` (`NEXT_PHASE_OUTCOMES`): `started`, `moved` (409, such as `PHASE_CHANGED`: the activity was read again and `phaseId` is where it is), `missingCaseInputs` (422, with `refusal`) or `failed`. `started` and `moved` also notify `PHASE_TRANSITION` with `own: true`.
- `finishActivity()`: resolves to `{ ok, data | error }`; the activity is read again once.
- `refreshPhase(phaseId)`: reads a team phase's groups and chat counts again.
- `acceptPhaseClock(clock)` and `refreshClock()`: for the phase timer's "+1 min".
- `followCorrection({ phaseId, phaseNumber, restartedPhaseId })`: reads the activity again after a correction or a restart this dashboard made (11/12, `src/dashboard/corrections/`), without waiting for its socket event, as `ActivityStateService.followCorrection` did. A correction notifies `ITEMS_CORRECTED`; a restart of `restartedPhaseId` also reads the clock and that phase's chat counts, then notifies `PHASE_TRANSITION` with reason `restart` and `own: true` (reason null when the activity moved on meanwhile). The socket event, when it arrives, reads the same again.
- `followPseudonyms()` and `loadPseudonyms()`.
- `resync()` and `reload()`: read everything again.

`state.pending` says whether a phase start or a finish is running.

### Notices

`ACTIVITY_NOTICES`: `phaseTransition`, `itemsCorrected`, `resynced`, `deadlineReached` and `externalServiceInstantiated`, as `ActivityStateService` notified its listeners.

## Behaviour kept from the AngularJS dashboard

- The first read and the reads after a transition, a correction, a finish or a reconnect follow the order `ActivityStateService` used, one at a time.
- This dashboard's own phase start holds the `onPhaseTransition` it causes, and its own finish holds `onActivityFinished`.
- A team phase shows once its groups are read. Its groups and counts are read again after a response, a join (current phase), a chat message (at most every 3 s, and once after the last) and every 10 s without one while the current phase's chat is open.

## Differences

- The rows of a phase are built from scratch on each change, with no `previousState`. An individual phase's rows follow the users list, so their order could differ from the AngularJS table's only after the list is read again on a reconnect, or for a participant who answered and is no longer listed. A team phase's rows are ordered by group and name in both.
- A participant who joins, or a response that arrives, while the activity is being read is applied again on top of what the read returns.
- A team phase whose groups cannot be read again keeps the groups it had.
- Events from other activities, which the teacher's socket may receive, are ignored, `onChatMessage` and `onExternalServiceInstantiated` included.
- The design is the descriptor's snapshot only; `DashboardController` fell back to the listed design.
