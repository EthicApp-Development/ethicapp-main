// The page's realtime client: one socket on /teacher, opened by the first
// component that uses it, whose session check goes through the teacher API
// client (so an expired session starts the page's expiry flow).
import { io } from 'socket.io-client';
import { checkTeacherSession } from '../api/teacherApi.js';
import { TEACHER_NAMESPACE, createTeacherRealtime } from './teacherRealtime.js';

let pageRealtime = null;

export function getPageTeacherRealtime() {
  pageRealtime ??= createTeacherRealtime({
    // Same origin, default path and options, as the AngularJS app's socket.
    connect: () => io(TEACHER_NAMESPACE),
    checkSession: checkTeacherSession
  });
  return pageRealtime;
}
