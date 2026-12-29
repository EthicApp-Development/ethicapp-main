import { useCallback, useEffect, useState } from 'react';
import { isApiError } from '../api/apiError.js';
import SessionExpiredNotice from '../api/SessionExpiredNotice.jsx';
import { teacherApi } from '../api/teacherApi.js';
import {
  useTeacherConnectionState,
  useTeacherRealtime,
  useTeacherRoom,
  useTeacherSocketEvent,
  useTeacherSocketReconnect
} from '../realtime/hooks.js';
import { TEACHER_ROOMS, TEACHER_SOCKET_EVENTS } from '../realtime/teacherSocketEvents.js';

// A development-only page (#1510): /teacher/dev/realtime, registered only
// when import.meta.env.DEV, so it is not in the production build. It shows
// the /teacher socket's state and the last events it received, and calls the
// API client, so that the realtime client, the API client and the session
// expiry can be checked on the Compose stack. Its text is English and not
// translated because it never ships.

const MAX_EVENTS = 50;

const STATUS_BADGES = {
  connecting: 'text-bg-secondary',
  connected: 'text-bg-success',
  disconnected: 'text-bg-danger'
};

function describeError(error) {
  if (isApiError(error)) {
    return `ApiError kind=${error.kind} status=${error.status ?? '-'} code=${error.code ?? '-'} ` +
      `requestId=${error.requestId ?? '-'}: ${error.message}`;
  }
  return String(error);
}

// The session check: GET /users/profile through the API client, which
// starts the expiry flow when the session expired.
async function describeProfile() {
  try {
    const profile = await teacherApi.get('/users/profile');
    const user = profile?.data ?? {};
    return `GET /users/profile: ${user.name ?? '?'} (id ${user.id ?? '?'}, role ${user.role ?? '?'})`;
  } catch (error) {
    return `GET /users/profile failed: ${describeError(error)}`;
  }
}

function HeldRoom({ room, roomId, onLeave }) {
  useTeacherRoom(room, roomId);

  return (
    <li className="list-group-item d-flex align-items-center gap-2">
      <code>{room.join} {roomId}</code>
      <button type="button" className="btn btn-outline-secondary btn-sm ms-auto" onClick={onLeave}>
        Leave
      </button>
    </li>
  );
}

function RoomForm({ label, onJoin }) {
  const [value, setValue] = useState('');

  const submit = (event) => {
    event.preventDefault();
    const id = Number(value);
    if (Number.isInteger(id) && id > 0) {
      onJoin(id);
      setValue('');
    }
  };

  return (
    <form className="input-group input-group-sm mb-2" onSubmit={submit}>
      <span className="input-group-text">{label}</span>
      <input
        className="form-control"
        inputMode="numeric"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-label={label}
      />
      <button type="submit" className="btn btn-outline-primary">Join</button>
    </form>
  );
}

export default function RealtimeDevPage() {
  const realtime = useTeacherRealtime();
  const { status, issue } = useTeacherConnectionState();
  const [events, setEvents] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [joinedCount, setJoinedCount] = useState(0);
  const [sessionCheck, setSessionCheck] = useState('Checking...');

  const record = useCallback((name, payload) => {
    setEvents((previous) => [
      { at: new Date().toISOString(), name, payload: JSON.stringify(payload) },
      ...previous
    ].slice(0, MAX_EVENTS));
  }, []);

  useEffect(() => realtime.subscribeAny((name, payload) => record(name, payload)), [realtime, record]);
  useTeacherSocketEvent(TEACHER_SOCKET_EVENTS.STUDENT_JOINED, () => setJoinedCount((count) => count + 1));
  useTeacherSocketReconnect(() => record('(reconnected: rooms joined again)', null));

  useEffect(() => {
    let active = true;
    describeProfile().then((message) => {
      if (active) setSessionCheck(message);
    });
    return () => {
      active = false;
    };
  }, []);

  const checkSession = () => {
    setSessionCheck('Checking...');
    describeProfile().then(setSessionCheck);
  };

  const join = (room) => (roomId) => {
    setRooms((previous) => (
      previous.some((entry) => entry.room === room && entry.roomId === roomId)
        ? previous
        : [...previous, { room, roomId }]
    ));
  };

  const leave = (room, roomId) => {
    setRooms((previous) => previous.filter((entry) => !(entry.room === room && entry.roomId === roomId)));
  };

  return (
    <main className="container py-4">
      <SessionExpiredNotice />
      <h1 className="h4">Realtime test page</h1>
      <p className="text-body-secondary small">
        Development only. Join an activity&apos;s session room, then act on that activity (a participant
        joins it, the dashboard starts a phase or adds a minute) and watch the events arrive.
      </p>

      <section className="mb-4">
        <h2 className="h6">Connection</h2>
        <p className="mb-1">
          Socket <code>/teacher</code>:{' '}
          <span className={`badge ${STATUS_BADGES[status] ?? 'text-bg-secondary'}`} data-testid="connection-status">
            {status}
          </span>
        </p>
        <p className="mb-1 small">
          Issue: {issue ? <code>{issue.kind} (request {issue.requestId ?? '-'})</code> : 'none'}
        </p>
        <p className="mb-1 small">
          Session check: <span>{sessionCheck}</span>{' '}
          <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={checkSession}>
            Check again
          </button>
        </p>
      </section>

      <section className="mb-4">
        <h2 className="h6">Rooms</h2>
        <div className="row">
          <div className="col-md-6">
            <RoomForm label="Session id" onJoin={join(TEACHER_ROOMS.SESSION)} />
          </div>
          <div className="col-md-6">
            <RoomForm label="Group id" onJoin={join(TEACHER_ROOMS.GROUP_CHAT)} />
          </div>
        </div>
        <ul className="list-group">
          {rooms.map(({ room, roomId }) => (
            <HeldRoom
              key={`${room.join}:${roomId}`}
              room={room}
              roomId={roomId}
              onLeave={() => leave(room, roomId)}
            />
          ))}
        </ul>
      </section>

      <section>
        <h2 className="h6">
          Last events <span className="text-body-secondary small">(participants joined: {joinedCount})</span>
        </h2>
        {events.length === 0 ? (
          <p className="small text-body-secondary">No event received yet.</p>
        ) : (
          <table className="table table-sm small">
            <thead>
              <tr>
                <th scope="col">Received</th>
                <th scope="col">Event</th>
                <th scope="col">Payload</th>
              </tr>
            </thead>
            <tbody>
              {events.map(({ at, name, payload }, index) => (
                <tr key={`${at}-${index}`}>
                  <td className="text-nowrap">{at}</td>
                  <td><code>{name}</code></td>
                  <td><code className="text-break">{payload}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
