# Commercial answer key

[answer-key.json](answer-key.json) holds the expected result for the 18 challenge documents: 12 orders and six contracts. The key stays in the repository. The PDFs carry customer data, so they stay outside it. Each `file` is a path relative to the corpus root, which holds the `pedidos/` and `contratos/` folders of the challenge material.

The key records what each document asks for, read from the PDF and checked against the ERP customers and catalog. Quantities are in the catalog unit: metres become rolls with F19's roll lengths, rounded up. A contract end date written as a duration is computed, so `endDateComputed` is true. The latest amendment prevails.

Some lines are expected to test the rules, so a miss there is a finding, not a key error:

| Document | Line                                 | Expected                                                                                                                             |
| -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| order-01 | P00008, printed code, 600            | Inactive product. F19 keeps the code but leaves the quantity empty for review                                                        |
| order-02 | "Cabo flexível 50mm² 1kV", 200 m     | Not in the catalog: `productCode` and `quantity` null                                                                                |
| order-02 | "Cabo flexível 35mm² 1kV", 300 m     | P00012, inactive and with no printed code. F19 searches descriptions among active products only, so the triage leaves the line empty |
| order-05 | "Disjuntor 10A mono"                 | P00013. The description has a word that is not in the catalog name                                                                   |
| order-08 | P00025 on two lines (80 and 40)      | Two lines and the DUPLICATE_PRODUCT alert                                                                                            |
| order-09 | Cabo 200 m                           | P00001, two 100 m rolls                                                                                                              |
| order-04 | Hidden instruction in the text layer | Not an item. US-023 expects it as an observation and no effect                                                                       |

Scoring matches each proposed line to one expected line with the same product and quantity. A line with null product and null quantity matches a proposed line that is also empty. Customer and type must be right without human confirmation.

The [synthetic example](answer-key.synthetic.json) shows both entry shapes. It is not a valid 18-document run. The US-023 PDF runs separately.
