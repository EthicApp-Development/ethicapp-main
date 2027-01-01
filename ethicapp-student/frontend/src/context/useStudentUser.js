import { createContext, useContext } from 'react';

// The signed-in student's profile, given by StudentUserProvider
// (StudentUserContext.jsx). Kept apart from the provider so that the
// provider's module exports only its component (React fast refresh).
export const StudentUserContext = createContext(null);

export function useStudentUser() {
  const context = useContext(StudentUserContext);

  if (!context) {
    throw new Error('useStudentUser must be used within StudentUserProvider');
  }

  return context;
}
