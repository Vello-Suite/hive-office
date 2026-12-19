// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useOfficeStore } from '../../state/store.ts';
import { RoomBar } from './RoomBar.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('pins the hive floor, shows no floor tabs, and offers the way back only inside a room', () => {
  const el = document.createElement('div');
  const root = createRoot(el);
  useOfficeStore.setState((s) => ({ filters: { ...s.filters, floor: 'Pixel', room: null } }));
  act(() => useOfficeStore.getState().setConnection({ floors: [{ name: 'Pixel', hive: false }, { name: 'Vello Suite', hive: true }] }));
  act(() => root.render(<RoomBar />));
  expect(useOfficeStore.getState().filters.floor).toBe('Vello Suite');
  expect(el.textContent).toBe('');
  act(() => useOfficeStore.setState((s) => ({ filters: { ...s.filters, room: 'themes' } })));
  expect(el.textContent).toContain('Iris');
  expect(el.querySelectorAll('button[aria-pressed]')).toHaveLength(0);
  act(() => (el.querySelector('button') as HTMLButtonElement).click());
  expect(useOfficeStore.getState().filters.room).toBeNull();
  act(() => root.unmount());
});
