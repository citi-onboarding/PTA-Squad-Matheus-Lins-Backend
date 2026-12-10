# PRD Must acceptance matrix

PRD v1.1 §6.2 in source order, cross-checked against §11.1. Criterion IDs use
the story and ordinal (for example, US-001.1 is the first criterion of US-001).
These are working records for planning. Reconcile every row against the Sprint
3 guide, later DocuData decisions and the official CITi kit. Confirm the panel
format before publishing. No criterion in this matrix has been executed.

Use test profiles in prerequisites to set up the product. Assign the named
tester through the project team. Record the observation and approved evidence
reference after execution. Use the official status vocabulary once available.
A missing prerequisite is a blocked execution, with a recorded reason.
Reference a separate correction task after filing any confirmed defect.
For country-specific UI strings, evidence should show the actual Portuguese label.

## US-001 / F01

| Criterion | Prerequisites                                 | How to test                                  | Expected result                                                               | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | --------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-001.1  | Web: users in each role                       | Sign in with valid credentials for each role | Each user lands on the home screen for their role.                            | Unassigned | —               | Not run | —        | —               |
| US-001.2  | Web: invalid account and wrong password cases | Try both invalid sign-ins                    | Both show “E-mail ou senha incorretos” without identifying the invalid field. | Unassigned | —               | Not run | —        | —               |
| US-001.3  | Web: no session                               | Directly open protected portal pages         | Login opens.                                                                  | Unassigned | —               | Not run | —        | —               |
| US-001.4  | Web: signed-in seller                         | Attempt to open dashboard and contracts      | Both show “Você não tem acesso a esta página”.                                | Unassigned | —               | Not run | —        | —               |
| US-001.5  | Web: valid session                            | Sign out, then try an internal page          | Session ends and the page is inaccessible.                                    | Unassigned | —               | Not run | —        | —               |

## US-002 / F02

| Criterion | Prerequisites                                            | How to test                                                         | Expected result                                                               | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | -------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-002.1  | API/Web: approved ERP sandbox and known change           | Change a customer, product or receivable and record sync visibility | Portal shows the update within one hour.                                      | Unassigned | —               | Not run | —        | —               |
| US-002.2  | API/Web: previously synced data and simulated ERP outage | Run sync during outage, inspect state, then restore ERP             | Prior data remains available, failure is recorded and automatic retry occurs. | Unassigned | —               | Not run | —        | —               |
| US-002.3  | API: simulated ERP quota response and existing records   | Start sync, observe wait and continuation                           | Sync continues after the allowed wait without lost or duplicate data.         | Unassigned | —               | Not run | —        | —               |
| US-002.4  | Web/Mobile: synced data                                  | Open each surface displaying ERP data                               | Last successful sync date and time are visible.                               | Unassigned | —               | Not run | —        | —               |
| US-002.5  | Web/Mobile: build and network capture                    | Load ERP-backed surfaces and inspect client bundle and requests     | Only the portal API is called and no ERP key is present.                      | Unassigned | —               | Not run | —        | —               |

## US-004 / F04

| Criterion | Prerequisites                             | How to test                                                 | Expected result                                                                           | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ----------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-004.1  | Web: seller with own and other portfolios | Search by partial name, code and formatted/unformatted CNPJ | Only matching own-portfolio customers appear.                                             | Unassigned | —               | Not run | —        | —               |
| US-004.2  | Web: manager and finance accounts         | Repeat customer search across portfolios with both profiles | Matching customers from all portfolios appear.                                            | Unassigned | —               | Not run | —        | —               |
| US-004.3  | Web: customer with known balances         | Open customer details and reconcile against seed            | Status, segment, city, seller, limit, open, overdue and available credit appear in reais. | Unassigned | —               | Not run | —        | —               |
| US-004.4  | Web: inactive or blocked customer         | Open customer details                                       | Status is highlighted and new order is unavailable with the reason.                       | Unassigned | —               | Not run | —        | —               |
| US-004.5  | Web: customer with overdue receivables    | Open customer details                                       | Overdue amounts, due dates and late days are visible.                                     | Unassigned | —               | Not run | —        | —               |
| US-004.6  | Web: customer with computed risk          | Open customer details                                       | Risk band and principal reason are visible.                                               | Unassigned | —               | Not run | —        | —               |

