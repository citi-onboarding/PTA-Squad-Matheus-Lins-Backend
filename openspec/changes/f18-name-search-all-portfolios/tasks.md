## 1. SDD

- [x] 1.1 Write the proposal, the `document-triage` delta (customer options and customer outside the portfolio), the design, and these tasks; run `pnpm exec openspec validate f18-name-search-all-portfolios --strict`
- [x] 1.2 Checkpoint with the user on the specification before Red

## 2. Red

- [x] 2.1 Developer writes the unit tests of the customer identification: whole legal name and longer name of another portfolio offered with the owner; partial and generic names of another portfolio not offered; own portfolio unchanged; manager unchanged
- [x] 2.2 Developer writes the route tests: a seller's document without CNPJ gets another portfolio's customer as an option with `outsidePortfolio: true` and no credit data; choosing it keeps the customer outside the portfolio and confirming answers `404`; the existing "partial name" test still offers no other portfolio
- [x] 2.3 Run the narrow tests and confirm they fail on assertions

## 3. Green

- [x] 3.1 Implement the minimum: the identification tells own-portfolio customers from others and offers the others only on the whole-legal-name test
- [x] 3.2 Run the narrow tests, then `pnpm test`

## 4. Refactor

- [x] 4.1 Clarify names and comments (ADR 0015 references in code, OpenAPI descriptions) without changing behavior
- [x] 4.2 Run `pnpm typecheck`, `pnpm lint`, and `pnpm test`

## 5. Consolidation

- [x] 5.1 Write ADR 0022 (supersedes ADR 0015 and restates what still holds), set ADR 0015 to superseded by ADR 0022, and update the ADR index
- [x] 5.2 Write `docs/changes/f18-name-search-all-portfolios.md` from the template and update the index
- [x] 5.3 Run the repository gates (`citi-verify-scope`) and `pnpm exec openspec validate --all --strict`
- [ ] 5.4 Optional manual check with `PC-2026-1187.pdf` against the local database (spends the AI key: ask first)
- [ ] 5.5 Archive only after `f18-triage-type-customer` is archived, and only with its own confirmation
