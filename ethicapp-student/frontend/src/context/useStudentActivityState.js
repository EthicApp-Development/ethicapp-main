import { createContext, useContext } from 'react';

// What the activity pages read of the activities' state, given by
// StudentActivityStateProvider (StudentActivityStateContext.jsx). Kept apart
// from the provider so that the provider's module exports only its component
// (React fast refresh).
const defaultStudentActivityStateContext = {
  stateBySession: {},
  loadingBySession: {},
  errorBySession: {},
  loadFullState: async () => null,
  loadCurrentPhaseState: async () => null,
  submitActivityResponse: async () => null
};

export const StudentActivityStateContext = createContext(defaultStudentActivityStateContext);

export function useStudentActivityState() {
  const context = useContext(StudentActivityStateContext);

  if (context === defaultStudentActivityStateContext && import.meta.env?.DEV) {
    console.warn('useStudentActivityState is running without StudentActivityStateProvider. Using fallback context.');
  }

  return context;
}