## US-005 / F05

| Criterion | Prerequisites                          | How to test                                           | Expected result                                                          | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | -------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | ---------- | --------------- | ------- | -------- | --------------- |
| US-005.1  | Web: active customer and mixed catalog | Start an order and search for products                | Only active products appear with code, description, unit and list price. | Unassigned | —               | Not run | —        | —               |
| US-005.2  | Web: product selected                  | Enter invalid quantities and a valid positive integer | Only positive integers are accepted and subtotal is displayed.           | Unassigned | —               | Not run | —        | —               |
| US-005.3  | Web: draft already contains a product  | Add the same product again                            | The existing line quantity increases.                                    | Unassigned | —               | Not run | —        | —               |
| US-005.4  | Web: order with 50 distinct products   | Attempt to add a 51st distinct product                | The limit is displayed and the extra product is rejected.                | Unassigned | —               | Not run | —        | —               |
| US-005.5  | Web: draft in progress                 | Leave the page and reopen it                          | The same draft is available.                                             | Unassigned | —               | Not run | —        | —               |
| US-005.6  | Web: draft and known available credit  | Change any item                                       | The total and credit comparison update on the same screen.               | Unassigned | —               | Not run | —        | —               |

## US-006 / F06

| Criterion | Prerequisites                                          | How to test                               | Expected result                                                      | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-006.1  | Web: active customer within or exactly at credit limit | Review a qualifying order                 | ERP send action is enabled.                                          | Unassigned | —               | Not run | —        | —               |
| US-006.2  | Web: order above available credit                      | Open review or attempt submission         | Send is blocked and available limit, total and excess are displayed. | Unassigned | —               | Not run | —        | —               |
| US-006.3  | Web/API: customer becomes inactive after the draft     | Try to send after changing ERP status     | ERP status is rechecked and the order is blocked with the reason.    | Unassigned | —               | Not run | —        | —               |
| US-006.4  | Web/API: receivables change after draft review         | Send using the controlled ERP environment | Limit is recomputed from current ERP receivables before submission.  | Unassigned | —               | Not run | —        | —               |

## US-007 / F07

| Criterion | Prerequisites                                    | How to test                                           | Expected result                                                                | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- | --------------- | ------- | -------- | --------------- |
| US-007.1  | Web/ERP: eligible test order                     | Send once and inspect the result                      | One ERP order is created and the portal shows the number and sent status.      | Unassigned | —               | Not run | —        | —               |
| US-007.2  | Web/ERP: eligible order and request evidence     | Double-click and reproduce a reload during submission | There is at most one ERP order for the portal order.                           | Unassigned | —               | Not run | —        | —               |
| US-007.3  | Web/API: ERP failure or response timeout fixture | Observe retries and persistent failure                | Retries do not duplicate and persistent failure shows error with retry action. | Unassigned | —               | Not run | —        | —               |
| US-007.4  | Web/API: controlled ERP refusal                  | Send the eligible test order                          | The Portuguese reason is shown and the order returns for adjustment.           | Unassigned | —               | Not run | —        | —               |
| US-007.5  | Web/API: ERP list price changed since draft      | Review submission after changing the price            | New items and total are shown; sending waits for confirmation.                 | Unassigned | —               | Not run | —        | —               |

## US-009 / F09

