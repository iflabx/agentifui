import { render, screen } from '@testing-library/react';

import { usePathname } from 'next/navigation';

import { NavBar } from './nav-bar';

jest.mock('next/navigation', () => ({ usePathname: jest.fn() }));
jest.mock('@lib/hooks/use-mobile', () => ({ useMobile: () => false }));
jest.mock('@lib/hooks/use-theme-colors', () => ({
  useThemeColors: () => ({ colors: { mainBackground: { tailwind: '' } } }),
}));
jest.mock('@lib/hooks/use-settings-colors', () => ({
  useSettingsColors: () => ({ colors: { pageBackground: { tailwind: '' } } }),
}));
jest.mock('./conversation-title-button', () => ({
  ConversationTitleButton: () => <span>Conversation title</span>,
}));
jest.mock('./desktop-user-avatar', () => ({
  DesktopUserAvatar: () => <button>Account</button>,
}));
jest.mock('./workflow-history-button', () => ({
  WorkflowHistoryButton: () => <button>History</button>,
}));

it.each(['/apps/workflow/app', '/apps/text-generation/app'])(
  'does not mount the detached history toggle on %s',
  pathname => {
    jest.mocked(usePathname).mockReturnValue(pathname);
    render(<NavBar />);

    expect(screen.getByRole('button', { name: 'Account' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  }
);
