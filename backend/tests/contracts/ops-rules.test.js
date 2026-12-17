// Purpose: Every Prometheus alert has a severity and a runbook that exists, and every alert is documented in docs/slo.md.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(process.cwd(), '..');
const RULES = fs.readFileSync(path.join(ROOT, 'ops/prometheus/rules/slo.rules.yml'), 'utf8');
const SLO_DOC = fs.readFileSync(path.join(ROOT, 'docs/slo.md'), 'utf8');

/** Split the rules file into alert blocks (each starts at `- alert:`). */
const alerts = RULES.split(/\n\s+- alert: /)
  .slice(1)
  .map((block) => ({
    name: block.split('\n')[0]?.trim() ?? '',
    severity: /severity: (\w+)/.exec(block)?.[1],
    runbook: /runbook: (\S+)/.exec(block)?.[1],
  }));

describe('Prometheus alert rules', () => {
  it('define the expected alerts', () => {
    expect(alerts.map((a) => a.name)).toEqual([
      'ApiAvailabilityFastBurn',
      'ApiAvailabilitySlowBurn',
      'ApiAvailabilityBudgetDrain',
      'ApiLatencyFastBurn',
      'ApiLatencySlowBurn',
      'OutboxLagHigh',
      'DeadLetterQueueGrowing',
      'MlPredictionErrors',
      'ApiScrapeDown',
    ]);
  });

  it.each(alerts.map((a) => [a.name, a]))(
    '%s pages or tickets, links an existing runbook and is documented',
    (name, a) => {
      expect(['page', 'ticket']).toContain(a.severity);
      expect(a.runbook).toMatch(/^docs\/runbooks\/[\w-]+\.md$/);
      expect(fs.existsSync(path.join(ROOT, String(a.runbook)))).toBe(true);
      expect(SLO_DOC).toContain(`\`${name}\``);
    }
  );
});
