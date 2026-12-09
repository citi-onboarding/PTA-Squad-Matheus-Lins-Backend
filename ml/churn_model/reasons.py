"""The main reason of a risk band, in plain Portuguese, from the customer's own values (design D5)."""

import re


def plural(count: int | float, singular: str, plural_form: str) -> str:
    return singular if count == 1 else plural_form


def number(value: float) -> str:
    """Integers without decimals, other values with one decimal and a comma."""
    rounded = round(value, 1)
    return str(int(rounded)) if rounded == int(rounded) else f"{rounded:.1f}".replace(".", ",")


def reais(cents: int) -> str:
    whole, part = divmod(int(cents), 100)
    return f"R$ {whole:,}".replace(",", ".") + f",{part:02d}"


def describe(name: str, value) -> str:
    amount = float(value)
    window = re.search(r"_(\d+)m$", name)
    months = f"nos últimos {window.group(1)} meses" if window else ""
    if name == "recency_days":
        days = int(amount)
        return f"Último pedido há {days} {plural(days, 'dia', 'dias')}."
    if name.startswith("purchase_count_"):
        count = int(amount)
        return f"Fez {count} {plural(count, 'pedido', 'pedidos')} {months}."
    if name.startswith("purchase_value_cents_"):
        return f"Comprou {reais(int(amount))} {months}."
    if name.startswith("purchase_value_change_pct_"):
        percent = round(abs(amount))
        if percent == 0:
            return f"Comprou o mesmo valor do período anterior {months}."
        return f"Comprou {percent}% {'menos' if amount < 0 else 'mais'} {months}."
    if name == "payment_delay_mean_days_12m":
        return f"Atrasou os pagamentos em média {number(amount)} {plural(amount, 'dia', 'dias')} {months}."
    if name == "payment_delay_max_days_12m":
        days = int(amount)
        return f"Atrasou um pagamento em até {days} {plural(days, 'dia', 'dias')} {months}."
    if name == "late_payment_pct_12m":
        return f"Pagou {round(amount)}% dos títulos com atraso {months}."
    raise ValueError(f"No reason template for {name}.")


# The direction in which a value above the training mean reads, by variable prefix: +1 toward
# risk, −1 against it. Payment variables read only toward risk (never a LOW reason).
ABOVE_MEAN_READS = (
    ("recency_days", 1),
    ("purchase_count_", -1),
    ("purchase_value_cents_", -1),
    ("payment_", 1),
    ("late_", 1),
)


def reads_toward_risk(name: str, value, deviation: float) -> bool | None:
    """Whether the value reads toward risk (True), against it (False), or neither (None).

    `deviation` is the value's standardised distance from the training mean. A purchase change
    reads by its own sign instead.
    """
    if name.startswith("purchase_value_change_pct_"):
        amount = float(value)
        return None if amount == 0 else amount < 0
    direction = next((sign for prefix, sign in ABOVE_MEAN_READS if name.startswith(prefix)), 0)
    if deviation == 0 or direction == 0:
        return None
    toward_risk = direction * deviation > 0
    if name.startswith(("payment_", "late_")) and not (toward_risk and float(value) > 0):
        return None
    return toward_risk


def main_reason(
    features: dict, contributions: dict[str, float], band: str, deviations: dict[str, float],
) -> str:
    """The variable that weighed most toward the band, among those the customer has whose value
    also reads in the band's direction; otherwise the days since the last order.

    HIGH and MEDIUM take the largest contribution toward risk; LOW the largest against it.
    """
    toward_risk = band != "LOW"
    sign = 1 if toward_risk else -1
    candidates = [
        name for name in contributions
        if features.get(name) is not None
        and sign * contributions[name] > 0
        and reads_toward_risk(name, features[name], deviations.get(name, 0.0)) is toward_risk
    ]
    if not candidates:
        return describe("recency_days", features["recency_days"])
    name = max(candidates, key=lambda item: (sign * contributions[item], item))
    return describe(name, features[name])
