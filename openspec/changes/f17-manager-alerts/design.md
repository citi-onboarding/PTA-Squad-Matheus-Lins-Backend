## Context

The orders module already reads current finance orders and selects the latest
matching history row by descending history ID. Its finance queue also loads
credit data and is restricted to FINANCE. The contracts module already
provides an independently authenticated manager feed.

## Goals / Non-Goals

- Reuse the orders module's history selection and the shared role guard.
- Keep the response limited to the approved mobile contract.
- Keep both existing APIs compatible and avoid new persistence or ERP calls.

## Decisions

- Compose a manager route backed by the orders module. Reusing the finance
  HTTP endpoint would require changing its access policy and would expose
  credit fields irrelevant to the alerts.
- Start with a read projection of current status, latest finance entry, and
  approved display fields. The alert read does not need receivables or
  finance justification.
- Pass the injected clock into a pure business-time calculation. Use Recife local
  weekdays and compare elapsed business milliseconds strictly against one day.
  Report completed business days in the response. Keep the recorded timestamp
  for display even when the weekend start is normalized for the calculation.
- Task #34 presents missing history as forwarded at the evaluation time, which
  gives it zero wait. Omit those rows from alerts without serializing a
  fallback timestamp.
- Validate the response with Zod and generate its OpenAPI description from
  the same schema.

## Risks / Trade-offs

- An older history row can overstate wait time. Cover repeat entries with a
  persistence-level scenario.
- A weekday boundary can differ from UTC. Cover an instant whose UTC date and
  Recife date differ.
- The mobile screen consumes two independent feeds. Reuse the contract
  notice API and the existing authenticated mobile client during mobile work.

## Migration Plan

Deploy the additive API before enabling its use in mobile. This change
introduces no database migration.
