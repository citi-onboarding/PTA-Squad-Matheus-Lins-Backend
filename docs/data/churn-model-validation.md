# Churn model validation

Validation of the first DistriLux churn model (F26, US-026, task #25) against
the rule "more than 60 days without buying", for the homologation.

- OpenSpec change: `openspec/changes/f26-churn-model/`
- Model: `ml/churn_model/model.json`, version `churn-logreg-2026-12-08`
- Reproduce: `python -m churn_model train` (see [Reproduce](#reproduce))
- Privacy: aggregates only. No customer code, name or CNPJ is copied here.

## Como a conta foi feita (leitura para a homologação)

**Por evento, até 30 dias antes.** Um cliente "vira churn" no dia em que
completa 90 dias sem pedido faturado (o dia T). Cada vez que isso aconteceu no
período de validação é um evento. O modelo calcula o risco de todos os clientes
todo domingo, como vai fazer em produção. Ele **acerta o evento** se marcou o
cliente como risco alto em algum domingo até T−30, ou seja, com pelo menos 30
dias de aviso.

**Por que a regra dos 60 dias aparece com no máximo 29 dias de aviso.** A regra
só aponta um cliente no dia 61 sem comprar. Do dia 61 ao dia 90 são 29 dias.
Então a regra entra nos mesmos eventos, com o aviso que ela de fato dá: 29
dias. Ela nunca consegue avisar com 30 dias de antecedência, por definição.

**O que é a precisão e por que ela está aqui.** Precisão é: dos clientes
apontados como risco alto (pelo modelo ou pela regra), quantos realmente
ficaram 90 dias sem comprar. Ela mede o alarme falso. Sem ela, quem marcasse
todo mundo como risco alto acertaria 100% dos eventos. A regra também acerta
quase todo evento, porque todo cliente que chega a 90 dias passou pelo dia 61.
O modelo só "supera a regra" se achar pelo menos 70% dos eventos com 30 dias de
aviso **sem** ter precisão menor que a da regra.

Esta forma de contar é uma decisão interna do PM de 2026-12-08: o PRD diz o que
medir, não como contar.

## Summary

**The goal was not met.** On the validation period the model found **0 of 9**
churn events 30 days ahead (the goal is 70%). With the chosen cut-off, its
precision was 13.8%, against 24.4% for the 60-day rule.

| Method                    | Events found 30 days ahead | Events flagged before T | Median warning | Flags | Correct flags | Precision |
| ------------------------- | -------------------------: | ----------------------: | -------------: | ----: | ------------: | --------: |
| Model (high cut-off 0.39) |                0 of 9 (0%) |                  1 of 9 |        15 days |    29 |             4 |     13.8% |
| Rule "more than 60 days"  |                0 of 9 (0%) |                  9 of 9 |        29 days |    41 |            10 |     24.4% |

- Churn is rare in this history. The median interval between two invoiced
  purchases of a customer is 11 days, and only 0.7% of the intervals exceed 90
  days. The validation period holds 9 events.
- No cut-off reaches the rule's precision. The model can find most events 30
  days ahead only by flagging many more customers than the rule: at a cut-off
  of 0.03 it finds 7 of 9 (78%), with a precision of 5.9%. See
  [The cost of reaching the goal](#the-cost-of-reaching-the-goal).

## Data

| Item                  | Value                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Source                | Disposable local copy of the portal database, loaded on 2026-12-08 (history load and one ERP sync)                    |
| Purchases             | Legacy invoiced orders from 2025-01-02 to 2026-09-30; ERP receivables issued from 2026-10-01 (decision of 2026-12-02) |
| Order coverage        | 2025-01-01 to 2026-12-07 (the day before the clean receivable sync of 2026-12-08)                                     |
| Training              | 1,408 customer-month rows of the #13 dataset, references up to 2025-12-31; churn rate 5.2%                            |
| Validation references | 32 Sundays, 2026-05-03 to 2026-12-06                                                                                  |
| Validation events     | 9 (day T between 2026-06-02 and 2026-12-07)                                                                           |

The history load read 15,359 order rows and loaded 15,325; it read 8,313
spreadsheet receivables and loaded 7,955. The ERP sync read 120 customers, 60
products and 544 receivables, with no rejected record.

## Model

- L2 logistic regression (scikit-learn 1.9.1, C = 1) on the #13 features at
  each month end of 2025. Before fitting:
  - a missing value takes the training median;
  - counts and amounts become `log1p`;
  - variations are clipped to −100%…300%;
  - every input is standardised.
- The 12-month variation is left out: it needs 24 months of history, and no
  training row has it.
- The probabilities are scored at every validation Sunday with the #13
  definitions, so the validation matches the weekly production run.

Standardised coefficients (positive: more risk; intercept −3.796):

| Variable                     |              Coefficient |
| ---------------------------- | -----------------------: |
| Days since the last order    |                    0.988 |
| Orders in 3 / 6 / 12 months  | −0.409 / −0.368 / −0.507 |
| Amount in 3 / 6 / 12 months  |    0.262 / 0.149 / 0.484 |
| Variation in 3 / 6 months    |           −0.065 / 0.298 |
| Mean / maximum payment delay |           −0.381 / 0.382 |
| Share of late titles         |                    0.136 |

Days without buying and the number of orders weigh most, in the expected
direction. The amount and variation windows move together with the order
counts, so some of their signs are counterintuitive. For that reason a
variable explains a customer's band only when its value also reads in the
band's direction (see [Main reasons](#main-reasons)).

## Cut-offs

| Cut-off |  Value | How it was chosen                                                                                                                                                                                |
| ------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| High    |   0.39 | The threshold with the most events found 30 days ahead among those with a precision at least the rule's. No threshold reached the rule's 24.4%, so the one with the highest precision was taken. |
| Medium  | 0.0518 | The training churn rate: above it, the customer is more at risk than the average.                                                                                                                |

The cut-offs were chosen and measured on the same validation period, as the
task asks. That makes the numbers somewhat optimistic.

### The cost of reaching the goal

Every candidate high cut-off, from the training report (selected rows):

| High cut-off | Events found 30 days ahead | Precision |
| -----------: | -------------------------: | --------: |
|         0.01 |               8 of 9 (89%) |      2.8% |
|         0.02 |               8 of 9 (89%) |      4.6% |
|         0.03 |               7 of 9 (78%) |      5.9% |
|         0.04 |               4 of 9 (44%) |      6.8% |
|         0.05 |               4 of 9 (44%) |      7.7% |
|         0.08 |               2 of 9 (22%) |      8.7% |
|         0.13 |               2 of 9 (22%) |     10.8% |
|         0.20 |               1 of 9 (11%) |      8.5% |
|         0.39 |                0 of 9 (0%) |     13.8% |

The rule's precision is 24.4%. Choosing a lower high cut-off to reach 70% is a
decision for the PM and the client: it means more customers in the HIGH band
who would not have stopped buying.

### Halves of the validation period

| Half                                | Events | Model found 30 days ahead | Model precision | Rule flagged |  Rule precision |
| ----------------------------------- | -----: | ------------------------: | --------------: | -----------: | --------------: |
| References 2026-05-03 to 2026-08-16 |      6 |                         0 | 27.3% (3 of 11) |       6 of 6 | 29.2% (7 of 24) |
| References 2026-08-23 to 2026-12-06 |      3 |                         0 |  5.0% (1 of 20) |       3 of 3 | 17.6% (3 of 17) |

## Main reasons

Each row states, in Portuguese, the customer's own value for the variable that
weighed most toward its band. Only variables whose value reads in the band's
direction qualify (owner decision of 2026-12-08):

- toward risk: more days without buying, fewer orders or less value than
  usual, a fall in purchases, or payment delays above usual;
- against risk: the opposite, except payment delays, which never explain a LOW
  band.

When nothing qualifies, the reason is the days since the last order.

## First weekly scoring (disposable database)

The scoring role ran `python -m churn_model score` for the week of 2026-12-07
(features at 2026-12-06):

- **First run:** 103 rows, one per ACTIVE customer: 9 HIGH, 19 MEDIUM and 75
  LOW. No customer was skipped for insufficient history.
- **Second run in the same week:** `0 rows written, 103 already present`.

| Band   | Reason template                                            | Rows |
| ------ | ---------------------------------------------------------- | ---: |
| HIGH   | "Fez N pedidos nos últimos N meses."                       |    5 |
| HIGH   | "Último pedido há N dias."                                 |    3 |
| HIGH   | "Atrasou um pagamento em até N dias nos últimos 12 meses." |    1 |
| MEDIUM | "Fez N pedidos nos últimos N meses."                       |   11 |
| MEDIUM | "Atrasou um pagamento em até N dias nos últimos 12 meses." |    6 |
| MEDIUM | "Último pedido há N dias."                                 |    2 |
| LOW    | "Fez N pedidos nos últimos N meses."                       |   47 |
| LOW    | "Último pedido há N dias."                                 |   19 |
| LOW    | "Comprou N% mais nos últimos N meses."                     |    9 |

## Limitations

- **Few events.** 9 events make every percentage unstable: one event is 11
  points.
- **Optimistic cut-offs.** The cut-offs were chosen and measured on the same
  period. The second half, with fewer events, is weaker than the first.
- **One snapshot.** The data are the cleaned snapshot of 2026-12-08: corrected
  facts can change historical rows (see the #13 limitations in
  `ml/README.md`).
- **Monthly training, weekly scoring.** The model learns from month ends and
  scores every Sunday. The features have the same definitions; only the
  reference day differs.

## Reproduce

From `ml/`, with `DATABASE_URL` set to an authorized copy of the portal
database:

```sh
python -m churn_model train \
  --order-coverage-start 2025-01-01 --order-coverage-end 2026-12-07 \
  --payment-coverage-start 2025-01-01 --payment-coverage-end 2026-12-07 \
  --validation-month 2026-05 --version churn-logreg-2026-12-08 \
  --model-output churn_model/model.json --report-output data/raw/churn-model-report.json
```

The report JSON stays in the ignored `ml/data/raw/`. It holds only the
aggregates shown here.
