// Purpose: overnight-5 L6/R3. When the API refuses an acknowledge or a resolve (say, someone else already resolved the alert), the hooks reload the anomaly list, so the row shown is not left stale; nothing else is reloaded.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { useAcknowledgeAnomaly, useResolveAnomaly } from '../../src/hooks/useOperationsQueries.js';
import { server } from '../setup.js';

const API = 'http://localhost:4000/api/v1';

describe.each([
  ['acknowledge', () => useAcknowledgeAnomaly()],
  ['resolve', () => useResolveAnomaly()],
])('a refused %s reloads the anomaly list (R3)', (action, useCase) => {
  it('invalidates exactly the anomalies key', async () => {
    server.use(
      http.post(`${API}/anomalies/:id/${action}`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'INVALID_STATE', message: 'Already resolved' } },
          { status: 409 }
        )
      )
    );
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const wrapper = (/** @type {{ children: import('react').ReactNode }} */ { children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(useCase, { wrapper });
    act(() => result.current.mutate('a1'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidated.mock.calls.map((c) => c[0])).toEqual([{ queryKey: ['anomalies'] }]);
  });
});
