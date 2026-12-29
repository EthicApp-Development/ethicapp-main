// The panel's plain functions and its chat endpoints (#1531).
import { describe, expect, it } from 'vitest';
import { createFakeApiClient, createServer } from '../../state/__tests__/activityFixtures.js';
import {
  canUseLiveGroupChat,
  chatAuthorName,
  detailTarget,
  phaseHasChat,
  rowAnswer,
  rowDetailTarget
} from '../detailData.js';
import { createGroupChatApi } from '../groupChatApi.js';
import { itemDetailComponent } from '../itemDetails/itemDetails.js';
import SemanticDifferentialDetail from '../itemDetails/SemanticDifferentialDetail.jsx';
import UnavailableItemDetail from '../itemDetails/UnavailableItemDetail.jsx';

const translate = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);

describe('detailTarget', () => {
  it('opens a participant or a group of a phase, on the answers unless a group asks for its chat', () => {
    expect(detailTarget({ kind: 'participant', id: '4' }, 41, { initialTab: 'chat' }))
      .toEqual({ kind: 'participant', id: 4, phaseId: 41, initialTab: 'answers' });
    expect(detailTarget({ kind: 'group', id: 7 }, 41, { initialTab: 'chat' }))
      .toEqual({ kind: 'group', id: 7, phaseId: 41, initialTab: 'chat' });
    expect(rowDetailTarget({ groupStatistics: true, groupId: 7 }, 41))
      .toEqual({ kind: 'group', id: 7, phaseId: 41, initialTab: 'answers' });
  });

  it('opens nothing without an id, a phase or a known kind', () => {
    expect(detailTarget({ kind: 'group', id: null }, 41)).toBeNull();
    expect(detailTarget({ kind: 'participant', id: 1 }, null)).toBeNull();
    expect(detailTarget({ kind: 'other', id: 1 }, 41)).toBeNull();
  });
});

describe('the chat of a phase', () => {
  const phase = (id, number, phaseKey) => ({ descriptor: { id, number, phaseKey } });

  it('has a chat as its started phase says, or else as its design phase says', () => {
    const state = { phases: [{ id: 41, chat: true }, { id: 40, chat: false }], descriptor: createServer().descriptor };

    expect(phaseHasChat(state, phase(41, 2, 'p2'))).toBe(true);
    expect(phaseHasChat(state, phase(40, 1, 'p1'))).toBe(false);
    expect(phaseHasChat({ ...state, phases: [] }, phase(41, 2, 'p2'))).toBe(true);
    expect(phaseHasChat({ ...state, phases: [] }, phase(43, 1, 'unknown'))).toBe(false);
  });

  it('takes the teacher\'s messages only in the current phase of an activity in progress', () => {
    const descriptor = createServer().descriptor;
    const state = { phases: [{ id: 40, chat: false }, { id: 41, chat: true }], descriptor };

    expect(canUseLiveGroupChat(state, phase(41, 2, 'p2'))).toBe(true);
    expect(canUseLiveGroupChat(state, phase(40, 1, 'p1'))).toBe(false);
    expect(canUseLiveGroupChat({ ...state, descriptor: { ...descriptor, status: 'finished' } }, phase(41, 2, 'p2')))
      .toBe(false);
  });
});

describe('chatAuthorName', () => {
  const memberNames = new Map([[1, 'Ana']]);
  const options = { memberNames, teacherLabel: 'Profesor', translate };

  it('names the teacher by the label, an agent by its name and a participant as the table does', () => {
    const names = (namesHidden) => [
      { authorRole: 'P', uid: 99, authorName: 'Docente 650' },
      { authorRole: 'external_service', uid: null, authorName: 'Agente' },
      { authorRole: 'A', uid: 1, authorName: 'Ana Rojas' },
      { authorRole: 'A', uid: 5, authorName: 'Eva' }
    ].map((message) => chatAuthorName(message, { ...options, namesHidden }));

    expect(names(false)).toEqual(['Profesor', 'Agente', 'Ana', 'Eva']);
    // While hidden, a participant the group does not list is never named.
    expect(names(true)).toEqual(['Profesor', 'Agente', 'Ana', 'dashboard_hidden_name_pending']);
  });
});

describe('rowAnswer', () => {
  it('reads an item\'s value and comment from a participant\'s row', () => {
    const row = { userId: 1, userName: 'Ana', r1: 3, commentR1: 'Porque', r2: '' };

    expect(rowAnswer(row, { number: 1 })).toEqual({ key: 1, name: 'Ana', value: 3, comment: 'Porque' });
    expect(rowAnswer(row, { number: 2 })).toEqual({ key: 1, name: 'Ana', value: null, comment: null });
  });
});

describe('itemDetailComponent', () => {
  it('gives each type its detail, and the fallback to a type it cannot show', () => {
    expect(itemDetailComponent({ itemType: 'semantic-differential', available: true })).toBe(SemanticDifferentialDetail);
    expect(itemDetailComponent({ itemType: 'rankable-list', available: false })).toBe(UnavailableItemDetail);
    expect(itemDetailComponent({ itemType: 'toString', available: true })).toBe(UnavailableItemDetail);
  });
});

describe('createGroupChatApi', () => {
  it('reads a room\'s messages, names the group\'s room and posts plain text', async () => {
    const client = createFakeApiClient(createServer());
    client.handlers['GET /chat_rooms/88/messages'] = () => ({
      chat_messages: [
        { id: 1, uid: 2, author_role: 'A', content: ' Hola ', parent_id: null },
        { id: 2, uid: 2, author_role: 'A', content: '   ' }
      ]
    });
    client.handlers['GET /groups/7/responses?phase_id=41'] = () => ({ responses: [], chatRoomId: 88 });
    client.handlers['POST /chat_rooms/88/messages'] = (body) => ({
      status: 'ok',
      chat_message: { id: 3, uid: 99, author_role: 'P', content: body.content, content_type: body.content_type }
    });
    const api = createGroupChatApi(client);

    expect((await api.messages(88)).map((message) => [message.id, message.content])).toEqual([[1, 'Hola']]);
    expect(await api.chatRoomId(7, 41)).toBe(88);
    const sent = await api.send({ chatRoomId: 88, content: 'Buen punto', parentId: 1 });
    expect(sent).toMatchObject({ id: 3, authorRole: 'P', content: 'Buen punto', contentType: 'text/plain' });
  });
});
