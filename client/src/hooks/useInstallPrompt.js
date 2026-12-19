import { useEffect, useState } from 'react';

// "Add to Home Screen" prompt (Chrome/Android). iOS users add it from the Share menu.
export function useInstallPrompt() {
  const [evt, setEvt] = useState(null);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('sarathi.installDismissed') === '1');
  useEffect(() => {
    const h = (e) => { e.preventDefault(); setEvt(e); };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  return {
    canInstall: Boolean(evt) && !dismissed,
    install: async () => { await evt.prompt(); setEvt(null); },
    dismiss: () => { localStorage.setItem('sarathi.installDismissed', '1'); setDismissed(true); },
  };
}
