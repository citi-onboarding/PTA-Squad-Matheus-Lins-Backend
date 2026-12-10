"""The main reason of a risk band, in plain Portuguese, from the customer's own values (RN-20,
ADR 0019)."""

LOST_DAYS = 90


def plural(count: float, singular: str, plural_form: str) -> str:
    return singular if count == 1 else plural_form


def number(value: float) -> str:
    """Integers without decimals, other values with one decimal and a comma."""
    rounded = round(value, 1)
    return str(int(rounded)) if rounded == int(rounded) else f"{rounded:.1f}".replace(".", ",")


def days(value: float) -> str:
    return f"{number(value)} {plural(round(value, 1), 'dia', 'dias')}"


def main_reason(inputs: dict, band: str, signal: str | None = "delay") -> str:
    """HIGH: days without buying and its first signal (payment delay, overdue open title or usual
    interval). MEDIUM: days without buying and,
    when known, the usual purchase interval. LOW: the last order and the usual interval. A lost
    customer (90 days or more) says it has passed the 90-day limit."""
    recency = int(inputs["recency_days"])
    interval = inputs.get("usual_interval_days")
    since = f"Está há {days(recency)} sem comprar"
    if recency >= LOST_DAYS:
        return f"{since} e já passou do prazo de {LOST_DAYS} dias."
    if band == "HIGH" and signal == "overdue":
        return f"{since} e tem título vencido sem pagamento."
    if band == "HIGH" and signal == "interval":
        ratio = number(recency / interval)
        return f"{since}, {ratio} vezes o seu intervalo habitual de {days(round(interval))}."
    if band == "HIGH":
        delay = inputs["recent_delay_days"]
        return f"{since} e pagou os últimos títulos com {days(delay)} de atraso, em média."
    usual = days(round(interval)) if interval is not None else None
    if band == "MEDIUM":
        return f"{since}; costumava comprar a cada {usual}." if usual else f"{since}."
    last = f"Último pedido há {days(recency)}"
    return f"{last}; costuma comprar a cada {usual}." if usual else f"{last}."
