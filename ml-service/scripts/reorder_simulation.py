"""Simulation of a periodic-review reorder policy on weekly demand (H1).

Each week the policy reviews stock and orders up to a level S: the order covers S minus stock on
hand and on order, and arrives ``lead_weeks`` later. Unmet demand is backordered. A week is a
stockout when stock at its end is negative. Measured per policy, after a warm-up of
``lead_weeks + 1`` weeks so the first order has arrived:

- cycle service level: share of weeks with no stockout (what a quantile at level p targets);
- fill rate: share of demand met from stock;
- average stock held: mean of on-hand stock at the start and end of each week.

Policies map (weekly history before week t, lead weeks) to S, so they see only the past.
"""

import math
from collections import defaultdict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from app.lead_time_quantile import weekly_level

# (weekly history before the review week, lead weeks, sku key, review week index) -> S.
OrderUpTo = Callable[[list[float], int, str, int], float]


@dataclass
class Tally:
    """Totals over simulated weeks; merged across SKUs per stratum."""

    weeks: int = 0
    stockout_weeks: int = 0
    demand: float = 0.0
    backordered: float = 0.0
    stock_sum: float = 0.0
    level_sum: float = 0.0

    def add(self, other: "Tally") -> None:
        """Add another tally's totals to this one."""
        self.weeks += other.weeks
        self.stockout_weeks += other.stockout_weeks
        self.demand += other.demand
        self.backordered += other.backordered
        self.stock_sum += other.stock_sum
        self.level_sum += other.level_sum

    def summary(self) -> dict[str, float | int]:
        """Cycle service, fill rate, average stock, and stock in weeks of demand."""
        avg_stock = self.stock_sum / self.weeks if self.weeks else 0.0
        mean_level = self.level_sum / self.weeks if self.weeks else 0.0
        return {
            "cycle_service": round(1 - self.stockout_weeks / self.weeks, 4) if self.weeks else 0,
            "fill_rate": round(1 - self.backordered / self.demand, 4) if self.demand else 1.0,
            "avg_stock": round(avg_stock, 2),
            "weeks_of_stock": round(avg_stock / mean_level, 3) if mean_level > 0 else 0.0,
            "weeks": self.weeks,
        }


def simulate_sku(
    qty: Sequence[float],
    window: tuple[int, int],
    lead_weeks: int,
    order_up_to: Callable[[int], float],
    level_of: Callable[[int], float],
) -> Tally:
    """One SKU over weeks [start, end): orders up to ``order_up_to(t)`` at each review week t."""
    start, end = window
    pipeline: dict[int, float] = defaultdict(float)
    net = float(math.ceil(order_up_to(start)))
    tally = Tally()
    warm_up = start + lead_weeks + 1
    for t in range(start, end):
        net += pipeline.pop(t, 0.0)
        target = float(math.ceil(max(0.0, order_up_to(t))))
        position = net + sum(pipeline.values())
        if target > position:
            pipeline[t + lead_weeks] += target - position
        before = net
        demand = float(qty[t])
        net -= demand
        if t < warm_up:
            continue
        tally.weeks += 1
        tally.stockout_weeks += int(net < 0)
        tally.demand += demand
        tally.backordered += max(0.0, -net) - max(0.0, -before)
        tally.stock_sum += (max(0.0, before) + max(0.0, net)) / 2
        tally.level_sum += max(level_of(t), 0.0)
    return tally


def simulate(
    cases: Mapping[str, Sequence[tuple[str, list[float]]]],
    policy: OrderUpTo,
    window: tuple[int, int],
    lead_weeks_options: Sequence[int],
    history_of: Callable[[list[float]], list[float]],
) -> dict[str, dict[str, float | int]]:
    """Per stratum, the policy's results over every (SKU, lead time) case in the window."""
    out: dict[str, dict[str, float | int]] = {}
    start, end = window
    for stratum, skus in cases.items():
        total = Tally()
        for sku, qty in skus:

            def level_of(t: int, qty: list[float] = qty) -> float:
                return weekly_level(history_of(qty[:t]))

            for lead in lead_weeks_options:

                def target_at(
                    t: int, lead: int = lead, qty: list[float] = qty, sku: str = sku
                ) -> float:
                    return policy(history_of(qty[:t]), lead, sku, t)

                total.add(simulate_sku(qty, (start, end), lead, target_at, level_of))
        out[stratum] = total.summary()
    return out


def normal_rule(z: float) -> OrderUpTo:
    """The simple safety-stock rule: mean + z * sd of weekly demand over lead + review weeks."""

    def order_up_to(history: list[float], lead: int, _sku: str, _t: int) -> float:
        recent = np.asarray(history[-52:], dtype=float)
        if len(recent) < 2:
            return float(recent.sum())
        weeks = lead + 1
        return float(recent.mean() * weeks + z * recent.std(ddof=1) * math.sqrt(weeks))

    return order_up_to


def z_for_service(
    run: Callable[[OrderUpTo], dict[str, dict[str, float | int]]],
    stratum: str,
    target: float,
    lo: float = -1.0,
    hi: float = 6.0,
    steps: int = 18,
) -> tuple[float, dict[str, float | int]]:
    """The smallest z at which the normal rule reaches ``target`` cycle service (bisection)."""
    best = run(normal_rule(hi))[stratum]
    for _ in range(steps):
        mid = (lo + hi) / 2
        result = run(normal_rule(mid))[stratum]
        if float(result["cycle_service"]) >= target:
            hi, best = mid, result
        else:
            lo = mid
    return round(hi, 3), best


def results_table(rows: Mapping[str, Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Flatten {policy: {stratum: summary}} to rows for a report."""
    return [
        {"policy": policy, "stratum": stratum, **summary}
        for policy, by_stratum in rows.items()
        for stratum, summary in by_stratum.items()
    ]
