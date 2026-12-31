// The harness of the case form sections' tests (#1607). Outside a
// translation provider, `t` answers the keys themselves, so tests find texts
// by their keys.
import { useEffect, useState } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { caseFormProblems, emptyCaseForm } from '../caseForm.js';

/**
 * Renders one section with its value in state, as the form's `update` keeps
 * it. `latest.value` is the value after the last change. With
 * `showProblems`, the section gets the form's problems (`context` for
 * caseFormProblems), as after a refused save.
 */
export function renderSection(Section, { value = emptyCaseForm(), showProblems = false, context = {}, ...props } = {}) {
  const latest = { value };
  function Harness() {
    const [form, setForm] = useState(value);
    useEffect(() => {
      latest.value = form;
    }, [form]);
    const onChange = (change) => setForm((previous) => (
      typeof change === 'function' ? change(previous) : { ...previous, ...change }
    ));
    const problems = showProblems ? caseFormProblems(form, context) : [];
    return <Section value={form} onChange={onChange} problems={problems} showProblems={showProblems} {...props} />;
  }
  const result = render(<MemoryRouter><Harness /></MemoryRouter>);
  return { ...result, latest };
}
