// React hooks over the teacher realtime client (#1510, epic #1501). Each
// subscription, room and reconnect listener lasts as long as the component
// that declares it; handlers are read through refs, so a new handler on each
// render never resubscribes.
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { getPageTeacherRealtime } from './pageTeacherRealtime.js';
import { TeacherRealtimeContext } from './TeacherRealtimeContext.js';

/** The realtime client: the provided one, or the page's. */
export function useTeacherRealtime() {
  return useContext(TeacherRealtimeContext) ?? getPageTeacherRealtime();
}

function useLatest(value) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}

/**
 * Calls `handler` with each `eventName` event (one of TEACHER_SOCKET_EVENTS)
 * while the component is mounted. No subscription while `eventName` is empty.
 */
export function useTeacherSocketEvent(eventName, handler) {
  const realtime = useTeacherRealtime();
  const handlerRef = useLatest(handler);

  useEffect(() => {
    if (!eventName) {
      return undefined;
    }

    return realtime.subscribe(eventName, (...args) => handlerRef.current?.(...args));
  }, [realtime, eventName, handlerRef]);
}

/**
 * Holds a room (one of TEACHER_ROOMS, a stable object) while the component is
 * mounted and `roomId` is set; it is joined again after each reconnect.
 */
export function useTeacherRoom(room, roomId) {
  const realtime = useTeacherRealtime();

  useEffect(() => {
    if (roomId === null || roomId === undefined || roomId === '') {
      return undefined;
    }

    return realtime.joinRoom(room, roomId);
  }, [realtime, room, roomId]);
}

/**
 * Calls `listener` after each reconnect, once the rooms are joined again, so
 * the component can reload what it may have missed.
 */
export function useTeacherSocketReconnect(listener) {
  const realtime = useTeacherRealtime();
  const listenerRef = useLatest(listener);

  useEffect(() => realtime.onReconnect(() => listenerRef.current?.()), [realtime, listenerRef]);
}

/** `{ status, issue }` of the socket (teacherRealtime.js). */
export function useTeacherConnectionState() {
  const realtime = useTeacherRealtime();
  return useSyncExternalStore(realtime.subscribeConnectionState, realtime.getConnectionState);
}
