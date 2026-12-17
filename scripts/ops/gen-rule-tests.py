"""Purpose: Generate ops/prometheus/tests/slo.rules.test.yml from the alert rules, so expected labels and annotations cannot drift.

Usage: python scripts/ops/gen-rule-tests.py (needs PyYAML), then `promtool test rules ops/prometheus/tests/slo.rules.test.yml`.
"""

import yaml
rules = yaml.safe_load(open('ops/prometheus/rules/slo.rules.yml', encoding='utf8'))
alerts = {r['alert']: r for g in rules['groups'] for r in g['rules'] if 'alert' in r}

def exp(name, extra=None):
    r = alerts[name]
    return {'exp_labels': {**(extra or {}), **r['labels']}, 'exp_annotations': r['annotations']}

API = 'supplychainx_http_requests_total{{method="GET",route="/api/v1/products",status_code="{c}"}}'
DUR = 'supplychainx_http_request_duration_seconds_{k}{{method="GET",route="/api/v1/products",status_code="200"{le}}}'
tests = []

def http(ok_per_min, err_per_min, minutes=420):
    return [
        {'series': API.format(c='200'), 'values': f'0+{ok_per_min}x{minutes}'},
        {'series': API.format(c='503'), 'values': f'0+{err_per_min}x{minutes}'},
    ]

# 1. Availability: 5% errors fire the fast burn after 1h; the slow burn and budget drain later.
tests.append({
    'name': '5% of API requests failing fires every availability alert',
    'interval': '1m',
    'input_series': http(950, 50),
    'alert_rule_test': [
        {'eval_time': '30m', 'alertname': 'ApiAvailabilityFastBurn', 'exp_alerts': [exp('ApiAvailabilityFastBurn')]},
        {'eval_time': '30m', 'alertname': 'ApiAvailabilitySlowBurn', 'exp_alerts': [exp('ApiAvailabilitySlowBurn')]},
        {'eval_time': '2h', 'alertname': 'ApiAvailabilityBudgetDrain', 'exp_alerts': [exp('ApiAvailabilityBudgetDrain')]},
    ],
})
# 2. Healthy and within-budget traffic fires nothing (0.05% errors is half the 0.1% budget).
tests.append({
    'name': 'traffic within the error budget fires no availability alert',
    'interval': '1m',
    'input_series': http(19990, 10),
    'alert_rule_test': [
        {'eval_time': t, 'alertname': a, 'exp_alerts': []}
        for t in ('30m', '7h')
        for a in ('ApiAvailabilityFastBurn', 'ApiAvailabilitySlowBurn', 'ApiAvailabilityBudgetDrain')
    ],
})
# 3. Multi-window: a 10-minute spike at 5% averages under 1% over the hour, so it never pages;
#    a 10-minute spike at 50% pages while it lasts and resolves once the 5-minute window is clean.
tests.append({
    'name': 'a ten-minute 5% error spike does not page',
    'interval': '1m',
    'input_series': [
        {'series': API.format(c='200'), 'values': '0+950x200'},
        {'series': API.format(c='503'), 'values': '0+0x60 0+50x10 500+0x130'},
    ],
    'alert_rule_test': [
        {'eval_time': t, 'alertname': 'ApiAvailabilityFastBurn', 'exp_alerts': []} for t in ('66m', '70m', '90m')
    ],
})
tests.append({
    'name': 'a ten-minute 50% error spike pages while it lasts, then resolves',
    'interval': '1m',
    'input_series': [
        {'series': API.format(c='200'), 'values': '0+500x200'},
        {'series': API.format(c='503'), 'values': '0+0x60 0+500x10 5000+0x130'},
    ],
    'alert_rule_test': [
        {'eval_time': '58m', 'alertname': 'ApiAvailabilityFastBurn', 'exp_alerts': []},
        {'eval_time': '68m', 'alertname': 'ApiAvailabilityFastBurn', 'exp_alerts': [exp('ApiAvailabilityFastBurn')]},
        {'eval_time': '80m', 'alertname': 'ApiAvailabilityFastBurn', 'exp_alerts': []},
    ],
})
# 4. Latency: 30% of requests slower than 0.5 s fires both latency burns; 0.5% does not.
def latency(fast_per_min, total_per_min, minutes=420):
    return [
        {'series': DUR.format(k='bucket', le=',le="0.5"'), 'values': f'0+{fast_per_min}x{minutes}'},
        {'series': DUR.format(k='count', le=''), 'values': f'0+{total_per_min}x{minutes}'},
    ]
