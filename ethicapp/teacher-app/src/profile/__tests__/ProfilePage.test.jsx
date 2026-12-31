import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../api/apiError.js';
import TeacherI18nProvider from '../../i18n/TeacherI18nProvider.jsx';
import { ShellDataContext } from '../../shell/ShellDataContext.js';
import TeacherShell from '../../shell/TeacherShell.jsx';
import { createShellDataSource } from '../../shell/shellData.js';
import { Profile } from '../ProfilePage.jsx';

// The React profile page (#1583) inside the teacher shell, with the real
// catalogs, a fake profile API and a fake shell API client. The takeout
// sections have tests of their own (takeout/__tests__/).

const PROFILE = Object.freeze({
  id: 7,
  firstname: 'Profesor',
  lastname: 'Demo',
  name: 'Profesor Demo',
  sex: 'M',
  email: 'profesor@example.org',
  role: 'P',
  preferred_locale: 'es_CL',
  profile_image_path: null,
  profile_image_topbar_path: null
});

const LANGUAGES = [
  { code: 'es_CL', name: 'Spanish (Chile)', native_name: 'Español (Chile)' },
  { code: 'en_US', name: 'English (United States)', native_name: 'English (United States)' }
];

function fakeProfileApi(overrides = {}) {
  return {
    load: vi.fn(async () => ({ ...PROFILE })),
    save: vi.fn(async ({ preferred_locale: locale }) => ({ preferred_locale: locale })),
    requestPasswordReset: vi.fn(async () => ({ message: 'sent' })),
    ...overrides
  };
}

function fakeShellApi(profile = PROFILE) {
  return {
    get: vi.fn(async (url) => {
      if (url === '/users/profile') return { success: true, data: profile };
      if (url === '/users/session') return { success: true, data: { role: 'P', impersonating: false } };
      throw new Error(`Unexpected GET ${url}`);
    })
  };
}

function renderProfile({
  api = fakeProfileApi(),
  languagesApi = { languages: vi.fn(async () => LANGUAGES) }
} = {}) {
  const source = createShellDataSource(fakeShellApi());
  const router = createMemoryRouter([{
    element: <TeacherShell />,
    children: [{ path: 'profile', element: <Profile api={api} languagesApi={languagesApi} takeout={false} /> }]
  }], { initialEntries: ['/profile'] });
  const view = render(
    <ShellDataContext.Provider value={source}>
      <TeacherI18nProvider loadProfileLocale={source.loadProfileLocale} initialLocale={() => 'en_US'}>
        <RouterProvider router={router} />
      </TeacherI18nProvider>
    </ShellDataContext.Provider>
  );
  return { ...view, api, languagesApi, source };
}