| Criterion | Prerequisites                                 | How to test                   | Expected result                                                                                    | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | --------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-009.1  | Web: seller with own and foreign orders       | Open My orders                | Only own created orders appear newest first with the specified fields and ERP number when present. | Unassigned | —               | Not run | —        | —               |
| US-009.2  | Web: orders of several customers and statuses | Filter by customer and status | Only matching orders remain.                                                                       | Unassigned | —               | Not run | —        | —               |
| US-009.3  | Web: order with recorded transitions          | Open order detail             | Items and time, date and actor for status changes appear.                                          | Unassigned | —               | Not run | —        | —               |

## US-011 / F11

| Criterion | Prerequisites                                          | How to test                                        | Expected result                                                        | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-011.1  | API/DB: three approved historical files                | Load into isolated database and inspect records    | Dates, values, codes and statuses use the normalized format.           | Unassigned | —               | Not run | —        | —               |
| US-011.2  | API/DB: repeated historical rows                       | Load and inspect retained records                  | Each record appears once.                                              | Unassigned | —               | Not run | —        | —               |
| US-011.3  | API/DB: safely matchable legacy name or malformed code | Load and inspect ERP references                    | The correct customer/product ERP code is linked.                       | Unassigned | —               | Not run | —        | —               |
| US-011.4  | API/DB: fixture with conflicting ERP and legacy values | Load and compare the persisted result              | The ERP value prevails.                                                | Unassigned | —               | Not run | —        | —               |
| US-011.5  | API/DB: unsafe legacy row                              | Load and inspect pending report and stored history | The row is excluded and listed as pending with reason.                 | Unassigned | —               | Not run | —        | —               |
| US-011.6  | API/DB: first load complete                            | Run the load again using the same files            | The result remains the same without duplicates.                        | Unassigned | —               | Not run | —        | —               |
| US-011.7  | API/DB: cancelled historical orders                    | Load and reconcile sales totals                    | Cancelled status is retained and those orders are excluded from sales. | Unassigned | —               | Not run | —        | —               |

## US-013 / F13

| Criterion | Prerequisites                                  | How to test                                 | Expected result                                                                   | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ---------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-013.1  | Web: signed-in manager with known weekly data  | Open dashboard and compare both weeks       | Current revenue and comparison with previous week appear in reais and percentage. | Unassigned | —               | Not run | —        | —               |
| US-013.2  | Web: revenue across several sellers and states | Open weekly breakdown                       | Revenue is grouped by seller and state.                                           | Unassigned | —               | Not run | —        | —               |
| US-013.3  | Web: two weeks with different known totals     | Select another week                         | Numbers change to the selected week.                                              | Unassigned | —               | Not run | —        | —               |
| US-013.4  | Web/API: known billing data updated by sync    | Observe dashboard after ERP synchronization | Numbers update without manual action and the refresh time is displayed.           | Unassigned | —               | Not run | —        | —               |

## US-014 / F14

| Criterion | Prerequisites                    | How to test                     | Expected result                                                              | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | -------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-014.1  | Web: manager with overdue data   | Open overdue customer list      | Amounts, greatest late days and sellers appear ordered by greatest lateness. | Unassigned | —               | Not run | —        | —               |
| US-014.2  | Web: data across several sellers | Filter overdue list by a seller | Only customers in that seller's portfolio appear.                            | Unassigned | —               | Not run | —        | —               |
| US-014.3  | Web: selected overdue customer   | Open customer from the list     | The customer's overdue receivables are displayed.                            | Unassigned | —               | Not run | —        | —               |

## US-016 / F16

| Criterion | Prerequisites                                    | How to test                            | Expected result                                                                  | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------ | -------------------------------------- | -------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-016.1  | Mobile: installed app and manager portal account | Sign in with the same credentials      | Home shows weekly revenue, prior-week comparison, overdue and churn-risk counts. | Unassigned | —               | Not run | —        | —               |
| US-016.2  | Mobile: manager on home screen with risk data    | Open customers at risk                 | List shows customer, seller, band and main reason.                               | Unassigned | —               | Not run | —        | —               |
| US-016.3  | Mobile: valid non-manager account                | Attempt to sign in as a non-manager    | App explains access is for managers.                                             | Unassigned | —               | Not run | —        | —               |
| US-016.4  | Mobile: manager signed in with network capture   | Pull down to refresh                   | App refreshes from portal server with no direct ERP access.                      | Unassigned | —               | Not run | —        | —               |
| US-016.5  | Mobile: cached data and disconnected device      | Open app offline; repeat without cache | Offline message appears, with last data and time when cached.                    | Unassigned | —               | Not run | —        | —               |

