import TakeoutExportSection from '../profile/takeout/TakeoutExportSection.jsx';
import TakeoutImportSection from '../profile/takeout/TakeoutImportSection.jsx';

// A development-only page (#1582): /teacher/dev/takeout, registered only
// when import.meta.env.DEV, so it is not in the production build. It shows
// the React takeout export and import sections against the stack's API
// until sub-issue 07 (#1583) mounts them on the React profile page; the
// takeout tests of e2e/teacher/tests/profile.spec.js run against it with
// E2E_TAKEOUT_SECTIONS_URL=/teacher/dev/takeout. Its heading is English and
// not translated because it never ships; the sections' texts come from the
// teacher catalogs.
export default function TakeoutDevPage() {
  return (
    <div className="container-fluid py-3" style={{ maxWidth: '60rem' }}>
      <h1 className="h4 mb-4">Takeout sections (development)</h1>
      <TakeoutExportSection />
      <TakeoutImportSection />
    </div>
  );
}
