// Purpose: overnight-5 L4/audit-3 L5. The outbox poller never runs two rounds at once: when a round takes longer than the poll interval, the next tick is skipped instead of starting a second, overlapping round.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queueRepository } from '../../../src/queues/repository.js';
import { startOutboxPoller } from '../../../src/queues/workerJobs.js';

afterEach(() => vi.restoreAllMocks());

describe('outbox poller overlap (audit-3 L5)', () => {
  it('skips ticks while a round is still running', async () => {
    let running = 0;
    let maxConcurrent = 0;
    const find = vi
      .spyOn(queueRepository, 'findDispatchableOutbox')
      .mockImplementation(async () => {
        running += 1;
        maxConcurrent = Math.max(maxConcurrent, running);
        await new Promise((resolve) => setTimeout(resolve, 150));
        running -= 1;
        return [];
      });
    const timer = startOutboxPoller({
      workflowsQueue: /** @type {any} */ ({ add: vi.fn() }),
      pollIntervalMs: 20,
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (timer) clearInterval(timer);
    expect(find).toHaveBeenCalled();
    expect(maxConcurrent).toBe(1);
  });
});