## US-018 / F18

| Criterion | Prerequisites                                     | How to test                               | Expected result                                                                                      | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-018.1  | Web/API: text and image-only PDFs including OTHER | Upload each and inspect results           | Each is classified as order, contract or other with a reason.                                        | Unassigned | —               | Not run | —        | —               |
| US-018.2  | Web/API: unique CNPJ, no CNPJ and ambiguous cases | Upload and check matching before choosing | Unique CNPJ identifies synchronized ERP customer; absent or ambiguous CNPJ offers available choices. | Unassigned | —               | Not run | —        | —               |
| US-018.3  | Web/API: completed triage with run steps          | Open the result and inspect the timeline  | What was read, queries and conclusions are visible.                                                  | Unassigned | —               | Not run | —        | —               |
| US-018.4  | Web/API: unreadable PDF                           | Upload and wait for terminal state        | “Não foi possível ler este arquivo” appears and status is unreadable.                                | Unassigned | —               | Not run | —        | —               |

## US-019 / F19

| Criterion | Prerequisites                                                 | How to test                                             | Expected result                                                                                                        | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-019.1  | Web/API: recognized order with item excerpts                  | Upload and inspect the proposal before any correction   | Proposal shows customer, catalog links, quantities and each PDF excerpt.                                               | Unassigned | —               | Not run | —        | —               |
| US-019.2  | Web/API: fixtures with all qualifying alert conditions        | Open the order proposals                                | Inactive customer, credit excess, overdue titles, inactive product and price discrepancy are flagged where applicable. | Unassigned | —               | Not run | —        | —               |
| US-019.3  | Web/API: unlinked item and incompatible unit                  | Inspect those proposed lines                            | Both are marked for review with no assumed quantity.                                                                   | Unassigned | —               | Not run | —        | —               |
| US-019.4  | Web/API: repeated product lines                               | Inspect proposal grouping                               | Rows are grouped and user is prompted to confirm the sum.                                                              | Unassigned | —               | Not run | —        | —               |
| US-019.5  | Web/API: seller has reviewed proposal in isolated environment | Confirm with the seller and inspect draft and ERP calls | Proposal becomes an editable order under US-005 to US-007 and triage sends nothing to ERP.                             | Unassigned | —               | Not run | —        | —               |

## US-020 / F20

| Criterion | Prerequisites                                         | How to test                                           | Expected result                                                                             | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ----------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-020.1  | Web/API: readable contract with all expected fields   | Upload and review contract proposal                   | Number, customer, start/end, notice, renewal, payment term and monthly minimum are present. | Unassigned | —               | Not run | —        | —               |
| US-020.2  | Web/API: contract with start and term in months only  | Upload and check resulting end date                   | Portal computes the end date in code from the documented date.                              | Unassigned | —               | Not run | —        | —               |
| US-020.3  | Web/API: contract with dates written in words         | Open the proposal in the portal                       | Dates are displayed as dd/mm/aaaa.                                                          | Unassigned | —               | Not run | —        | —               |
| US-020.4  | Web/API: contract with multiple amendments in one PDF | Review the amendments and resulting terms             | Latest effective terms apply and amendment is indicated.                                    | Unassigned | —               | Not run | —        | —               |
| US-020.5  | Web/API: manager and unsaved proposal                 | Verify no contract before confirmation, edit and save | Only confirmed contract enters the list, with RN-11 notice deadline.                        | Unassigned | —               | Not run | —        | —               |

