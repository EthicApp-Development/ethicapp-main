import { useState } from 'react';

const COOKIE_NOTICE_KEY = 'ethicapp_cookie_notice_ack';

// The notice is open until the visitor acknowledges it; without storage it
// opens on every visit.
function readInitialOpen() {
  try {
    return window.localStorage.getItem(COOKIE_NOTICE_KEY) !== 'true';
  } catch {
    return true;
  }
}

export default function useCookieNotice() {
  const [isOpen, setIsOpen] = useState(readInitialOpen);

  function acceptNotice() {
    try {
      window.localStorage.setItem(COOKIE_NOTICE_KEY, 'true');
    } catch {
      // Ignore storage errors and still close the overlay.
    }

    setIsOpen(false);
  }

  function resetNotice() {
    try {
      window.localStorage.removeItem(COOKIE_NOTICE_KEY);
    } catch {
      // Ignore storage errors.
    }

    setIsOpen(true);
  }

  return {
    isOpen,
    acceptNotice,
    resetNotice
  };
}
