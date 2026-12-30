// The design viewer (#1554, epic #1505): the React port of the AngularJS
// `#!/designs/:id`, its summary and actions, and the design phase by phase
// with each phase's AI services.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApis, renderViewer } from './viewerTestSupport.jsx';
import { ownDesign, sharedDesign } from './viewerFixtures.js';

const heading = () => screen.findByRole('heading', { level: 2, name: /^Diseño: / });
const summary = () => screen.getByRole('region', { name: 'Resumen del diseño' });
const phases = () => screen.getAllByRole('article');

// The value beside a label of the summary.
function summaryValue(label) {
  return within(summary()).getByText(label, { selector: 'dt' }).nextElementSibling;
}

describe('DesignViewer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('titles the page with the design and summarizes it', async () => {
    renderViewer();

    expect(await heading()).toHaveAccessibleName('Diseño: Decir la verdad');
    expect(summary()).toHaveTextContent('Listo');
    expect(summary()).toHaveTextContent('Este es un diseño válido que puede utilizarse para lanzar actividades');
    expect(within(summaryValue('Caso asociado')).getByRole('link', { name: 'El informe (Ana Rojas)' }))
      .toHaveAttribute('href', '/home#!/cases/3');
    expect(summaryValue('Idioma')).toHaveTextContent('Español');
    expect(summaryValue('Etiquetas semánticas')).toHaveTextContent('Honestidad');
    expect(summaryValue('Licencia')).toHaveTextContent('CC-BY-4.0');
    expect(summaryValue('Visibilidad')).toHaveTextContent('Privado');
    expect(summaryValue('Fases')).toHaveTextContent('2');
    expect(summaryValue('Duración planificada')).toHaveTextContent('15');
    expect(within(summary()).queryByText('Autor', { selector: 'dt' })).toBeNull();
  });

  it('says a design in use, counting the teacher\'s activities', async () => {
    renderViewer({ apis: fakeApis({ designs: [ownDesign({ inUse: true })], activities: [{ designId: 7 }] }) });
    await heading();

    expect(summary()).toHaveTextContent('En uso · 1 actividad');
  });

  it('launches the design in the React wizard (#1581)', async () => {
    const { assignLocation } = renderViewer();
    await heading();

    fireEvent.click(screen.getByRole('button', { name: 'Lanzar Actividad' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/activities\/new\/7$/);
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('edits the design in the React editor', async () => {
    const { assignLocation } = renderViewer();
    await heading();

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/designs\/7\/edit$/);
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('offers "Fix" and no launch for a design with errors, with their count', async () => {
    const apis = fakeApis({ designs: [ownDesign({ complete: false })] });
    apis.designsApi.get.mockResolvedValue({ id: 7, completenessErrors: [{ code: 'a' }, { code: 'b' }] });
    renderViewer({ apis });
    await heading();

    expect(await within(summary()).findByText('2 errores')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Corregir' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lanzar Actividad' })).toBeNull();
    expect(apis.designsApi.get).toHaveBeenCalledWith(7);
  });

  it('restores an archived design, which then offers "Edit"', async () => {
    const apis = fakeApis({ designs: [ownDesign({ archived: true })] });
    renderViewer({ apis });
    await heading();
    expect(summary()).toHaveTextContent('Archivado');
    expect(screen.queryByRole('button', { name: 'Lanzar Actividad' })).toBeNull();

    apis.designsApi.list.mockResolvedValue([ownDesign()]);
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }));

    expect(await screen.findByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(apis.designsApi.setArchived).toHaveBeenCalledWith(7, false);
    expect(summary()).not.toHaveTextContent('Archivado');
  });

  it('says so when restoring fails', async () => {
    const apis = fakeApis({ designs: [ownDesign({ archived: true })] });
    apis.designsApi.setArchived.mockRejectedValue(new Error('down'));
    renderViewer({ apis });
    await heading();

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo restaurar el diseño');
  });

  it('names the author of another teacher\'s design, and offers no action', async () => {
    renderViewer({ designId: 9, apis: fakeApis({ designs: [sharedDesign()] }) });
    await heading();

    expect(within(summaryValue('Autor')).getByRole('link', { name: 'Pedro Soto' }))
      .toHaveAttribute('href', 'mailto:pedro@example.org');
    expect(summaryValue('Visibilidad')).toHaveTextContent('Público');
    expect(within(summary()).queryByRole('button')).toBeNull();
  });

  it('gives the owner the share switch, which shares the design', async () => {
    // A public, licensed case: sharing needs no publication dialog.
    const publicCase = { id: 3, title: 'El informe', visibility: 'public', licenseCode: 'CC-BY-4.0' };
    const apis = fakeApis({
      designs: [ownDesign({ associatedCase: publicCase })],
      designCase: { ...publicCase, videos: [] }
    });
    renderViewer({ apis });
    await heading();

    const toggle = within(summary()).getByRole('switch', { name: /Decir la verdad$/ });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() => expect(apis.designsApi.togglePublic).toHaveBeenCalledWith(7));
    await waitFor(() => expect(summaryValue('Visibilidad')).toHaveTextContent('Público'));
    expect(within(summary()).getByRole('switch', { name: /Decir la verdad$/ })).toBeChecked();
  });

  it('gives no share switch on another teacher\'s design', async () => {
    renderViewer({ designId: 9, apis: fakeApis({ designs: [sharedDesign()] }) });
    await heading();

    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows each phase with its items, and the AI services of the phases that enable them', async () => {
    const { apis } = renderViewer();
    await heading();
    const [first, second] = phases();

    expect(first).toHaveTextContent('Lee el caso y responde solo.');
    const [item] = within(first).getAllByRole('listitem');
    expect(item).toHaveTextContent('¿Dirías la verdad?');
    expect(item).toHaveTextContent('Siempre – Nunca');
    expect(within(first).getByRole('heading', { name: 'Servicios externos' })).toBeInTheDocument();
    // The development mock service has no name of its own.
    expect(await within(first).findByText('Servicio de IA')).toBeInTheDocument();
    expect(second).toHaveTextContent('Acuerden con su grupo.');
    expect(within(second).queryByRole('heading', { name: 'Servicios externos' })).toBeNull();
    expect(apis.externalServicesApi.catalog).toHaveBeenCalledWith({ locale: 'es_CL' });
  });

  it('shows the settings of a service that describes them, without asking', async () => {
    const apis = fakeApis();
    apis.externalServicesApi.catalog.mockResolvedValue([{
      id: 'mock-ai-response-review',
      ui: { translations: { es_CL: { label: 'Revisión de respuestas' } } },
      descriptor: { usesLlm: false }
    }]);
    apis.externalServicesApi.instanceConfiguration.mockResolvedValue({
      available: true,
      fields: [{ key: 'minutes', label: 'Minutos', type: 'integer', default: 15 }]
    });
    renderViewer({ apis });
    await heading();
    const [first] = phases();

    expect(await within(first).findByText('Revisión de respuestas')).toBeInTheDocument();
    expect(within(first).getByRole('button', { name: 'Ocultar detalles' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(first).getByText('Minutos:')).toBeInTheDocument();
    expect(apis.externalServicesApi.instanceConfiguration)
      .toHaveBeenCalledWith('mock-ai-response-review', { locale: 'es_CL' });
  });

  it('says a design the teacher cannot read is unavailable', async () => {
    const { assignLocation } = renderViewer({ designId: 8 });

    expect(await screen.findByRole('heading', { name: 'Diseño no disponible' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a la página anterior' }));
    expect(await screen.findByText('Biblioteca')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/designs$/);
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('says an id that is none is unavailable, without asking the server', () => {
    const apis = fakeApis();
    renderViewer({ designId: null, apis });

    expect(screen.getByRole('heading', { name: 'Diseño no disponible' })).toBeInTheDocument();
    expect(apis.designsApi.list).not.toHaveBeenCalled();
  });

  it('offers to try again when the design cannot be read', async () => {
    const apis = fakeApis();
    apis.designsApi.list.mockRejectedValueOnce(new Error('down'));
    renderViewer({ apis });

    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(await heading()).toBeInTheDocument();
    await waitFor(() => expect(apis.designsApi.list).toHaveBeenCalledTimes(2));
  });
});