async function waitForSpanishForm() {
  return screen.findByRole('combobox', { name: 'Idioma preferido' });
}

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${file.name}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the profile page', () => {
  it('shows the picture, name, role and fields in the profile\'s language', async () => {
    renderProfile();
    const language = await waitForSpanishForm();
    const main = screen.getByRole('main');

    expect(within(main).getByRole('heading', { level: 2, name: 'Perfil' })).toBeInTheDocument();
    expect(within(main).getByText('Profesor Demo', { exact: true })).toBeInTheDocument();
    expect(within(main).getByText('Profesor', { exact: true })).toBeInTheDocument();
    expect(within(main).getByRole('img', { name: 'Foto de perfil' }))
      // The app's own file, at its source path under Vitest (#1621).
      .toHaveAttribute('src', expect.stringMatching(/^\/src\/assets\/images\/user-placeholder\/incognito-user\.svg\?no-inline&v=\d+$/));
    expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Profesor');
    expect(screen.getByRole('textbox', { name: 'Apellido' })).toHaveValue('Demo');
    await waitFor(() => expect(language).toHaveValue('es_CL'));
    expect(within(language).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Español (Chile)', 'English (United States)']);
    expect(screen.getByLabelText('Cambiar foto de perfil')).toHaveAttribute('type', 'file');
    expect(screen.getByRole('button', { name: 'Guardar perfil' })).toBeInTheDocument();
    expect(within(main).getByText(/se enviará un correo de recuperación a/)).toHaveTextContent(
      'Al cambiar la contraseña se enviará un correo de recuperación a profesor@example.org.'
    );
  });

  it('names each control by its own label, and the gender options in the page\'s language', async () => {
    renderProfile();
    await waitForSpanishForm();

    // "Género", with its accent; no other label points at the select.
    const gender = screen.getByRole('combobox', { name: 'Género' });
    expect(gender).toHaveValue('M');
    expect(within(gender).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Femenino', 'Masculino', 'Otro']);
    expect(screen.queryByRole('combobox', { name: /Cambiar contraseña/ })).not.toBeInTheDocument();
  });

  it('saves without a token, switches the app\'s language and refreshes the top bar', async () => {
    const user = userEvent.setup();
    const { api } = renderProfile();
    await waitForSpanishForm();
    const banner = screen.getByRole('banner');
    await within(banner).findByRole('link', { name: 'Profesor Demo' });

    const firstname = screen.getByRole('textbox', { name: 'Nombre' });
    await user.clear(firstname);
    await user.type(firstname, 'Ana');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Género' }), 'F');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Idioma preferido' }), 'en_US');
    await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));

    expect(api.save).toHaveBeenCalledWith({
      firstname: 'Ana', lastname: 'Demo', sex: 'F', preferred_locale: 'en_US', avatar: null
    });
    expect(await screen.findByText('Profile updated')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Gender' })).toHaveValue('F');
    expect(within(screen.getByRole('main')).getByText('Ana Demo', { exact: true })).toBeInTheDocument();
    expect(within(banner).getByRole('link', { name: 'Ana Demo' })).toHaveAttribute('href', '/profile');
  });

  it('sends a chosen picture with the fields and shows the new one in the top bar', async () => {
    const user = userEvent.setup();
    const api = fakeProfileApi({
      save: vi.fn(async () => ({
        profile_image_path: '/uploads/user-profiles/7/user-7-original.jpg',
        profile_image_topbar_path: '/uploads/user-profiles/7/user-7-topbar-64.jpg',
        preferred_locale: 'es_CL'
      }))
    });
    renderProfile({ api });
    await waitForSpanishForm();
    const file = new File(['png'], 'yo.png', { type: 'image/png' });

    await user.upload(screen.getByLabelText('Cambiar foto de perfil'), file);
    expect(screen.getByText('yo.png')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Foto de perfil' })).toHaveAttribute('src', 'blob:yo.png');
    await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));

    expect(api.save.mock.calls[0][0].avatar).toBe(file);
    expect(await screen.findByText('Perfil actualizado')).toBeInTheDocument();
    expect(screen.queryByText('yo.png')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Foto de perfil' }))
      .toHaveAttribute('src', expect.stringMatching(/^\/uploads\/user-profiles\/7\/user-7-original\.jpg\?v=\d+$/));
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Profesor Demo' }).querySelector('img'))
      .toHaveAttribute('src', expect.stringMatching(/^\/uploads\/user-profiles\/7\/user-7-topbar-64\.jpg\?v=\d+$/));
  });

  it('refuses a picture that is not a JPG or PNG, or too large, before sending it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { api } = renderProfile();
    await waitForSpanishForm();
    const input = screen.getByLabelText('Cambiar foto de perfil');

    await user.upload(input, new File(['gif'], 'yo.gif', { type: 'image/gif' }));
    expect(await screen.findByText('Solo se permiten imágenes JPG o PNG')).toBeInTheDocument();
    await user.upload(input, new File([new Uint8Array(500 * 1024 + 1)], 'big.png', { type: 'image/png' }));
    expect(await screen.findByText('La imagen supera el límite de 500 KB')).toBeInTheDocument();
    expect(screen.queryByText('big.png')).not.toBeInTheDocument();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('says why a save failed, and leaves an expired session to the app\'s notice', async () => {
    const user = userEvent.setup();
    const refused = new ApiError({
      kind: API_ERROR_KINDS.APPLICATION, status: 400, body: { success: false, error: 'invalid_avatar_type' }
    });
    const expired = new ApiError({ kind: API_ERROR_KINDS.EXPIRED, status: 401 });
    const api = fakeProfileApi({ save: vi.fn().mockRejectedValueOnce(refused).mockRejectedValueOnce(expired) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderProfile({ api });
    await waitForSpanishForm();

    await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));
    expect(await screen.findByText('Solo se permiten imágenes JPG o PNG')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Guardar perfil' })).toBeEnabled();
    expect(screen.queryByText('No se pudo actualizar el perfil')).not.toBeInTheDocument();
  });

  it('says so when the profile cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderProfile({ api: fakeProfileApi({ load: vi.fn().mockRejectedValue(new Error('down')) }) });

    expect(await screen.findByText('No se pudo cargar el perfil')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar perfil' })).not.toBeInTheDocument();
  });
});

describe('the password reset', () => {
  it('asks in a dialog, which "Cancel" closes', async () => {
    const user = userEvent.setup();
    const { api } = renderProfile();
    await waitForSpanishForm();

    await user.click(screen.getByRole('button', { name: 'Cambiar contraseña' }));
    const dialog = screen.getByRole('dialog', { name: 'Cambiar contraseña' });
    expect(dialog).toHaveTextContent(
      '¿Confirmas que deseas enviar el correo para cambio de contraseña a profesor@example.org.'
    );
    expect(within(dialog).getAllByRole('button', { name: 'Cancelar' })).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.requestPasswordReset).not.toHaveBeenCalled();
  });

  it('sends the email on "Accept", then closes with a notice', async () => {
    const user = userEvent.setup();
    const { api } = renderProfile();
    await waitForSpanishForm();

    await user.click(screen.getByRole('button', { name: 'Cambiar contraseña' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aceptar' }));

    expect(api.requestPasswordReset).toHaveBeenCalledWith('profesor@example.org');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Se envió el correo de recuperación')).toBeInTheDocument();
  });

  it('keeps the dialog open with the reason when the request fails', async () => {
    const user = userEvent.setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderProfile({ api: fakeProfileApi({ requestPasswordReset: vi.fn().mockRejectedValue(new Error('refused')) }) });
    await waitForSpanishForm();

    await user.click(screen.getByRole('button', { name: 'Cambiar contraseña' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Aceptar' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'No fue posible iniciar la recuperación de contraseña'
    );
    expect(within(dialog).getByRole('button', { name: 'Aceptar' })).toBeEnabled();
  });
});