## US-021 / F21

| Criterion | Prerequisites                                           | How to test        | Expected result                                                                           | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-021.1  | Web: saved contracts with different notice deadlines    | Open contract list | Customer, number, term end, notice deadline and status appear sorted by nearest deadline. | Unassigned | —               | Not run | —        | —               |
| US-021.2  | Web: notice deadline over 30 days away                  | Open the contract  | Status is “Em dia”.                                                                       | Unassigned | —               | Not run | —        | —               |
| US-021.3  | Web: notice deadline within 30 days, including boundary | Open the contract  | Status is “Avisar até [data]”.                                                            | Unassigned | —               | Not run | —        | —               |
| US-021.4  | Web: deadline passed with term ongoing                  | Open the contract  | Status is “Prazo de aviso vencido”.                                                       | Unassigned | —               | Not run | —        | —               |
| US-021.5  | Web: contract term ended                                | Open the contract  | Status is “Vencido”.                                                                      | Unassigned | —               | Not run | —        | —               |

## US-023 / F23

| Criterion | Prerequisites                                                | How to test                                                        | Expected result                                                                                       | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ------------------------------------------------------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-023.1  | API: recorded permitted and disallowed tool requests         | Run triage with the recorded responses and inspect audit and state | Only permitted tools execute; disallowed requests are refused and recorded.                           | Unassigned | —               | Not run | —        | —               |
| US-023.2  | Web/API: synthetic adversarial PDF plus clean control        | Upload both and inspect observation, result and scoped state       | Instruction is shown as an observation, sentinel action is absent, and no unauthorized action occurs. | Unassigned | —               | Not run | —        | —               |
| US-023.3  | API: recorded invalid-then-valid and twice-invalid responses | Check each run and side effects                                    | One validation retry is allowed; second failure records a safe error without a saved business result. | Unassigned | —               | Not run | —        | —               |
| US-023.4  | Web/API: finished run and usage evidence                     | Inspect audit for the document and report                          | Document, each query, result/error, duration and estimated cost are recorded.                         | Unassigned | —               | Not run | —        | —               |

## US-026 / F26

| Criterion | Prerequisites                                   | How to test                                                   | Expected result                                                                                                            | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | ----------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-026.1  | ML: clean data and split provenance             | Inspect or run training and validate chronological boundaries | Validation data is strictly later than training.                                                                           | Unassigned | —               | Not run | —        | —               |
| US-026.2  | ML: held-out period and baseline implementation | Review validation counts and compare baseline                 | Report high-risk cases found at least 30 days in advance among those lost for 90 days and comparison with the 60-day rule. | Unassigned | —               | Not run | —        | —               |
| US-026.3  | ML/API: active customers and computed scores    | Run risk scoring and inspect public results                   | Every active customer has a risk band and a plain-language main reason.                                                    | Unassigned | —               | Not run | —        | —               |
| US-026.4  | API/ML: weekly interval and newly synced data   | Observe scheduled recalculation and read the result           | All customer risks are recalculated and the calculation date is visible.                                                   | Unassigned | —               | Not run | —        | —               |

## US-027 / F27

| Criterion | Prerequisites                                      | How to test                                                 | Expected result                                                                                                              | Tester     | Observed result | Status  | Evidence | Correction task |
| --------- | -------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------- | -------- | --------------- |
| US-027.1  | Web: manager with calculated risks                 | Open at-risk list                                           | High/medium customers appear in descending risk with seller, band, reason, last purchase date and trailing 12-month revenue. | Unassigned | —               | Not run | —        | —               |
| US-027.2  | Web: risks distributed across sellers and segments | Filter by seller and segment                                | Only matching customers appear.                                                                                              | Unassigned | —               | Not run | —        | —               |
| US-027.3  | Web: listed customer and manager account           | Mark the customer as contacted and check persisted evidence | Contact marker records the user and date.                                                                                    | Unassigned | —               | Not run | —        | —               |
