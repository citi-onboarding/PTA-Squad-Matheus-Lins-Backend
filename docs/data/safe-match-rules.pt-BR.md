# Regras de correspondência segura da carga do histórico

Versão curta para a homologação (F12, US-012, task #33). A versão completa, em
inglês, é a seção "Safe match" de
[docs/changes/f11-history-load.md](../changes/f11-history-load.md). Estas são as
regras que a carga já aplica; nada aqui muda o comportamento.

**Só com um candidato.** A carga liga um valor das planilhas a um registro do
ERP só quando existe exatamente um candidato. Com nenhum, ou com dois ou mais,
a linha fica pendente, com o valor original e a linha inteira.

**Código do cliente**

- Antes de comparar, tira espaços das pontas e passa para maiúsculas.
- No padrão do ERP (C + 4 dígitos), liga direto se o cliente existe no ERP; se
  não existe, fica pendente ("Cliente não está no ERP").
- Só nos títulos: um código de 3 dígitos (C021) ganha um zero (C0021) apenas
  quando o pedido da própria linha confirma esse cliente; senão, fica pendente.
- Qualquer outro formato fica pendente. Na planilha de Pedidos, o que não está
  no padrão (inclusive 3 dígitos) é tratado como nome do cliente.

**Nome do cliente:** compara sem espaços nas pontas, em minúsculas, sem
acentos, com "_" lido como espaço e com espaço simples. Liga só se bater com um único cliente do ERP;
senão, fica pendente.

**Cliente vazio nos títulos:** vem do pedido da linha, quando o pedido tem um
único cliente; senão, fica pendente. Se esse cliente não existir no ERP, também
fica pendente.

**Produto pela descrição:** liga só se bater com um único produto do ERP;
senão, fica pendente.

**Quantidade suspeita** (acima de 10 vezes a mediana do produto): só é
corrigida quando os títulos do pedido confirmam o valor corrigido; senão, fica
como está.

**Tudo fica registrado:** nos títulos e nos pedidos, toda ligação feita assim
vira uma correção com o valor de antes e o de depois (RN-16). No cadastro de
clientes, a ligação fica registrada no mapeamento do cadastro (por código ou
pelo nome), sem virar correção. Quando a planilha e o ERP discordam, o
ERP vence (RN-09).

**O que NÃO conta como correspondência segura** (a linha fica pendente):

- nome parecido;
- abreviação (por exemplo, "Constr." no lugar de "Construtora");
- erro de digitação (uma letra trocada ou faltando);
- código de 3 dígitos que o pedido da linha não confirma, ou código que não
  existe no ERP;
- mais de um candidato, mesmo que um pareça mais provável.
