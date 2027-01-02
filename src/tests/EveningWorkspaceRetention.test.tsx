/** @vitest-environment jsdom */
import { useEffect, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { APP_DATA_CHANGED } from '../lib/appReadCache.ts';
import { EveningWorkspace } from '../components/crm/EveningWorkspace.tsx';
vi.mock('../components/crm/EveningHeaderBar.tsx', () => ({ EveningHeaderBar: () => null }));
vi.mock('../components/crm/EveningNextStepBanner.tsx', () => ({ default: () => null }));
vi.mock('../components/crm/EveningGamesView.tsx', () => ({ EveningGamesView: () => <div data-testid="games-pane" /> }));
vi.mock('../components/crm/EveningStaffCard.tsx', () => ({ default: () => null }));
vi.mock('../components/crm/EveningPaymentsPanel.tsx', () => ({ default: () => <div data-testid="payments-pane" /> }));
vi.mock('../components/crm/EveningTablesView.tsx', () => ({ EveningTablesView: () => <div data-testid="tables-pane" /> }));
function Screen({ label, eveningId, active, refreshKey }: any) {
  const [value, setValue] = useState('');
  const [loads, setLoads] = useState(0);
  useEffect(() => { if (active) setLoads(n => n + 1); }, [active, refreshKey]);
  return <div><label>{label}<input aria-label={label} value={value} onChange={event => setValue(event.target.value)} /></label><p>{label}:{eveningId}:{loads}</p></div>;
}
vi.mock('../components/crm/EveningRouteView.tsx', () => ({ default: (props: any) => <Screen label="route" {...props} /> }));
vi.mock('../components/crm/EveningParticipantsView.tsx', () => ({ EveningParticipantsView: (props: any) => <Screen label="answers" {...props} /> }));
afterEach(cleanup);
it('retains the visited route and answers while refreshing only the active view', async () => {
  render(<EveningWorkspace eveningId="one" onBack={vi.fn()} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'route' }), { target: { value: 'opened-stage' } });
  fireEvent.click(screen.getByRole('button', { name: /^Вечер/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'answers' }), { target: { value: 'nickname' } });
  fireEvent.click(screen.getByRole('button', { name: 'Оплата' }));
  expect(screen.queryByRole('textbox', { name: 'answers' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Участники' }));
  expect((screen.getByRole('textbox', { name: 'answers' }) as HTMLInputElement).value).toBe('nickname');
  fireEvent.click(screen.getByRole('button', { name: /^Маршрут/ }));
  expect((screen.getByRole('textbox', { name: 'route' }) as HTMLInputElement).value).toBe('opened-stage');
  expect(screen.queryByRole('textbox', { name: 'answers' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Вечер/ }));
  expect((screen.getByRole('textbox', { name: 'answers' }) as HTMLInputElement).value).toBe('nickname');
  fireEvent(window, new Event(APP_DATA_CHANGED));
  await waitFor(() => expect(screen.getByText('answers:one:4')).toBeTruthy());
  expect(screen.getByText('route:one:2')).toBeTruthy();
});
it('never retains another evening’s draft values', () => {
  const view = render(<EveningWorkspace eveningId="one" onBack={vi.fn()} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'route' }), { target: { value: 'private-old-evening' } });
  view.rerender(<EveningWorkspace eveningId="two" onBack={vi.fn()} />);
  expect((screen.getByRole('textbox', { name: 'route' }) as HTMLInputElement).value).toBe('');
});

it('returns to the last evening pane after playing in the same evening', () => {
  // The actual organizer stores top-level section changes in its route state.
  function RoutedWorkspace() {
    const [current, setCurrent] = useState<'overview' | 'participants' | 'games' | 'management' | 'payments' | 'tables' | 'closeout'>('management');
    return <EveningWorkspace eveningId="one" onBack={vi.fn()} initialSection={current} onSectionChange={setCurrent}/>;
  }
  render(<RoutedWorkspace/>);
  fireEvent.click(screen.getByRole('button', { name: 'Оплата' }));
  expect(screen.getByTestId('payments-pane')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Игры/ }));
  expect(screen.getByTestId('games-pane')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Вечер/ }));
  expect(screen.getByTestId('payments-pane')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Оплата' }).getAttribute('aria-current')).toBe('page');
});
it('remembers a secondary pane, but resets it when opening another evening', () => {
  const view = render(<EveningWorkspace eveningId="one" initialSection="management" onBack={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
  fireEvent.click(screen.getByRole('button', { name: 'Столы' }));
  expect(screen.getByTestId('tables-pane')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Маршрут/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Вечер/ }));
  expect(screen.getByTestId('tables-pane')).toBeTruthy();
  view.rerender(<EveningWorkspace eveningId="two" initialSection="management" onBack={vi.fn()}/>);
  expect(screen.queryByTestId('tables-pane')).toBeNull();
  expect(screen.getByRole('button', { name: 'Участники' }).getAttribute('aria-current')).toBe('page');
});
it('explicit section links and an add-player request take priority over remembered pane', () => {
  const view = render(<EveningWorkspace eveningId="one" initialSection="management" onBack={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Оплата' }));
  view.rerender(<EveningWorkspace eveningId="one" initialSection="participants" onBack={vi.fn()}/>);
  expect(screen.getByRole('button', { name: 'Участники' }).getAttribute('aria-current')).toBe('page');
  view.rerender(<EveningWorkspace eveningId="one" initialSection="payments" onBack={vi.fn()}/>);
  expect(screen.getByTestId('payments-pane')).toBeTruthy();
  view.rerender(<EveningWorkspace eveningId="one" initialSection="payments" initialAddOpen onBack={vi.fn()}/>);
  expect(screen.queryByTestId('payments-pane')).toBeNull();
  expect(screen.getByRole('button', { name: 'Участники' }).getAttribute('aria-current')).toBe('page');
});
