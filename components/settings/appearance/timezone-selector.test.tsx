import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { TimezoneSelector } from './timezone-selector';

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('@lib/hooks/use-date-formatter', () => ({
  DateFormatPresets: { dateTime: {} },
  useDateFormatter: () => ({ formatDate: () => '12:00' }),
}));

it('returns focus to the timezone trigger on Escape without changing the value', async () => {
  const onChange = jest.fn();
  render(<TimezoneSelector value="UTC" onChange={onChange} />);
  const trigger = screen.getByRole('button');
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'timezone' });
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
