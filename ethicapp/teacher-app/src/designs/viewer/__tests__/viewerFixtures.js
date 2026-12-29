// Designs as GET /designs lists them, for the design viewer's tests (#1554).

export const ITEM_KEYS = Object.freeze({
  first: '11111111-1111-4111-8111-111111111111',
  second: '22222222-2222-4222-8222-222222222222'
});

function sd(key, text, poles = ['Siempre', 'Nunca']) {
  return {
    key,
    type: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    definition: { q_text: text, l_pole: poles[0], r_pole: poles[1], points: 7, just_required: false }
  };
}

/** A complete two-phase document; the first phase enables an AI service. */
export function designDocument(title = 'Decir la verdad') {
  return {
    schemaVersion: 'ethicapp-design/v2',
    title,
    phases: [
      {
        key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        mode: 'individual',
        durationMinutes: 15,
        instructions: 'Lee el caso y responde solo.',
        instructionsContentType: 'text/markdown',
        externalServices: {
          enabledServiceIds: ['mock-ai-response-review'],
          configurations: {}
        },
        items: [sd(ITEM_KEYS.first, '¿Dirías la verdad?')]
      },
      {
        key: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        mode: 'team',
        chat: true,
        stdntAmount: 3,
        instructions: 'Acuerden con su grupo.',
        items: [sd(ITEM_KEYS.second, '¿Diría tu grupo la verdad?', ['Seguro', 'Difícilmente'])]
      }
    ]
  };
}

/** One of the teacher's designs, ready, with a case and tags. */
export function ownDesign(fields = {}) {
  return {
    design: designDocument(),
    id: 7,
    caseId: 3,
    languageCode: 'es',
    licenseCode: 'CC-BY-4.0',
    visibility: 'private',
    public: false,
    archived: false,
    inUse: false,
    complete: true,
    available: true,
    userOwned: true,
    createdAt: '2026-11-02T15:00:00.000Z',
    tags: [{ id: 1, label: 'Honestidad', categoryLabel: 'Valores' }],
    associatedCase: { id: 3, title: 'El informe', authorFirstname: 'Ana', authorLastname: 'Rojas' },
    originalDesignId: null,
    sourceDesignTitle: null,
    sourceDesignAuthor: null,
    ...fields
  };
}

/** Another teacher's public design. */
export function sharedDesign(fields = {}) {
  return ownDesign({
    id: 9,
    userOwned: false,
    visibility: 'public',
    public: true,
    authorName: 'Pedro Soto',
    authorEmail: 'pedro@example.org',
    ...fields
  });
}
