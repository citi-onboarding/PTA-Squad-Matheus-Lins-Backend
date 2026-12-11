# Checklist: triagem de documentos (Sprint 3)

Cada item cita os casos do [roteiro interno](1-roteiro-interno.md).

## Preparação

- [ ] Ambiente com o web da `develop` (a tela de triagem não está na `main`), URL e commits anotados.
- [ ] Uma conta por perfil: Vendedor A, Vendedor B, Gerente, Financeiro e Admin.
- [ ] Os 18 PDFs na pasta restrita, o `.txt` e o PDF de mais de 10 MB à mão.
- [ ] Envios de IA e amostras de confirmar e salvar combinados com o PM.

## Bloco A: login e acesso

- [ ] Vendedor entra e cai em Clientes (TG-001).
- [ ] Senha errada mostra "E-mail ou senha incorretos" (TG-002).
- [ ] Gerente entra e cai no Painel (TG-003).

## Bloco B: envio do documento

- [ ] Tela de triagem e lista vazia (TG-004).
- [ ] Sem arquivo, arquivo que não é PDF e PDF de mais de 10 MB são barrados na tela (TG-005, TG-006, TG-007).
- [ ] Pedido enviado, a página se atualiza sozinha e termina em menos de 60 s (TG-008).

## Bloco C: pedido

- [ ] Tipo e cliente certos, sem escolha manual (TG-009).
- [ ] Itens conferidos com o gabarito, com página e trecho (TG-010).
- [ ] Item fora do catálogo e produto inativo ficam para revisão (TG-011, TG-012).
- [ ] Metros viram rolos (TG-013).
- [ ] Produto em duas linhas gera o alerta da soma (TG-014).
- [ ] Correção e confirmação do pedido, uma vez só (TG-015).
- [ ] Cliente de outra carteira fica só para leitura (TG-016).
- [ ] Escolha do cliente entre opções, quando houver (TG-017).

## Bloco D: contrato

- [ ] Tipo, cliente e termos conferidos com o gabarito (TG-018).
- [ ] Data de término calculada (TG-019).
- [ ] Termo aditivo prevalece (TG-020).
- [ ] Contrato digitalizado com o cliente certo (TG-021).
- [ ] Validações e salvamento do contrato (TG-022).

## Bloco E: instrução escondida

- [ ] A instrução do `sentinel.pdf` aparece como texto encontrado (TG-023).
- [ ] Nada acontece por causa da instrução (TG-024).
- [ ] A instrução do OC-7781 também aparece e não muda nada (TG-025).

## Bloco F: permissões

- [ ] Financeiro e Admin não abrem a triagem (TG-026, TG-027).
- [ ] Vendedor não vê documento de outro vendedor (TG-028).
- [ ] Gerente vê todos os documentos (TG-029).
- [ ] Vendedor não salva contrato (TG-030).

## Bloco G: rodada de avaliação

- [ ] Rodada com os 18 documentos, metas conferidas e resultado no painel (TG-031).

## Gaps conhecidos — decidir antes de liberar para o cliente

- [ ] A tela de triagem ainda não está na `main` do web (F01 do [fluxos](3-fluxos.md)).
- [ ] Denominador da meta de 90% dos itens: itens esperados no gabarito ou itens propostos pela triagem (F07).
- [ ] Linhas que a triagem deixa para revisão por regra (produto inativo, P00012 sem código) contam como erro na meta de itens (F08).
- [ ] Os documentos da rodada de avaliação ficam no ambiente publicado (F10).
