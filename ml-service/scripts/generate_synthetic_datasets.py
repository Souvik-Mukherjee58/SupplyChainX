"""
Seeded Synthetic Data Generators (explicitly labelled 'synthetic').

Used strictly for Phase 2 Model 2 (delivery_delay classifier) and
Model 3 (inventory_anomaly detector) reproducibility, validation, and metrics.
"""

from datetime import date, timedelta
import numpy as np
import pandas as pd

DEFAULT_SEED = 42
DATASET_LABEL = "synthetic"


def generate_synthetic_shipments(n: int = 2400, seed: int = DEFAULT_SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    start = date(2024, 1, 1)
    day_offsets = np.sort(rng.integers(0, 365, size=n))
    dispatch_dates = [start + timedelta(days=int(d)) for d in day_offsets]

    lead_time_days = rng.integers(2, 22, size=n)
    distance_km = rng.integers(50, 2800, size=n)
    carrier_reliability = np.clip(rng.normal(0.86, 0.08, size=n), 0.55, 0.99)
    supplier_on_time_rate = np.clip(rng.normal(0.84, 0.10, size=n), 0.45, 0.99)
    order_qty = rng.integers(10, 2500, size=n)
    unit_cost = rng.integers(500, 15000, size=n)
    order_value_paise = order_qty * unit_cost
    is_peak_season = np.array([1 if d.month in (10, 11, 12) else 0 for d in dispatch_dates])
    weather_risk_score = np.clip(rng.beta(2.0, 5.0, size=n), 0.0, 1.0)

    # Non-linear domain delay mechanism:
    # long haul * weather interaction + tight SLA vs distance + supplier/carrier cliff
    transit_pressure = np.maximum(0.0, (distance_km / 220.0) - lead_time_days)
    supplier_cliff = np.where(supplier_on_time_rate < 0.76, 1.8, 0.0)
    carrier_cliff = np.where(carrier_reliability < 0.78, 1.3, 0.0)
    weather_distance_interaction = 2.6 * weather_risk_score * (distance_km / 1800.0)
    peak_overload = np.where((is_peak_season == 1) & (order_qty > 1200), 1.4, 0.0)

    logit = (
        -2.5
        + 0.45 * transit_pressure
        + supplier_cliff
        + carrier_cliff
        + weather_distance_interaction
        + peak_overload
        + 0.35 * is_peak_season
        - 1.8 * (supplier_on_time_rate - 0.80)
        - 1.4 * (carrier_reliability - 0.85)
    )
    prob = 1.0 / (1.0 + np.exp(-logit))
    delayed = rng.binomial(1, prob).astype(int)

    return pd.DataFrame(
        {
            "dispatch_date": pd.to_datetime(dispatch_dates),
            "lead_time_days": lead_time_days.astype(int),
            "distance_km": distance_km.astype(int),
            "carrier_reliability": np.round(carrier_reliability, 4),
            "supplier_on_time_rate": np.round(supplier_on_time_rate, 4),
            "order_qty": order_qty.astype(int),
            "order_value_paise": order_value_paise.astype(int),
            "is_peak_season": is_peak_season.astype(int),
            "weather_risk_score": np.round(weather_risk_score, 4),
            "delayed": delayed,
            "data_label": DATASET_LABEL,
        }
    )


def generate_synthetic_stock_movements(
    n: int = 2000,
    anomaly_rate: float = 0.05,
    seed: int = DEFAULT_SEED,
) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    start = date(2024, 1, 1)
    day_offsets = np.sort(rng.integers(0, 300, size=n))
    movement_dates = [start + timedelta(days=int(d)) for d in day_offsets]

    baseline_mean = 50.0
    abs_qty = np.clip(rng.normal(baseline_mean, 12.0, size=n), 5.0, 120.0)
    qty_to_avg_ratio = abs_qty / baseline_mean
    qty_z_vs_product = (abs_qty - baseline_mean) / 12.0
    is_negative_adjustment = rng.binomial(1, 0.06, size=n)
    hour_of_day = rng.integers(8, 20, size=n)
    unit_cost_ratio = np.clip(rng.normal(1.0, 0.06, size=n), 0.75, 1.25)
    is_anomaly = np.zeros(n, dtype=int)

    # Inject seeded synthetic anomalies predominantly in the latter evaluation span
    n_anom = max(10, int(n * anomaly_rate))
    candidate_indices = np.arange(int(n * 0.25), n)
    anom_indices = rng.choice(candidate_indices, size=min(n_anom, len(candidate_indices)), replace=False)

    for idx in anom_indices:
        mode = int(idx % 3)
        is_anomaly[idx] = 1
        if mode == 0:
            # Bulk spike / shrinkage burst
            spike_qty = rng.uniform(350.0, 1200.0)
            abs_qty[idx] = spike_qty
            qty_to_avg_ratio[idx] = spike_qty / baseline_mean
            qty_z_vs_product[idx] = (spike_qty - baseline_mean) / 12.0
        elif mode == 1:
            # Off-hours suspicious negative stock adjustment
            adj_qty = rng.uniform(160.0, 400.0)
            abs_qty[idx] = adj_qty
            qty_to_avg_ratio[idx] = adj_qty / baseline_mean
            qty_z_vs_product[idx] = (adj_qty - baseline_mean) / 12.0
            is_negative_adjustment[idx] = 1
            hour_of_day[idx] = int(rng.choice([1, 2, 3, 23]))
        else:
            # Unit cost billing anomaly + high quantity
            anom_qty = rng.uniform(220.0, 600.0)
            abs_qty[idx] = anom_qty
            qty_to_avg_ratio[idx] = anom_qty / baseline_mean
            qty_z_vs_product[idx] = (anom_qty - baseline_mean) / 12.0
            unit_cost_ratio[idx] = float(rng.uniform(3.2, 6.5))

    return pd.DataFrame(
        {
            "movement_date": pd.to_datetime(movement_dates),
            "abs_qty": np.round(abs_qty, 2),
            "qty_to_avg_ratio": np.round(qty_to_avg_ratio, 4),
            "qty_z_vs_product": np.round(qty_z_vs_product, 4),
            "is_negative_adjustment": is_negative_adjustment.astype(int),
            "hour_of_day": hour_of_day.astype(int),
            "unit_cost_ratio": np.round(unit_cost_ratio, 4),
            "is_anomaly": is_anomaly,
            "data_label": DATASET_LABEL,
        }
    )

