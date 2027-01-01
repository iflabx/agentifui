import { fireEvent, render, screen } from '@testing-library/react';

import { AppList } from './app-list';

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('./app-card', () => ({ AppCard: () => null }));

it('offers to clear filters only when the catalog has accessible apps', () => {
  const props = { apps: [], viewMode: 'grid' as const, onAppClick: jest.fn() };
  const view = render(<AppList {...props} />);
  expect(screen.getByText('market.noAvailableApps')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();

  const clear = jest.fn();
  view.rerender(<AppList {...props} onClearFilters={clear} />);
  expect(screen.getByText('market.noMatches')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'market.clearFilters' }));
  expect(clear).toHaveBeenCalledTimes(1);
});
