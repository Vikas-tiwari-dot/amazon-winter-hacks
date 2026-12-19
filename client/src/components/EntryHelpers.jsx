import { useState } from 'react';
import { AmountReconfirm } from './ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';

// Shared by every manual money form: above the configurable threshold the user must type the amount again.
export function useReconfirm(amount) {
  const { settings } = useAuth();
  const [typed, setTyped] = useState('');
  const needs = Number(amount) > Number(settings.confirmThreshold);
  const ok = !needs || Number(String(typed).replaceAll(',', '')) === Number(amount);
  const field = needs ? <AmountReconfirm amount={amount} value={typed} onChange={setTyped} /> : null;
  return { needs, ok, field, confirmAmount: needs ? typed : undefined, reset: () => setTyped('') };
}
