import { useAppListStore } from '../app-list-store';
import { getAuthenticatedUserOrThrow } from './shared';

jest.mock('./shared', () => ({ getAuthenticatedUserOrThrow: jest.fn() }));
jest.mock('@lib/db/internal-data-api', () => ({
  callInternalDataAction: jest.fn(),
}));

it('drops unverified cached apps and ends loading when identity lookup fails', async () => {
  jest
    .mocked(getAuthenticatedUserOrThrow)
    .mockRejectedValueOnce(new Error('signed out'));
  useAppListStore.setState({
    currentUserId: 'previous',
    lastFetchTime: Date.now(),
    apps: [
      { id: 'example', instance_id: 'example', name: 'Example', config: {} },
    ],
  });
  await useAppListStore.getState().fetchApps();
  expect(useAppListStore.getState()).toMatchObject({
    apps: [],
    currentUserId: null,
    isLoading: false,
    error: 'signed out',
  });
});
