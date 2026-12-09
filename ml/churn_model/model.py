"""The trained model as plain data: preprocessing, logistic coefficients and cut-offs (design D1)."""

import json
import math
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from churn_model.reasons import main_reason

DEFAULT_MODEL = Path(__file__).with_name("model.json")
PERCENT_RANGE = (-100.0, 300.0)


def band(probability: float, *, high: float, medium: float) -> str:
    if probability >= high:
        return "HIGH"
    return "MEDIUM" if probability >= medium else "LOW"


def transform(kind: str, value: float) -> float:
    if kind == "identity":
        return value
    if kind == "log1p":
        return math.log1p(max(value, 0.0))
    if kind == "clip_pct":
        return min(max(value, PERCENT_RANGE[0]), PERCENT_RANGE[1])
    raise ValueError(f"Unknown transform {kind}.")


@dataclass(frozen=True)
class Prediction:
    probability: float
    band: str
    reason: str


@dataclass(frozen=True)
class ChurnModel:
    version: str
    intercept: float
    features: tuple[dict, ...]
    high: float
    medium: float
    order_coverage_start: date
    payment_coverage_start: date

    @classmethod
    def from_dict(cls, data: dict) -> "ChurnModel":
        return cls(
            version=data["version"],
            intercept=float(data["intercept"]),
            features=tuple(data["features"]),
            high=float(data["cutoffs"]["high"]),
            medium=float(data["cutoffs"]["medium"]),
            order_coverage_start=date.fromisoformat(data["order_coverage_start"]),
            payment_coverage_start=date.fromisoformat(data["payment_coverage_start"]),
        )

    @classmethod
    def load(cls, path: Path = DEFAULT_MODEL) -> "ChurnModel":
        return cls.from_dict(json.loads(path.read_text(encoding="utf-8")))

    def deviations(self, features: dict) -> dict[str, float]:
        """Each standardised value: its distance from the training mean in standard deviations.
        A missing value takes the training median."""
        result = {}
        for feature in self.features:
            raw = features.get(feature["name"])
            value = (
                float(feature["median"]) if raw is None
                else transform(feature["transform"], float(raw))
            )
            result[feature["name"]] = (value - feature["mean"]) / feature["scale"]
        return result

    def contributions(self, features: dict, deviations: dict[str, float] | None = None) -> dict[str, float]:
        """Coefficient times the standardised value."""
        if deviations is None:
            deviations = self.deviations(features)
        return {feature["name"]: feature["coefficient"] * deviations[feature["name"]]
                for feature in self.features}

    def probability(self, features: dict, contributions: dict[str, float] | None = None) -> float:
        if contributions is None:
            contributions = self.contributions(features)
        logit = self.intercept + sum(contributions.values())
        # Both forms of the logistic function, so a large |logit| never overflows math.exp.
        if logit >= 0:
            return 1 / (1 + math.exp(-logit))
        return math.exp(logit) / (1 + math.exp(logit))

    def predict(self, features: dict) -> Prediction:
        deviations = self.deviations(features)
        contributions = self.contributions(features, deviations)
        probability = self.probability(features, contributions)
        label = band(probability, high=self.high, medium=self.medium)
        return Prediction(probability, label, main_reason(features, contributions, label, deviations))
