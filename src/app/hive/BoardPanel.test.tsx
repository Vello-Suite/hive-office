// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useOfficeStore } from '../../state/store.ts';
import { BoardPanel } from './BoardPanel.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('renders closed, then lists the room issues when opened, without an update loop', () => {
  const el = document.createElement('div');
  const root = createRoot(el);
  useOfficeStore.setState((s) => ({ filters: { ...s.filters, floor: 'Vello Suite', room: 'finance' }, boardOpen: false }));
  act(() => root.render(<BoardPanel />));
  expect(el.textContent).toBe('');
  act(() => {
    useOfficeStore.getState().setConnection({ board: { status: 'ok', updatedAt: 1, issues: { finance: [{ id: 'VEL-1', title: 'Cobrança', url: 'https://linear.app/x/issue/VEL-1', state: 'In Review' }] } } });
    useOfficeStore.getState().setBoardOpen(true);
  });
  expect(el.textContent).toContain('VEL-1');
  act(() => useOfficeStore.setState((s) => ({ filters: { ...s.filters, room: null } })));
  expect(el.textContent).toBe('');
  act(() => root.unmount());
});
