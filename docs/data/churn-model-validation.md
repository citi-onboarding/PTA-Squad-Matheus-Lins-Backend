# Churn model validation

Validation of the DistriLux churn model (F26, US-026, task #25) against the
rule "more than 60 days without buying", for the homologation.

- Decision: [ADR 0019](../adr/0019-churn-early-rule-with-signals.md)
- OpenSpec change: `openspec/changes/f26-churn-model/`
- Model: `ml/churn_model/model.json`, version `churn-signals-2026-12-09`
- Reproduce: `python -m churn_model train` (see [Reproduce](#reproduce))
- Privacy: aggregates only. No customer code, name or CNPJ is copied here.

## Como a conta foi feita (leitura para a homologação)

**Por evento, até 30 dias antes.** Um cliente "vira churn" no dia em que
completa 90 dias sem pedido faturado (o dia T). Cada vez que isso aconteceu no
período de validação é um evento. O modelo calcula o risco de todos os clientes
todo domingo, como vai fazer em produção. Ele **acerta o evento** se marcou o
cliente como risco alto em algum domingo até T−30, ou seja, com pelo menos 30
dias de aviso.

**Por que a regra dos 60 dias nunca avisa com 30 dias.** Avisar 30 dias antes
do dia 90 é avisar com no máximo 60 dias sem compra. A regra só aponta o
cliente no dia 61. Do dia 61 ao dia 90 são 29 dias: ela chega uma semana
atrasada, por definição.

**Por que o modelo olha a partir de 54 dias.** Com o cálculo semanal, todo
cliente passa por exatamente um domingo entre 54 e 60 dias sem comprar. Esse
domingo é a única chance de avisar a tempo. O modelo separa, nesse grupo, quem
volta de quem some, usando três sinais: atraso nos pagamentos (a hipótese do
PRD, seção 2.4), boleto vencido em aberto e cliente frequente que parou de
comprar.

**O que é a precisão e por que ela está aqui.** Precisão é: dos clientes
apontados como risco alto (pelo modelo ou pela regra), quantos realmente
ficaram 90 dias sem comprar. Ela mede o alarme falso. Sem ela, quem marcasse
todo mundo como risco alto acertaria 100% dos eventos. O modelo só "supera a
regra" se achar pelo menos 70% dos eventos com 30 dias de aviso **sem** ter
precisão menor que a da regra.

Esta forma de contar é uma decisão interna do PM de 2026-12-08: o PRD diz o que
medir, não como contar.

## Summary

**The goal was met on the #25 validation period.** The model found **7 of 9**
churn events 30 days ahead (78%; the goal is 70%), with **28.6%** precision
against **24.4%** for the 60-day rule as counted by the PM. The rule finds none
30 days ahead.

| Method                                              | Found 30 days ahead | Flagged before T | Median warning | Flags | Correct | Precision | Alerts per week |
| --------------------------------------------------- | ------------------: | ---------------: | -------------: | ----: | ------: | --------: | --------------: |
| **Model: delay above 2, overdue or 5 times**        |    **7 of 9 (78%)** |           9 of 9 |        32 days |    42 |      12 | **28.6%** |         **3.9** |
| Rule "more than 60 days" (PM count, daily)          |         0 of 9 (0%) |           9 of 9 |        29 days |    41 |      10 |     24.4% |               — |
| Rule "more than 60 days" (weekly Sundays)           |         0 of 9 (0%) |           9 of 9 |        28 days |    42 |      12 |     28.6% |             3.2 |
| HIGH + MEDIUM together (54 days or more, no filter) |       9 of 9 (100%) |           9 of 9 |        35 days |    52 |      12 |     23.1% |             5.1 |
| Manager's proposal: delay above 2 days alone        |        5 of 9 (56%) |           5 of 9 |        36 days |    23 |       8 |     34.8% |             2.4 |
| Manager's proposal: delay above 1 day alone         |        6 of 9 (67%) |           6 of 9 |        34 days |    31 |       9 |     29.0% |             3.2 |
| Logistic regression, all variables (cut-off 0.15)   |        2 of 9 (22%) |           2 of 9 |      42.5 days |    69 |       5 |      7.2% |             8.1 |
| Gradient boosting, all variables (cut-off 0.37)     |        2 of 9 (22%) |           5 of 9 |        11 days |    32 |       7 |     21.9% |             2.0 |

- The rule appears twice. The PM count of 2026-12-08 places the rule on day 61
  of each streak (29 days of warning): the model has higher precision (28.6%
  against 24.4%). Counted on the same Sundays as the model, the rule's
  precision is also 28.6%: a tie, which still meets "not lower than the rule".
- The manager's proposal alone has higher precision but misses the goal; the
  two extra signals recover two events at the cost of 1.5 more alerts per week.
- Churn is rare in this history. The validation period holds 9 events, so one
  event weighs 11 points.

## Data

| Item                  | Value                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Source                | Disposable local copy of the portal database, loaded on 2026-12-09 (history load and one ERP sync)                    |
| Purchases             | Legacy invoiced orders from 2025-01-02 to 2026-09-30; ERP receivables issued from 2026-10-01 (decision of 2026-12-02) |
| Order coverage        | 2025-01-01 to 2026-12-07, the same coverage as the first #25 run                                                      |
| Training Sundays      | 2025-03-02 to 2026-04-26, seeing nothing after 2026-04-30; 30 events                                                  |
| Validation references | 32 Sundays, 2026-05-03 to 2026-12-06                                                                                  |
| Validation events     | 9 (day T between 2026-06-02 and 2026-12-07)                                                                           |

The history load read 15,359 order rows and loaded 15,325; it read 8,313
spreadsheet receivables and loaded 7,955. The ERP sync read 120 customers, 60
products and 557 receivables, with no rejected record. The load counts equal
those of 2026-12-08, and the first #25 model reproduces its 9 events on this
copy. The all-variable models train on the 1,408 #13 training rows.

## Model

Inputs at each Sunday, with nothing after the Sunday seen:

- **Days without buying:** days since the last invoiced purchase.
- **Recent payment delay:** the mean days late of the last 10 titles paid on or
  before the Sunday (an early payment counts as 0).
- **Overdue open title:** a title issued by the Sunday, due before it and not
  paid by it.
- **Usual purchase interval:** the median gap between the customer's purchase
  days; none with fewer than two.

| Band   | Rule                                                                                        | Probability (training rate) |
| ------ | ------------------------------------------------------------------------------------------- | --------------------------: |
| HIGH   | 54 days or more and (delay above 2 days, overdue open title, or above 5 times the interval) |                       39.1% |
| MEDIUM | 54 days or more without buying otherwise                                                    |                       15.4% |
| LOW    | fewer than 54 days without buying                                                           |                        1.2% |

- **54 days** is derived from the goal: 90 − 30 − 6, the last weekly reference
  that still warns 30 days ahead.
- **2 days is a team choice, not a training result** (see
  [the manager's proposal](#the-managers-proposal-delay-alone-at-1-and-2-days)).
- **The overdue title and the 5 times come from training only.** Among the
  combinations tested, the one with the most events found 30 days ahead whose
  precision was at least the rule's in both halves of training won (table in
  [ADR 0019](../adr/0019-churn-early-rule-with-signals.md)). Validation was
  measured once for it.
- **The probability** of each band is its rate of reaching 90 days on the
  training Sundays.
- A customer already 90 days without buying stays HIGH with probability 1 and
  is left out of every count above, which measures predictions only.

## The manager's proposal: delay alone at 1 and 2 days

The choice between 1 and 2 days does not come from training: 1 day finds more
events and 2 days has higher precision.

| Delay above |     Training found | Training precision | Training alerts per week | Validation found | Validation precision | Validation alerts per week |
| ----------: | -----------------: | -----------------: | -----------------------: | ---------------: | -------------------: | -------------------------: |
|       1 day |     17 of 30 (57%) |              42.2% |                      2.6 |     6 of 9 (67%) |                29.0% |                        3.2 |
|  **2 days** | **15 of 30 (50%)** |          **48.6%** |                  **2.1** | **5 of 9 (56%)** |            **34.8%** |                    **2.4** |

Neither cut-off meets the 70% goal alone on the #25 validation period.

On the manager's window (Sundays from January to September 2026, 18 events),
the same code gives 12 of 18 (67%) with 43.8% precision at 2 days and 14 of 18
(78%) with 37.2% at 1 day, against 35.1% for the weekly rule. This matches his
analysis of 2026-12-09.

## Stability

| Period                                          | Events | Model found 30 days ahead | Model precision | Rule precision (PM count) |
| ----------------------------------------------- | -----: | ------------------------: | --------------: | ------------------------: |
| Training Sundays 2025-03-02 to 2026-04-26       |     30 |                  22 (73%) |           39.1% |                     34.9% |
| Training, first half (to 2025-09-21)            |     17 |                  12 (71%) |           38.9% |                     34.0% |
| Training, second half (from 2025-09-28)         |     13 |                  10 (77%) |           36.7% |                     36.1% |
| Validation, references 2026-05-03 to 2026-08-16 |      6 |                   4 (67%) |           27.6% |                     29.2% |
| Validation, references 2026-08-23 to 2026-12-06 |      3 |                  3 (100%) |           35.3% |                     17.6% |

The model's precision is at or above the rule's in both training halves. In
the first half of validation it is 1.6 points below the rule; with 6 events,
that is less than one flag.

## Why the all-variable models lost

Both were trained on the #13 training rows, with the high cut-off chosen on
the training Sundays against the rule, as the manager's analysis did:

- **Logistic regression** (the first #25 model): finds 2 of 9 at 7.2%
  precision, with 8.1 alerts per week. With the cut-off chosen on validation,
  the first #25 report found 0 of 9 at 13.8%.
- **Gradient boosting:** finds 2 of 9 at 21.9% precision.

Both learned mostly "days without buying". Among customers in the 54-to-60-day
week, that variable is almost the same for everyone, so these models either
flag too late or flag too many. The payment signals and the usual interval
separate that group.

## First weekly scoring (disposable database)

Scoring of the week of 2026-12-07 (features at 2026-12-06) with this model:
103 rows, one per ACTIVE customer: 9 HIGH, 1 MEDIUM and 93 LOW. No customer was
skipped for insufficient history. A second run in the same week writes no row
(`0 rows written, 103 already present`, measured with the first version).

| Band   | Reason template                                                                         | Rows |
| ------ | --------------------------------------------------------------------------------------- | ---: |
| HIGH   | "Está há N dias sem comprar e pagou os últimos títulos com N dias de atraso, em média." |    4 |
| HIGH   | "Está há N dias sem comprar e tem título vencido sem pagamento."                        |    3 |
| HIGH   | "Está há N dias sem comprar e já passou do prazo de 90 dias."                           |    2 |
| MEDIUM | "Está há N dias sem comprar; costumava comprar a cada N dias."                          |    1 |
| LOW    | "Último pedido há N dias; costuma comprar a cada N dias."                               |   93 |

## Limitations

- **Few events.** 9 validation events make every percentage unstable: one
  event is 11 points. The result shows a direction, not a guarantee.
- **Second look at validation.** The #25 validation period had already been
  measured for the delay-only proposal. The combination was chosen on training
  only, but its result carries less guarantee than a first look.
- **Tie with the weekly rule** on precision (28.6%), as explained in the
  summary.
- **The cut-off of 2 days is a judgement**, recorded as such.
- **One snapshot.** The data are the cleaned snapshot of 2026-12-09: corrected
  facts can change historical rows (see the #13 limitations in
  `ml/README.md`).
- **Target for every segment.** The 90-day target applies to every segment,
  construction companies included (confirmed on 2026-12-02).
- **Next step.** Retrain when the ERP holds at least six more months of
  purchases and titles, to confirm the result on more events. `train` keeps
  the overdue title and the 5 times fixed: before retraining, search the
  combinations again (see ADR 0019).

## Reproduce

From `ml/`, with `DATABASE_URL` set to an authorized copy of the portal
database:

```sh
python -m churn_model train \
  --order-coverage-start 2025-01-01 --order-coverage-end 2026-12-07 \
  --payment-coverage-start 2025-01-01 --payment-coverage-end 2026-12-07 \
  --validation-month 2026-05 --delay-cutoff 2 --version churn-signals-2026-12-09 \
  --model-output churn_model/model.json --report-output data/raw/churn-model-report.json
```

The report JSON stays in the ignored `ml/data/raw/`. It holds only the
aggregates shown here.
