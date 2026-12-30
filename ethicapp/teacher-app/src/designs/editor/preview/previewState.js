import { createContext, useCallback, useContext, useMemo, useState } from 'react';

// The participant preview's own state (#1560): whether it is open and at
// which width. It is the editor's UI state, never part of the design
// document nor of the undo history, so it lives in a context that
// DesignEditor.jsx provides, not in the editor's store.

/** "Teléfono" keeps the inspector's width; "Escritorio" widens over the phase. */
export const PREVIEW_DEVICES = Object.freeze({
  PHONE: 'phone',
  DESKTOP: 'desktop'
});

const CLOSED = Object.freeze({
  open: false,
  device: PREVIEW_DEVICES.PHONE,
  toggle: () => {},
  close: () => {},
  setDevice: () => {}
});

export const PreviewContext = createContext(CLOSED);

/**
 * The preview's state and actions, for DesignEditor.jsx to provide:
 * `{ open, device, toggle(), close(), setDevice(device) }`.
 */
export function usePreviewController() {
  const [open, setOpen] = useState(false);
  const [device, setDeviceState] = useState(PREVIEW_DEVICES.PHONE);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const close = useCallback(() => setOpen(false), []);
  const setDevice = useCallback((next) => {
    if (Object.values(PREVIEW_DEVICES).includes(next)) {
      setDeviceState(next);
    }
  }, []);
  return useMemo(() => ({ open, device, toggle, close, setDevice }), [open, device, toggle, close, setDevice]);
}

/** The preview's state; closed, with no-op actions, outside a provider. */
export function usePreview() {
  return useContext(PreviewContext);
}
