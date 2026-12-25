// Purpose: J5 / audit-1 F31. The worker's test-only job handlers (test.echo, test.fail_always) are never registered in production: a production worker does not process those job names.
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { createWorkflowHandlers } from '../../../src/queues/workerHandlers.js';

describe('test-only worker handlers (F31)', () => {
  it('are absent from a production worker and present in tests and development', () => {
    const base = loadConfig(process.env);
    const production = createWorkflowHandlers({ config: { ...base, NODE_ENV: 'production' } });
    expect(Object.keys(production).sort()).toEqual([
      'inventory.anomaly_check',
      'inventory.low_stock',
    ]);
    const test = createWorkflowHandlers({ config: base });
    expect(Object.keys(test)).toEqual(expect.arrayContaining(['test.echo', 'test.fail_always']));
  });
});
