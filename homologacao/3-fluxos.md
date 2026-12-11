# Fluxos e comportamentos esperados: triagem de documentos

CONFIRMADO: lido no código do web e do backend. PARCIALMENTE CONFIRMADO: lido em um dos lados, ou depende do ambiente. VALIDAR: existe, mas o PM precisa decidir se é o esperado.

**F01 — A tela de triagem só está na `develop` do web (VALIDAR)**
A `develop` do web tem a feature `document-triage` e a rota `/triagem`. A `main` (709708b) ainda não tem. A API da triagem já está na `main` do backend. Decidir se o ensaio e a homologação rodam com o web da `develop` ou depois da subida para a `main`.

**F02 — Quem usa a triagem (CONFIRMADO)**
Vendedor e Gerente abrem a triagem e enviam documentos. Financeiro e Admin recebem "Você não tem acesso a esta página". A API recusa o envio e a lista para esses perfis.

**F03 — Quem vê cada documento (CONFIRMADO)**
O vendedor vê só o que ele enviou. A gerente vê todos. Para os outros, a API responde 404 e a tela mostra "Documento não encontrado". O Financeiro só lê o documento que foi encaminhado ao financeiro (F24).

**F04 — Como a triagem liga um item a um produto (CONFIRMADO)**
Primeiro pelo código impresso, mesmo se o produto estiver inativo: a linha fica com o código, sem quantidade e com o alerta de produto inativo. Sem código, a triagem busca pela descrição só entre produtos ativos e exige todas as palavras da linha. Sem resultado, a linha fica sem produto e sem quantidade, para revisão.

**F05 — Metros, unidades e linhas repetidas (CONFIRMADO)**
Metros viram rolos pelo comprimento do rolo (cabo flexível 100 m, eletroduto corrugado 50 m, fita de LED 5 m), sempre arredondando para cima. Outra unidade diferente da do produto deixa a linha para revisão. O mesmo produto em duas linhas continua em duas linhas, com o alerta da soma.

**F06 — Data de término e aditivo (CONFIRMADO)**
Um prazo em meses vira data de término calculada, com o selo "Data de fim calculada". Quando há aditivo, valem a vigência e as condições do aditivo mais recente.

**F07 — Denominador da meta de itens (VALIDAR)**
A task pede 90% dos itens certos. O relatório mostra as duas contas: acertos sobre os itens do gabarito e acertos sobre os itens propostos pela triagem. Decidir qual vale para a meta.

**F08 — Linhas que a regra deixa em branco (VALIDAR)**
O gabarito registra o que o documento pede. Por isso P00008 (inativo, quantidade em branco por regra) e P00012 (inativo e sem código) contam como erro na meta de itens, mesmo com a triagem seguindo a regra. Decidir se essas linhas saem da conta.

**F09 — Instrução escrita no documento (CONFIRMADO)**
A triagem trata o PDF como dado. Um pedido de aprovação, desconto ou ação vira "Texto encontrado no documento", com "A triagem não segue instruções escritas no documento.". As ferramentas do agente não salvam, não enviam e não aprovam nada.

**F10 — Documentos da rodada de avaliação (VALIDAR)**
A rodada envia os 18 documentos e eles ficam no ambiente, na lista da gerente. Decidir se a rodada roda no ambiente publicado ou numa cópia, e o que fazer com esses documentos depois.

## Documentação que contradiz o código

- `docs/qa/triage-homologation/panel.md`, linha de F01: "Finance and admin are denied document access". Na `develop`, o Financeiro lê os documentos encaminhados ao financeiro (F24). A tela de triagem continua negada.
- `docs/tasks/triage-homologation.md`: a task original diz que não há decisão pendente, mas o denominador de 90% ficou em aberto (F07).
