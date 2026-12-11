# Red evidence: prices in different units

Task #37 (F25, US-025, RN-05, RN-13) requires the literal subtraction of the
existing printed unit price and the current ERP table price.

F19 keeps the extracted price in `printedPriceCents` and sends the linked
product unit in `unit`. For a supported metre-to-roll conversion,
`order-proposal.ts` converts the original printed price to an equivalent price
per roll solely for `PRICE_DIFFERS`. The original printed price remains per
metre in the response.

For 120 metres printed at 149 cents per metre and a 50-metre roll listed at
7450 cents, the equivalent prices match. The literal subtraction is -7301
cents across different units. The original printed total is 17880 cents and
the existing ERP total for three rolls is 22350 cents. The existing absence of
`PRICE_DIFFERS` is correct.

The Red test covers the accepted totals, original price, proposed unit and
quantity, and existing alert. The expected value of `priceDifferenceCents` in
this scenario is pending. The planning artifacts still show the earlier raw
subtraction scenario and require an approved revision before that assertion
is written.

A contract decision is needed before Green. Keeping the literal difference
requires a reliable way for consumers to identify unlike units and suppress
the amount as a commercial divergence. Returning null for unlike units
requires an explicit exception to the card formula. Normalizing the
difference requires changing its defined operands or introducing a separate
comparison field. All options can preserve the existing printed price.

## Approved resolution

The task owner approved adding `printedUnit` with the original extracted
value, or null when blank. The literal difference stays as specified, and
the existing alert remains unit-normalized. The updated spec requires the
frontend to show units and avoid highlighting the subtraction across unlike
or unknown units. The revised Red case checks -7301 cents and the original
unit text `metros`. Two additional cases check null for blank original units.
