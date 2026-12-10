"""The trained model as plain data: the early rule with payment and purchase signals (ADR 0019).

HIGH: at least `recency_cutoff_days` without buying and at least one signal: a recent payment
delay above `delay_cutoff_days`, an overdue open title, or days without buying above
`interval_ratio_cutoff` times the usual purchase interval. MEDIUM: at least `recency_cutoff_days`
without buying otherwise. LOW: the rest. A customer already 90 days without buying (lost,
RN-18) stays HIGH with probability 1, so it never leaves the risk list. The probability of each
band is its rate of reaching 90 days in training.
"""

import json
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from churn_model.reasons import main_reason

DEFAULT_MODEL = Path(__file__).with_name("model.json")
LOST_DAYS = 90
# The last weekly reference that still warns 30 days before day 90: one week before day 60.
RECENCY_CUTOFF_DAYS = LOST_DAYS - 30 - 6
BANDS = ("HIGH", "MEDIUM", "LOW")


def high_signal(
    inputs: dict, *, delay_cutoff: float, overdue_title: bool = False,
    interval_ratio_cutoff: float | None = None,
) -> str | None:
    """The first HIGH signal met, in order: payment delay, overdue open title, usual interval.
    Without `overdue_title` and `interval_ratio_cutoff`, only the delay counts."""
    delay = inputs["recent_delay_days"]
    if delay is not None and delay > delay_cutoff:
        return "delay"
    if overdue_title and inputs.get("overdue_title"):
        return "overdue"
    interval = inputs.get("usual_interval_days")
    ratio_met = interval_ratio_cutoff is not None and interval
    if ratio_met and inputs["recency_days"] > interval_ratio_cutoff * interval:
        return "interval"
    return None


def band(
    inputs: dict, *, recency_cutoff: int, delay_cutoff: float, overdue_title: bool = False,
    interval_ratio_cutoff: float | None = None,
) -> str:
    recency = inputs["recency_days"]
    if recency >= LOST_DAYS:
        return "HIGH"
    if recency < recency_cutoff:
        return "LOW"
    signal = high_signal(inputs, delay_cutoff=delay_cutoff, overdue_title=overdue_title,
                         interval_ratio_cutoff=interval_ratio_cutoff)
    return "HIGH" if signal else "MEDIUM"


@dataclass(frozen=True)
class Prediction:
    probability: float
    band: str
    reason: str


@dataclass(frozen=True)
class ChurnModel:
    version: str
    recency_cutoff: int
    delay_cutoff: float
    delay_titles: int
    overdue_title: bool
    interval_ratio_cutoff: float
    probabilities: dict
    order_coverage_start: date
    payment_coverage_start: date

    @classmethod
    def from_dict(cls, data: dict) -> "ChurnModel":
        probabilities = {name: float(data["probabilities"][name]) for name in BANDS}
        if not all(0 <= value <= 1 for value in probabilities.values()):
            raise ValueError("Band probabilities must be between 0 and 1.")
        return cls(
            version=data["version"],
            recency_cutoff=int(data["recency_cutoff_days"]),
            delay_cutoff=float(data["delay_cutoff_days"]),
            delay_titles=int(data["delay_titles"]),
            overdue_title=bool(data["overdue_title"]),
            interval_ratio_cutoff=float(data["interval_ratio_cutoff"]),
            probabilities=probabilities,
            order_coverage_start=date.fromisoformat(data["order_coverage_start"]),
            payment_coverage_start=date.fromisoformat(data["payment_coverage_start"]),
        )

    @classmethod
    def load(cls, path: Path = DEFAULT_MODEL) -> "ChurnModel":
        return cls.from_dict(json.loads(path.read_text(encoding="utf-8")))

    def signals(self) -> dict:
        return {"delay_cutoff": self.delay_cutoff, "overdue_title": self.overdue_title,
                "interval_ratio_cutoff": self.interval_ratio_cutoff}

    def predict(self, inputs: dict) -> Prediction:
        label = band(inputs, recency_cutoff=self.recency_cutoff, **self.signals())
        probability = 1.0 if inputs["recency_days"] >= LOST_DAYS else self.probabilities[label]
        signal = high_signal(inputs, **self.signals())
        return Prediction(probability, label, main_reason(inputs, label, signal))
