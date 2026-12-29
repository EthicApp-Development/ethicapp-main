// "Ocultar nombres" as page-level state (#1529, epic #1502). The response
// table, the side panel, the group chat and the Participantes tab name
// participants through useHiddenNames(), so the switch in the responses
// toolbar changes them all at once. The rules live in hiddenNameDisplay.js.
//
// The dashboard page wraps its parts in one HiddenNamesProvider per activity:
//
//     <HiddenNamesProvider store={store}>...</HiddenNamesProvider>
import { createContext, useContext, useMemo, useState } from 'react';
import { usePseudonymNumbers } from '../state/hooks.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { participantDisplayName, rowsByPseudonym } from './hiddenNameDisplay.js';

const HiddenNamesContext = createContext(null);

function shownRows(phase) {
  return Array.isArray(phase?.state) ? phase.state : [];
}

/**
 * Holds whether names are hidden for the activity of `store`. The switch
 * starts off on every load, and again when the store changes; it is never
 * kept. While it is on, the pseudonym numbers are read, and read again when
 * a participant joins (usePseudonymNumbers).
 * @param {{ store: object, children: import('react').ReactNode }} props
 */
export function HiddenNamesProvider({ store, children }) {
  const [hidden, setHidden] = useState({ store: null, value: false });
  const namesHidden = hidden.store === store && hidden.value;
  const numbers = usePseudonymNumbers(store, namesHidden);
  const { t } = useTranslation();

  const value = useMemo(() => {
    // Each phase's rows as they show with hidden names, worked out once per
    // phase data, numbers and language.
    const hiddenRows = new WeakMap();

    return {
      namesHidden,
      setNamesHidden: (next) => setHidden({ store, value: Boolean(next) }),
      numbers,
      displayName: (participant, phase = null) => (
        participantDisplayName(participant, phase, { namesHidden, numbers, translate: t })
      ),
      displayRows: (phase) => {
        if (!namesHidden || !phase) {
          return shownRows(phase);
        }
        if (!hiddenRows.has(phase)) {
          hiddenRows.set(phase, rowsByPseudonym(phase, { numbers, translate: t }));
        }
        return hiddenRows.get(phase);
      }
    };
  }, [store, namesHidden, numbers, t]);

  return <HiddenNamesContext.Provider value={value}>{children}</HiddenNamesContext.Provider>;
}

/**
 * The page's hidden names, inside a HiddenNamesProvider:
 *
 * - `namesHidden` and `setNamesHidden(boolean)`;
 * - `displayName(participant, phase)`: a table row's or a session user's
 *   name as shown in a started phase's data (null outside a phase);
 * - `displayRows(phase)`: a phase's rows as shown, ordered by pseudonym and
 *   named by it while names are hidden, the phase's rows otherwise; the same
 *   array until the phase, the numbers or the language change;
 * - `numbers`: the pseudonym numbers (a Map from student id to number), for
 *   hiddenNameRules.js `hiddenNameUsers`.
 * @returns {{
 *   namesHidden: boolean,
 *   setNamesHidden: (hidden: boolean) => void,
 *   displayName: (participant: object, phase?: object|null) => string,
 *   displayRows: (phase: object|null) => Array<object>,
 *   numbers: Map<number, number>
 * }}
 */
// eslint-disable-next-line react-refresh/only-export-components -- The hook belongs with its provider (#1529 contract).
export function useHiddenNames() {
  const value = useContext(HiddenNamesContext);
  if (!value) {
    throw new Error('useHiddenNames needs a HiddenNamesProvider around it');
  }
  return value;
}
