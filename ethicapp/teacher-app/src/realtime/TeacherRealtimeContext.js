import { createContext } from 'react';

// The realtime client the hooks use: the page's (pageTeacherRealtime.js)
// outside a provider; tests provide a client over a fake socket.
export const TeacherRealtimeContext = createContext(null);
