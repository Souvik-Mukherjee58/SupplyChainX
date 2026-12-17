"""
Seeded Synthetic Data Generators (explicitly labelled 'synthetic').

Used strictly for Phase 2 Model 2 (delivery_delay classifier) and
Model 3 (inventory_anomaly detector) reproducibility, validation, and metrics.
"""

from datetime import date, timedelta

import numpy as np
import pandas as pd

from app.feature_math import round_half_up_array

DEFAULT_SEED = 42
DATASET_LABEL = "synthetic"


def generate_synthetic_shipments(n: int = 2400, seed: int = DEFAULT_SEED) -> pd.DataFrame:
    """Generate deterministic labelled 'synthetic' shipment delay records."""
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
            "carrier_reliability": round_half_up_array(carrier_reliability, 4),
            "supplier_on_time_rate": round_half_up_array(supplier_on_time_rate, 4),
            "order_qty": order_qty.astype(int),
            "order_value_paise": order_value_paise.astype(int),
            "is_peak_season": is_peak_season.astype(int),
            "weather_risk_score": round_half_up_array(weather_risk_score, 4),
            "delayed": delayed,
            "data_label": DATASET_LABEL,
        }
    )


def _inject_seasonal_promo_spikes(
    rng: np.random.Generator,
    n: int,
    baseline_mean: float,
    abs_qty: np.ndarray,
    hour_of_day: np.ndarray,
    is_negative_adjustment: np.ndarray,
    unit_cost_ratio: np.ndarray,
) -> np.ndarray:
    n_seasonal = max(8, int(n * 0.07))
    seasonal_indices = rng.choice(np.arange(n), size=min(n_seasonal, n), replace=False)
    for idx in seasonal_indices:
        abs_qty[idx] = float(rng.uniform(1.7 * baseline_mean, 2.8 * baseline_mean))
        hour_of_day[idx] = int(rng.integers(9, 18))
        is_negative_adjustment[idx] = 0
        unit_cost_ratio[idx] = float(np.clip(rng.normal(1.02, 0.06), 0.85, 1.22))
    return seasonal_indices


def _inject_subtle_anomalies(
    rng: np.random.Generator,
    anom_indices: np.ndarray,
    baseline_mean: float,
    abs_qty: np.ndarray,
    hour_of_day: np.ndarray,
    is_negative_adjustment: np.ndarray,
    unit_cost_ratio: np.ndarray,
    is_anomaly: np.ndarray,
) -> None:
    for step, idx in enumerate(anom_indices):
        mode = int(step % 3)
        is_anomaly[idx] = 1
        if mode == 0:
            abs_qty[idx] = float(rng.uniform(1.6 * baseline_mean, 3.0 * baseline_mean))
            unit_cost_ratio[idx] = float(rng.uniform(1.22, 1.95))
            hour_of_day[idx] = int(rng.choice([5, 6, 20, 21, 22]))
        elif mode == 1:
            abs_qty[idx] = float(rng.uniform(1.5 * baseline_mean, 2.5 * baseline_mean))
            is_negative_adjustment[idx] = int(rng.binomial(1, 0.75))
            hour_of_day[idx] = int(rng.choice([0, 1, 2, 3, 22, 23]))
            unit_cost_ratio[idx] = float(rng.uniform(1.15, 1.65))
        else:
            abs_qty[idx] = float(rng.uniform(1.4 * baseline_mean, 2.4 * baseline_mean))
            is_negative_adjustment[idx] = 1
            unit_cost_ratio[idx] = float(rng.uniform(1.38, 2.25))
            hour_of_day[idx] = int(rng.choice([1, 2, 3, 4, 21, 22, 23]))


def generate_synthetic_stock_movements(
    n: int = 2000,
    anomaly_rate: float = 0.06,
    seed: int = DEFAULT_SEED,
    label_noise_rate: float = 0.02,
) -> pd.DataFrame:
    """
    Generate realistic synthetic inventory movements (labelled 'synthetic'):
    - Normal baseline movements around mean=50 (std=13), daytime hours 8..19
    - Normal seasonal / promotional spikes (~7% of normal movements): 1.7x-2.8x mean during
      business hours 9..17 with unit_cost_ratio ~1.0 (NOT anomalies)
    - Subtle injected anomalies across spike, drift, and off-hours adjustment modes
    - Symmetric label noise (~2%) mirroring real warehouse audit imperfection
    """
    rng = np.random.default_rng(seed)
    start = date(2024, 1, 1)
    day_offsets = np.sort(rng.integers(0, 300, size=n))
    movement_dates = [start + timedelta(days=int(d)) for d in day_offsets]

    baseline_mean = 50.0
    baseline_std = 13.0
    abs_qty = np.clip(rng.normal(baseline_mean, baseline_std, size=n), 5.0, 115.0)
    is_negative_adjustment = rng.binomial(1, 0.06, size=n)
    hour_of_day = rng.integers(8, 20, size=n)
    unit_cost_ratio = np.clip(rng.normal(1.0, 0.08, size=n), 0.72, 1.32)
    is_anomaly = np.zeros(n, dtype=int)

    seasonal_indices = _inject_seasonal_promo_spikes(
        rng, n, baseline_mean, abs_qty, hour_of_day, is_negative_adjustment, unit_cost_ratio
    )

    n_anom = max(12, int(n * anomaly_rate))
    candidate_indices = np.setdiff1d(np.arange(int(n * 0.25), n), seasonal_indices)
    anom_indices = rng.choice(
        candidate_indices, size=min(n_anom, len(candidate_indices)), replace=False
    )
    _inject_subtle_anomalies(
        rng,
        anom_indices,
        baseline_mean,
        abs_qty,
        hour_of_day,
        is_negative_adjustment,
        unit_cost_ratio,
        is_anomaly,
    )

    if label_noise_rate > 0:
        eval_pool = np.arange(int(n * 0.25), n)
        n_flip = max(1, int(round(len(eval_pool) * label_noise_rate)))
        flip_indices = rng.choice(eval_pool, size=min(n_flip, len(eval_pool)), replace=False)
        is_anomaly[flip_indices] = 1 - is_anomaly[flip_indices]

    return pd.DataFrame(
        {
            "movement_date": pd.to_datetime(movement_dates),
            "abs_qty": round_half_up_array(abs_qty, 2),
            "qty_to_avg_ratio": round_half_up_array(abs_qty / baseline_mean, 4),
            "qty_z_vs_product": round_half_up_array((abs_qty - baseline_mean) / baseline_std, 4),
            "is_negative_adjustment": is_negative_adjustment.astype(int),
            "hour_of_day": hour_of_day.astype(int),
            "unit_cost_ratio": round_half_up_array(unit_cost_ratio, 4),
            "is_anomaly": is_anomaly,
            "data_label": DATASET_LABEL,
        }
    )
