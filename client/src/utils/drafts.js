// Financial requests are never silently discarded: if the network is down, the typed/spoken text is kept
// as a visible draft. Drafts are NEVER auto-submitted - the user taps "Send now".
const KEY = 'sarathi.drafts';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (list) => localStorage.setItem(KEY, JSON.stringify(list.slice(-20)));

export const listDrafts = () => read();
export function addDraft(text, extra = {}) {
  const d = { id: crypto.randomUUID(), text, at: new Date().toISOString(), ...extra };
  write([...read(), d]);
  return d;
}
export const removeDraft = (id) => write(read().filter((d) => d.id !== id));