tests.append({
    'name': '30% slow requests fire both latency burn alerts',
    'interval': '1m',
    'input_series': latency(700, 1000),
    'alert_rule_test': [
        {'eval_time': '30m', 'alertname': 'ApiLatencyFastBurn', 'exp_alerts': [exp('ApiLatencyFastBurn')]},
        {'eval_time': '30m', 'alertname': 'ApiLatencySlowBurn', 'exp_alerts': [exp('ApiLatencySlowBurn')]},
    ],
})
tests.append({
    'name': '0.5% slow requests stay within the latency budget',
    'interval': '1m',
    'input_series': latency(995, 1000),
    'alert_rule_test': [
        {'eval_time': '7h', 'alertname': 'ApiLatencyFastBurn', 'exp_alerts': []},
        {'eval_time': '7h', 'alertname': 'ApiLatencySlowBurn', 'exp_alerts': []},
    ],
})
# 5. Outbox lag over 30 s for 5 minutes pages; 20 s does not.
LAG = 'supplychainx_outbox_lag_seconds{instance="api:4000",job="supplychainx-api"}'
tests.append({
    'name': 'outbox lag above 30 s for five minutes pages',
    'interval': '1m',
    'input_series': [{'series': LAG, 'values': '20x4 45x10'}],
    'alert_rule_test': [
        {'eval_time': '6m', 'alertname': 'OutboxLagHigh', 'exp_alerts': []},
        {'eval_time': '11m', 'alertname': 'OutboxLagHigh', 'exp_alerts': [exp('OutboxLagHigh', {'instance': 'api:4000', 'job': 'supplychainx-api'})]},
    ],
})
# 6. A growing DLQ opens a ticket; a stable non-empty DLQ does not.
DLQ = 'supplychainx_dlq_size{instance="api:4000",job="supplychainx-api",status="PENDING"}'
tests.append({
    'name': 'a growing dead-letter queue opens a ticket, a stable one does not',
    'interval': '1m',
    'input_series': [{'series': DLQ, 'values': '0x5 1+1x30'}],
    'alert_rule_test': [
        {'eval_time': '20m', 'alertname': 'DeadLetterQueueGrowing', 'exp_alerts': [exp('DeadLetterQueueGrowing', {'instance': 'api:4000', 'job': 'supplychainx-api', 'status': 'PENDING'})]},
    ],
})
tests.append({
    'name': 'a stable dead-letter queue does not alert',
    'interval': '1m',
    'input_series': [{'series': DLQ, 'values': '3x60'}],
    'alert_rule_test': [{'eval_time': '50m', 'alertname': 'DeadLetterQueueGrowing', 'exp_alerts': []}],
})
# 7. ML: 10% failed predictions page; 1% do not.
ML = 'supplychainx_ml_prediction_duration_seconds_count{{model="demand_forecast",outcome="{o}",version="v3"}}'
tests.append({
    'name': 'ten percent failed ML predictions page',
    'interval': '1m',
    'input_series': [
        {'series': ML.format(o='ok'), 'values': '0+90x60'},
        {'series': ML.format(o='error'), 'values': '0+10x60'},
    ],
    'alert_rule_test': [{'eval_time': '30m', 'alertname': 'MlPredictionErrors', 'exp_alerts': [exp('MlPredictionErrors')]}],
})
tests.append({
    'name': 'one percent failed ML predictions do not page',
    'interval': '1m',
    'input_series': [
        {'series': ML.format(o='ok'), 'values': '0+99x60'},
        {'series': ML.format(o='error'), 'values': '0+1x60'},
    ],
    'alert_rule_test': [{'eval_time': '30m', 'alertname': 'MlPredictionErrors', 'exp_alerts': []}],
})
# 8. A failing scrape pages after two minutes.
tests.append({
    'name': 'an unscrapeable API pages',
    'interval': '1m',
    'input_series': [{'series': 'up{instance="api:4000",job="supplychainx-api"}', 'values': '1x2 0x10'}],
    'alert_rule_test': [
        {'eval_time': '3m', 'alertname': 'ApiScrapeDown', 'exp_alerts': []},
        {'eval_time': '6m', 'alertname': 'ApiScrapeDown', 'exp_alerts': [exp('ApiScrapeDown', {'instance': 'api:4000', 'job': 'supplychainx-api'})]},
    ],
})

doc = {'rule_files': ['../rules/slo.rules.yml'], 'evaluation_interval': '30s', 'tests': tests}
header = '# GENERATED by scripts/ops/gen-rule-tests.py from ops/prometheus/rules/slo.rules.yml; run `promtool test rules` on this file.\n'
open('ops/prometheus/tests/slo.rules.test.yml', 'w', encoding='utf8', newline='\n').write(header + yaml.safe_dump(doc, sort_keys=False, width=120))
print('wrote', len(tests), 'tests')
