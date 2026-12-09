"""F26 / US-026 (#25): churn model training, validation against the 60-day rule, and weekly scoring.

Scoring needs only the standard library and psycopg2, so it runs inside the API image
(ADR 0018). Training also needs scikit-learn and is imported only by the `train` command.
"""
