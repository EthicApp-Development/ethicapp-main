// Cases as GET /cases and GET /cases/:id answer them, for the case model's
// tests (#1602).

export const TEACHER_ID = 10;

export function caseItem(overrides = {}) {
  return {
    id: 1,
    caseUuid: 'c-1',
    title: 'Privacidad en apps de salud',
    creator: TEACHER_ID,
    createdAt: '2026-12-01T10:00:00Z',
    visibility: 'private',
    public: false,
    archived: false,
    licenseCode: 'CC-BY-NC-SA-4.0',
    rightsStatus: 'own_work',
    languageCode: 'es_CL',
    authors: [{ authorFirstname: 'Ana', authorLastname: 'Rojas', authorEmail: 'ana@example.org' }],
    tags: [{ id: 3, label: 'Salud', categoryCode: 'topic' }],
    videos: [],
    documents: [],
    documentProcessing: { status: 'completed', pageCount: 4 },
    usage: { activityCount: 0, ownDesignCount: 0, otherDesignCount: 0, otherTeacherCount: 0 },
    ...overrides
  };
}

export const LANGUAGES = [
  { code: 'es_CL', name: 'Spanish', native_name: 'Español' },
  { code: 'en_US', name: 'English', native_name: 'English' }
];

/** The three lists of the library: own, shared and archived. */
export function libraryCases() {
  return {
    own: [
      caseItem({ id: 1, title: 'Ética de datos', createdAt: '2026-12-01T10:00:00Z' }),
      caseItem({
        id: 2,
        title: 'Vacunas',
        createdAt: '2026-12-03T10:00:00Z',
        visibility: 'public',
        public: true,
        usage: { activityCount: 2, ownDesignCount: 1, otherDesignCount: 0, otherTeacherCount: 0 }
      }),
      caseItem({ id: 3, title: 'Robots', createdAt: '2026-12-02T10:00:00Z', documentProcessing: { status: 'processing' } }),
      caseItem({ id: 4, title: 'Copia de Agua', createdAt: '2026-11-01T10:00:00Z', importedFromCaseId: 40 })
    ],
    archived: [
      caseItem({ id: 5, title: 'Viejo', archived: true, documentProcessing: { status: 'pending' } })
    ],
    shared: [
      caseItem({ id: 40, title: 'Agua', creator: 99, visibility: 'public', public: true, usage: undefined, createdAt: '2026-10-01T10:00:00Z' }),
      caseItem({ id: 41, title: 'Energía', creator: 98, visibility: 'public', public: true, usage: undefined, createdAt: '2026-10-02T10:00:00Z' })
    ]
  };
}
