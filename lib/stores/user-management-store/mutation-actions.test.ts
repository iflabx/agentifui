import { callInternalDataAction } from '@lib/db/internal-data-api';
import { AppRequestError } from '@lib/errors/app-error';

import {
  SessionRevocationUnknownError,
  createMutationActions,
} from './mutation-actions';

jest.mock('@lib/db/internal-data-api', () => ({
  callInternalDataAction: jest.fn(),
}));

const callAction = jest.mocked(callInternalDataAction);

describe('user management session revocation', () => {
  it('preserves the operation id when the commit result is unknown', async () => {
    const operationId = '10000000-0000-4000-8000-000000000001';
    callAction.mockResolvedValueOnce({
      success: false,
      error: new AppRequestError('unknown', 503, {
        code: 'ADMIN_COMMIT_UNKNOWN',
        source: 'fastify-api',
        severity: 'error',
        retryable: false,
        userMessage: 'Unknown',
        requestId: 'request-1',
        occurredAt: '2026-12-06T00:00:00.000Z',
        context: { operationId },
      }),
    });

    const actions = createMutationActions(
      jest.fn() as never,
      jest.fn() as never
    );

    const error = await actions
      .revokeAllSessions('10000000-0000-4000-8000-000000000002')
      .catch(error => error);

    expect(error).toBeInstanceOf(SessionRevocationUnknownError);
    expect(error.operationId).toBe(operationId);
  });
});
