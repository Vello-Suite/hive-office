// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { useOfficeStore } from '../../state/store.ts';
import { BoardPanel } from './BoardPanel.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const issue = (id: string, title: string) => ({ id, title, url: `https://linear.app/x/issue/${id}`, state: 'In Review' });

function mount() {
  const el = document.createElement('div');
  const root = createRoot(el);
  act(() => root.render(<BoardPanel />));
  return { el, unmount: () => act(() => root.unmount()) };
}

afterEach(() => act(() => useOfficeStore.setState({ boardOpen: false })));

it('renders closed, then lists the issues of every squad grouped by squad, without an update loop', () => {
  const { el, unmount } = mount();
  expect(el.textContent).toBe('');
  act(() => {
    useOfficeStore.getState().setConnection({ board: { status: 'ok', updatedAt: 1, issues: { finance: [issue('VEL-1', 'Cobrança')], themes: [issue('VEL-2', 'Tema novo')] } } });
    useOfficeStore.getState().setBoardOpen(true);
  });
  const text = el.textContent ?? '';
  expect(text).toContain('VEL-1');
  expect(text).toContain('VEL-2');
  expect(text).toContain('Clara');
  expect(text).toContain('Iris');
  expect(text.indexOf('Clara')).toBeLessThan(text.indexOf('VEL-1'));
  unmount();
});

it('says the board is off when there is no key, instead of an empty list', () => {
  act(() => {
    useOfficeStore.getState().setConnection({ board: { status: 'no-key', updatedAt: 1, issues: {} } });
    useOfficeStore.getState().setBoardOpen(true);
  });
  const { el, unmount } = mount();
  expect(el.textContent).toMatch(/Keychain/);
  unmount();
});

it('warns that the list is stale when Linear failed', () => {
  act(() => {
    useOfficeStore.getState().setConnection({ board: { status: 'error', updatedAt: 1, issues: { dev: [issue('VEL-9', 'Antiga')] } } });
    useOfficeStore.getState().setBoardOpen(true);
  });
  const { el, unmount } = mount();
  expect(el.textContent).toContain('VEL-9');
  expect(el.textContent).toMatch(/Linear/);
  unmount();
});
