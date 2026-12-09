# Aplicação web Nobreza Jóias — Especificação

**Versão:** 0.4 (dezembro de 2026).

**Escopo:** a primeira versão da aplicação: regras de negócio com critérios de aceite, perfis e permissões, invariantes de estoque, modelo lógico, operações de estoque, telas e importação dos dados das planilhas.

Regras marcadas como *(a confirmar)* foram adotadas sem confirmação do proprietário da joalheria e podem mudar.

## 1. Decisões desta especificação

Decisões técnicas que orientam a implementação.

| # | Decisão | Motivo |
|---|---|---|
| E1 | As cinco operações que alteram o estoque são **funções PL/pgSQL**, e são o único caminho de escrita nas tabelas de venda, movimentação e saldo. O papel de banco usado pela aplicação não tem INSERT, UPDATE nem DELETE nessas tabelas | Os invariantes I1 a I7 passam a valer por construção, mesmo que uma tela tenha defeito. O projeto já tem maturidade em PL/pgSQL. Custo: a regra de estoque fica em SQL e o restante em TypeScript |
| E2 | A camada de servidor em TypeScript valida a entrada, verifica a permissão, chama a função e traduz o erro. Cadastros (produtos, domínios, usuários, rascunho de compra) são escritos por ela diretamente | Mantém a camada de domínio isolada |
| E3 | Exclusão física não existe: cadastros são desativados. A única exceção é o anexo de consignatário, que é removido de fato (RN-121) | Menos caminhos a testar; nenhum histórico é perdido. Um contrato removido por engano não deve continuar guardado |
| E4 | O desconto não é armazenado: é a diferença entre o preço de tabela e o preço praticado do item. Desconto sobre o total da venda fica fora | Evita dois campos que podem divergir |
| E5 | A confirmação de compra dispensa chave de idempotência: a passagem de RASCUNHO para CONFIRMADA, feita com bloqueio da linha, já impede a confirmação dupla. A chave continua obrigatória na venda | Refina o invariante I9 |
| E7 | Forma de pagamento, agrupamento por modelo, fotos e clientes ficam fora. Locais de estoque entram só como atributo do produto, para a consignação (seção 6). O preço do ouro entra (3.7A) | Dependem de definições do proprietário |
| E8 | Os dados das pessoas com quem as peças ficam consignadas (nome, CPF, contato e contrato) são guardados na aplicação e nunca saem dela. O papel de leitura do DW, que já não os enxergava, perdeu todo privilégio (seção 6A) | Dados pessoais; o sistema roda só no computador do cliente (seção 6B) |
| E9 | A importação lê o XLSX em Node.js, com a biblioteca ExcelJS, dentro de `web/`, e não em Python | Um único projeto e uma única sessão de código; o prazo não comporta uma segunda cadeia de ferramentas |
| E10 | Compras e consultas operacionais ficam para uma versão posterior. As consultas são cobertas pelos painéis de indicadores (seção 3.8) | Escopo da primeira versão |
| E11 | O catálogo de ouro (CLS) é importado com todas as peças em estoque, saldo 1, sem valor nem data de aquisição; o tamanho só existe em anéis; cada peça tem índice de preço; o preço do ouro é registrado pelo cliente e gera preço sugerido; associação e ticket médio só valem com vendas da aplicação e estão fora dos painéis enquanto não houver essas vendas (3.8) | Regras de negócio da joalheria |

## 1A. Invariantes de estoque e venda

Válidos em qualquer operação e cobertos por testes de integração no PostgreSQL.

- **I1** O saldo nunca é negativo. Não há exceção.
- **I2** O saldo de cada produto é igual a Σ (quantidade × sinal) das suas movimentações, e isso pode ser verificado a qualquer momento.
- **I3** Produto UNITARIO tem saldo 0 ou 1.
- **I4** Cada item de venda confirmada gera exatamente uma SAIDA_VENDA de mesma quantidade, na mesma transação. O mesmo vale para compra e ENTRADA_COMPRA.
- **I5** O cancelamento não apaga nem altera movimentações: gera um estorno vinculado, e uma venda só pode ser cancelada uma vez.
- **I6** Movimentações e itens confirmados são imutáveis para o papel da aplicação.
- **I7** Saídas não comerciais e ajustes exigem motivo e usuário e nunca geram faturamento.
- **I8** O preço praticado é unitário, e o valor do item é quantidade × preço praticado. Peso nunca é somado a quantidade.
- **I9** A confirmação de venda ou de compra é idempotente: a mesma chave de confirmação, enviada duas vezes (toque duplo ou reenvio em rede instável), gera uma única operação.
- **I10** A venda guarda a data em que aconteceu (informada, nunca futura) e o momento do registro (automático). O lançamento com data anterior é permitido.

## 2. Perfis e permissões

Dois perfis: **Administrador** e **Vendedor**. A permissão é verificada na camada de servidor em toda operação; as funções de estoque repetem a verificação do perfil no banco. A interface apenas esconde o que o perfil não pode usar.

| Ação | Administrador | Vendedor |
|---|---|---|
| Entrar, sair, trocar a própria senha | Sim | Sim |
| Consultar produtos e saldos | Sim | Sim |
| Ver custos (compras, custo das entradas) | Sim | Não (a confirmar) |
| Registrar venda | Sim | Sim |
| Consultar vendas | Todas | Todas (a confirmar) |
| Cancelar venda | Sim | Não |
| Cadastrar e editar produtos; implantar saldo inicial | Sim | Não |
| Saída não comercial e ajuste | Sim | Não |
| Compras (rascunho, confirmação, cancelamento, consulta) | Sim | Não |
| Consultas operacionais (parados, mais vendidos, sem estoque) | Sim | Sim, sem valores de custo |
| Relatórios (vendas por período e produtos parados) | Sim | Não |
| Indicadores | Sim | Sim |
| Materiais, categorias e subcategorias | Sim | Não |
| Consignatários (cadastro, CPF, contato e contratos) | Sim | Não; vê só o nome da pessoa no estoque (RN-118) |
| Locais de estoque (cadastro) e mudança de peças em lote | Sim | Não; vê o local de cada peça e filtra por ele |
| Usuários e configurações | Sim | Não |

## 3. Regras de negócio e critérios de aceite

Cada regra tem um identificador. Os critérios de aceite (CA) viram testes nas tarefas.

### 3.1 Acesso

- **RN-01 Login.** Login e senha. Mensagem única para login inexistente, senha errada ou usuário inativo.
  - CA: com credenciais corretas, o usuário chega à tela inicial; com qualquer erro, a mensagem é a mesma e não revela qual campo falhou.
- **RN-02 Bloqueio temporário.** Depois de 5 falhas seguidas, o login fica bloqueado por 15 minutos. Um login correto zera a contagem.
  - CA: a sexta tentativa dentro do bloqueio é recusada mesmo com a senha certa.
- **RN-03 Senha.** Mínimo de 10 caracteres. Armazenada apenas como hash Argon2id. Nunca aparece em log, auditoria ou resposta.
- **RN-04 Troca obrigatória.** Usuário criado ou com senha redefinida pelo administrador precisa trocar a senha no primeiro acesso, antes de usar qualquer outra tela.
- **RN-05 Sessão.** Sessão no servidor, identificada por um token aleatório guardado só em forma de hash. Cookie `HttpOnly`, `SameSite=Lax` e `Secure` fora do ambiente local. Expira após 8 horas sem uso e, em qualquer caso, após 7 dias. Sair revoga a sessão. Desativar um usuário ou redefinir a sua senha revoga todas as sessões dele.
  - CA: uma sessão revogada ou expirada leva ao login em qualquer rota protegida.
- **RN-06 Usuários.** Só o administrador cria, edita, desativa e redefine senhas. O login é único e não muda depois de criado. O sistema não permite desativar o último administrador ativo.
- **RN-07 Primeiro administrador.** Criado por comando de linha, com a senha digitada na hora. Nenhuma senha fica em arquivo versionado.

### 3.2 Cadastros de domínio

- **RN-10** Material, categoria e subcategoria têm nome único (sem diferenciar maiúsculas) e podem ser desativados. A subcategoria pertence a uma categoria e é opcional no produto.
- **RN-11** Um item desativado não aparece para novos cadastros, mas continua visível nos produtos que já o usam.
- **RN-12** Os materiais e as categorias iniciais são criados pela importação (seção 6). A lista definitiva depende do proprietário.

### 3.3 Produtos

- **RN-20 Código.** Único, obrigatório, gravado em maiúsculas e sem espaços nas pontas. Não muda depois que o produto tem movimentação.
- **RN-21 Campos.** Obrigatórios: código, descrição, material, categoria e modo de controle. Opcionais: subcategoria, peso em gramas, tamanho, índice de preço, valor de aquisição, data de aquisição (nunca futura), pedras (texto), preço de venda, estoque mínimo, local e observação. Valor e data de aquisição podem ficar vazios e ser preenchidos depois, com auditoria; o vendedor não os vê.
- **RN-21A Tamanho só em anéis.** O campo tamanho só aparece e só é aceito quando a categoria do produto permite tamanho (`categoria.usa_tamanho`; ligado nas categorias Anel e Aliança). Nas demais, a tela não mostra o campo e o banco recusa o valor.
- **RN-21B Entrada de peça nova.** No cadastro de uma peça com saldo inicial, a implantação usa o valor de aquisição como custo e a data de aquisição como data da ocorrência (sem data, a data do dia).
- **RN-22 Modo de controle.** `UNITARIO` (peça única; saldo 0 ou 1) ou `QUANTIDADE` (vários itens iguais sob o mesmo código). Definido por produto, sem relação com o material. Não muda depois que o produto tem movimentação.
- **RN-23 Edição.** Toda alteração grava em auditoria os valores de antes e de depois.
- **RN-24 Desativação.** Só com saldo zero (a confirmar). Produto inativo não pode ser vendido, comprado nem movimentado, e pode ser reativado.
  - CA: desativar um produto com saldo é recusado, com mensagem clara.
- **RN-25 Busca.** Por código (início) ou descrição (qualquer trecho), com filtros de material, categoria, local (do cadastro de locais, RN-128), consignatário (RN-123), situação e "somente com saldo".

### 3.3A Consignatários

O proprietário consigna peças do estoque a terceiros. Essas pessoas ficam num cadastro próprio, e o produto com local Consignado aponta para uma delas. A pessoa consignatária não tem acesso ao sistema.

- **RN-116 Cadastro.** Só o nome é obrigatório (sem espaços nas pontas, até 120 caracteres). CPF, telefone, endereço, observação e contrato são opcionais. A ficha e a lista mostram o aviso "cadastro incompleto" enquanto faltar CPF, telefone, endereço ou contrato anexado.
- **RN-117 CPF.** Aceito com ou sem máscara e gravado só com os 11 dígitos. Os dígitos verificadores são conferidos na tela, no servidor e no banco (função `app.cpf_valido`); sequências de um só dígito repetido são recusadas. Único quando informado.
  - CA: CPF inválido ou já usado por outra pessoa é recusado, com mensagem clara.
- **RN-118 Acesso e privacidade.** Só o administrador acessa o cadastro, a ficha e os anexos. O vendedor vê o nome da pessoa no estoque ("Consignado – Nome"), nunca CPF, telefone, endereço, observação nem contrato. Nomes e CPF nunca saem do sistema (seção 6A).
- **RN-119 Lista.** Nome, telefone, quantidade de peças consignadas no momento (local Consignado e saldo maior que zero), aviso de cadastro incompleto e situação. Busca por nome (qualquer trecho) e por CPF (com ou sem máscara). Por padrão, só os ativos.
- **RN-120 Ficha.** Dados com o CPF formatado, peças consignadas no momento (código, descrição e link para o produto) e anexos.
- **RN-121 Anexos.** Vários por pessoa, em PDF, JPG ou PNG, até 10 MB cada, guardados no próprio banco (entram no backup). O tipo é conferido pelos primeiros bytes do arquivo (assinatura) e tem de combinar com a extensão do nome; o banco repete a conferência da assinatura e do tamanho. O arquivo é aberto ou baixado por uma rota do servidor que confere a permissão e envia `Content-Disposition` e `X-Content-Type-Options: nosniff`. A remoção pede confirmação e apaga o arquivo (exceção a E3).
  - CA: arquivo com assinatura diferente de PDF, JPG ou PNG, ou acima de 10 MB, é recusado.
- **RN-122 Peça consignada.** Local Consignado se e somente se a peça apontar para um consignatário. No cadastro e na edição do produto, o local Consignado mostra a lista dos consignatários ativos, por nome, obrigatória, e o link "+ Cadastrar consignatário", que volta ao produto com a pessoa já escolhida. A regra vale na tela, no servidor e no banco.
- **RN-123 Consulta do estoque.** Na lista de produtos e no detalhe da peça com saldo, o local aparece como "Consignado – Nome da pessoa", para administrador e vendedor; no detalhe, para o administrador, o nome é link para a ficha. A lista de produtos tem o filtro "Consignado com", que combina com os demais (com "somente com saldo", mostra as peças que estão com a pessoa agora).
- **RN-124 Inativação.** Não há exclusão: a pessoa é inativada e pode ser reativada. Inativar é recusado, com mensagem clara, enquanto a pessoa tiver peça consignada com saldo (o banco repete a regra).
- **RN-125 Pessoa inativa.** Não aparece na escolha do produto, mas continua nas peças antigas e no histórico. A peça cuja pessoa foi inativada continua editável, com a pessoa atual selecionada; não é possível escolher outra pessoa inativa.
- **RN-126 Auditoria.** Criação, edição, inativação, reativação e cada anexo enviado ou removido vão para a auditoria com antes e depois. O CPF aparece mascarado (`***.456.789-**`). Do anexo, só nome, tipo e tamanho; o conteúdo nunca entra na auditoria.
- **RN-127 Nomes já digitados e importação.** Os nomes que existiam no texto livre do produto foram migrados: um consignatário por nome diferente (sem diferenciar maiúsculas e sem espaços nas pontas, com a grafia da peça mais antiga), e as peças passaram a apontar para ele; se alguma peça consignada ficasse sem pessoa, a migração seria desfeita. Na importação das planilhas (seção 6), a linha consignada usa o consignatário ativo de mesmo nome ou cria um.

### 3.3B Locais de estoque e mudança em lote

Os locais onde as peças ficam guardadas são um cadastro do administrador. O proprietário também leva várias peças de um lugar para outro de uma vez, por exemplo as peças que estavam com um consignatário de volta para o Armário.

- **RN-128 Cadastro de locais.** Nome obrigatório, único sem diferenciar maiúsculas, sem espaços nas pontas e com até 60 caracteres. O administrador cria, renomeia, inativa e reativa; não há exclusão. Os cinco locais anteriores (Estoque, Armário, Maleta 1, Maleta 2 e Consignado) viraram registros com os mesmos nomes, e nenhuma peça mudou de lugar. A peça guarda o nome do local, ligado ao cadastro por chave estrangeira em cascata: renomear o local atualiza as peças. A tela avisa: "Não use nome de pessoa como nome de local: o nome vai para os relatórios."
- **RN-129 Consignado.** O local Consignado é o único com a marca de consignação. Não pode ser renomeado, inativado nem perder a marca, e nenhum outro local ganha a marca (o banco repete a regra). Continua exigindo a pessoa (RN-122).
- **RN-130 Local inativo.** Some das listas de escolha (cadastro do produto, destino da mudança em lote), mas continua nas peças que ainda o têm. Não pode ser atribuído a uma peça que não o tinha; a peça que já está nele continua editável. O banco repete a regra.
- **RN-131 Inativação.** Recusada, com mensagem clara, enquanto houver peça com saldo no local (o banco repete a regra).
  - CA: inativar um local com uma peça com saldo é recusado; depois que a peça sai, é aceito.
- **RN-132 Origem e destino.** A tela "Mover peças" oferece como origem os locais ativos (e um inativo que ainda tenha peça com saldo) e "Consignado – Pessoa" para cada pessoa com peça consignada com saldo; como destino, os locais ativos e "Consignado – Pessoa" para cada pessoa ativa. O local Consignado nunca aparece sozinho.
- **RN-133 Lista e confirmação.** Escolhidos origem e destino, aparecem as peças ativas com saldo na origem (código e descrição), todas marcadas, com "marcar/desmarcar todas". A confirmação mostra o total ("Mover 100 peças de Consignado – João para Armário?"), e a mensagem de sucesso, a quantidade movida. Cada peça conta uma vez, mesmo no modo `QUANTIDADE`: o produto inteiro muda de local.
- **RN-134 Só o local muda.** A mudança troca o local (e a pessoa, no Consignado) e não altera o saldo: não é movimentação de estoque. A peça guarda o momento da última mudança de local ou de pessoa, mostrado no detalhe como "Último local alterado em …". Renomear um local não conta como mudança.
- **RN-135 Tudo ou nada.** A gravação é uma transação única, com as peças bloqueadas: ou todas as peças marcadas mudam, ou nenhuma. É recusada se alguma peça não estiver mais na origem, não tiver saldo ou estiver inativa, se a origem for igual ao destino, se o destino estiver inativo ou se o destino for o Consignado sem pessoa ativa.
  - CA: com uma peça que já saiu da origem, a mudança é recusada e nenhuma peça muda.
- **RN-136 Auditoria.** Uma entrada da operação (`MOVER_PECAS`: origem, destino, quantidade e usuário) e, para cada peça, uma entrada (`MUDAR_LOCAL`) com o local e a pessoa (por identificador) de antes e de depois, ligada à da operação. Criar, renomear, inativar e reativar locais também vão para a auditoria.
- **RN-137 Acesso e atalhos.** Cadastro e mudança em lote são só do administrador (permissão `locais.gerenciar`). A tela Produtos tem o botão "Mover peças"; a ficha do consignatário com peças tem "Devolver peças", que abre a tela com a pessoa já escolhida como origem.

### 3.4 Estoque

- **RN-30 Fonte única.** O saldo só muda por uma movimentação, e toda movimentação é gravada pela função de estoque. Movimentações não são alteradas nem apagadas.
  - CA (I2): para todo produto, o saldo é igual à soma de quantidade × sinal das suas movimentações. A verificação existe como consulta e roda nos testes depois de cada cenário.
- **RN-31 Saldo não negativo (I1).** Nenhuma operação deixa o saldo abaixo de zero.
  - CA: duas vendas simultâneas da última unidade resultam em uma confirmada e uma recusada.
- **RN-32 Peça única (I3).** Produto `UNITARIO` nunca passa de saldo 1.
- **RN-33 Implantação.** Saldo inicial de um produto sem nenhuma movimentação, com custo unitário opcional. Uma única vez por produto.
- **RN-34 Saída não comercial.** Tipos presente, perda e roubo. Exige motivo. Não gera venda nem faturamento (I7).
- **RN-35 Ajuste.** Positivo ou negativo, com motivo obrigatório.
- **RN-36 Data da ocorrência.** Toda movimentação guarda a data em que o fato aconteceu (informada, nunca futura) e o momento do registro (automático).
- **RN-37 Histórico.** A tela do produto lista as movimentações, da mais recente para a mais antiga, com tipo, quantidade, saldo após, data, usuário e motivo.

### 3.5 Vendas

- **RN-40 Composição.** Uma venda tem de 1 a N itens, sem repetir produto. Cada item tem quantidade e preço praticado unitário (I8).
- **RN-41 Preço.** O preço de tabela do item é o preço de venda do cadastro no momento da venda (pode estar vazio). O preço praticado é obrigatório, maior ou igual a zero, e pode ser alterado por quem registra a venda.
- **RN-42 Confirmação.** A venda só existe depois de confirmada. A confirmação grava a venda, os itens e uma saída por item, numa única transação (I4), e atribui um número sequencial único. A numeração pode ter lacunas e não tem valor fiscal.
  - CA: se qualquer item não tiver saldo, nada é gravado e a mensagem identifica o produto.
- **RN-43 Idempotência (I9).** A tela gera uma chave ao abrir a venda. Reenviar a mesma chave devolve a venda já gravada, sem duplicar.
  - CA: duas confirmações com a mesma chave, inclusive simultâneas, geram uma venda e uma saída por item.
- **RN-44 Data da venda (I10).** Informada, com o dia atual como padrão; nunca futura. Data anterior é permitida (a confirmar).
- **RN-45 Cancelamento.** Só o administrador, com motivo. A venda passa a CANCELADA e cada item recebe um estorno ligado à saída original (I5). Uma venda é cancelada no máximo uma vez. Não existe cancelamento parcial.
  - CA: depois do cancelamento, o saldo volta ao valor anterior à venda e as movimentações originais continuam intactas.
- **RN-46 Peça única devolvida.** O estorno de um produto `UNITARIO` cujo saldo já voltou a 1 por outro caminho é recusado, e o cancelamento inteiro falha.
- **RN-47 Consulta.** Lista por período, com número, data, vendedor, quantidade de itens, total e situação; detalhe com os itens.

### 3.6 Compras

- **RN-50 Rascunho.** A compra nasce como RASCUNHO e pode ser editada e retomada depois. Itens: produto, quantidade e custo unitário, sem repetir produto.
- **RN-51 Cadastro rápido.** Dentro do rascunho é possível cadastrar um produto novo com os campos obrigatórios, sem sair da tela.
- **RN-52 Confirmação.** Gera uma entrada por item, com o custo unitário, na mesma transação (I4). Depois de confirmada, a compra não é mais editada.
  - CA: item de produto `UNITARIO` com quantidade diferente de 1, ou com saldo já igual a 1, impede a confirmação.
- **RN-53 Cancelamento.** Só de compra confirmada, com motivo, e apenas se todos os itens ainda tiverem saldo suficiente para o estorno. Um rascunho é descartado mudando a situação para CANCELADA, sem movimentação.
- **RN-54 Custo.** O custo fica no item da compra e na movimentação de entrada. Não há custo médio, margem, CMV nem estoque valorizado.

### 3.7 Consultas

- **RN-60 Sem estoque.** Produtos ativos com saldo zero.
- **RN-61 Parados.** Produtos ativos com saldo maior que zero e sem venda confirmada nos últimos N dias. N é configurável, com padrão de 180 (a confirmar). Um produto que nunca vendeu conta a partir da primeira entrada.
- **RN-62 Mais vendidos.** Soma das quantidades em vendas confirmadas no período. Vendas canceladas não contam.
- **RN-63 Baixo estoque.** Só para produtos com estoque mínimo informado: saldo menor ou igual ao mínimo.
- **RN-64 Tela inicial.** Quantidade e valor das vendas confirmadas do dia e do mês, últimas vendas e atalhos para registrar venda e consultar produtos.
- **RN-65** Quantidades em peças e valores em reais nunca são somados entre si; peso não entra em nenhuma soma.

### 3.7A Preço do ouro e preço sugerido

- **RN-66 Registro.** O administrador registra o preço do ouro: valor em reais por grama de ouro 1000 (a confirmar) e data de vigência. Cada registro é imutável; uma correção é um novo registro. A tela mostra o histórico, do mais recente para o mais antigo, com quem registrou.
- **RN-67 Vigência.** O preço vigente numa data é o registro com a maior data de vigência menor ou igual a ela.
- **RN-68 Preço sugerido.** Para peça de material Ouro com índice de preço informado e preço do ouro vigente: preço sugerido = preço do ouro × fator × índice, arredondado em centavos. O fator fica na configuração `fator_preco_ouro`, com valor inicial 1,6. A fórmula ainda não foi confirmada com o proprietário (a confirmar). Sem algum dos três valores, não há preço sugerido e a tela diz o que falta.
- **RN-69 Uso.** O preço sugerido aparece na lista e no detalhe do produto e é o preço de tabela padrão na nova venda quando o produto não tem preço de venda cadastrado. O preço praticado continua editável. O cálculo é uma função do banco, usada pela aplicação e pelo DW.

### 3.8 Relatórios

Os relatórios leem **direto do banco do sistema**, sem ETL, e estão sempre atualizados. O Data Warehouse e o painel do Grafana deixaram de fazer parte do produto: a tela não tem mais o botão do painel nem os gráficos lidos do DW, e as variáveis `PAINEL_URL` e `DW_DATABASE_URL` saíram da aplicação. As regras antigas desta seção (RN-70 a RN-72) foram retiradas.

- **RN-73 Associação e ticket médio.** Número de vendas, ticket médio e associação entre produtos só valem com as vendas registradas na aplicação, que têm número de venda; as vendas importadas da planilha ficam fora. A tela Relatórios não mostra esses indicadores.
- **RN-138 Acesso.** Só o administrador vê a tela Relatórios (permissão `relatorios.ver`); o servidor confere a permissão em cada consulta. As consultas são só de leitura e não leem custo. A tela tem duas seções, cada uma com os próprios filtros guardados na URL; filtrar uma seção não desfaz os filtros da outra.
- **RN-139 Vendas por período — hierarquia.** Ano › mês › dia, por clique:
  - sem ano escolhido, uma linha por ano;
  - ao clicar num ano, os meses daquele ano;
  - ao clicar num mês, os dias daquele mês.

  Em cada nível há gráfico de barras e tabela com o período, as peças vendidas e a receita (R$), com o total do nível. Nos níveis de ano e de mês aparecem só os períodos com venda; no nível de dia, todos os dias do mês, com zero onde não houve venda. Peças e reais ficam em gráficos separados (RN-114). Uma trilha no topo ("Todos os anos › 2025 › Março") volta aos níveis de cima. Filtros de material e de tipo de peça (categoria) se combinam com a hierarquia.
- **RN-140 Vendas por período — fontes e valores.** Entram os itens das vendas confirmadas do sistema, pela data da venda, e o histórico de vendas das planilhas (`venda_historica`), pela data da venda da planilha; cada linha do histórico é uma peça (RN-90). Venda cancelada não entra. Receita = Σ quantidade × preço praticado. No histórico, o valor de venda entra na receita, exceto o simbólico (R$ 0,01) e o vazio, que contam só nas peças. Os valores são somados no banco, sem ponto flutuante.
- **RN-141 Produtos parados — tempo parado.** A data de entrada de cada produto é a do seu registro no sistema (`produto.criado_em`, no fuso de São Paulo): para as peças importadas das planilhas, a data da importação; para as cadastradas depois, a data do cadastro. A data de aquisição não é usada. Tempo parado = hoje (São Paulo) − data de entrada, só para produtos ativos com saldo maior que zero, mostrado em anos, meses e dias pela diferença de calendário do PostgreSQL (`age` entre as datas, sem divisão por 30 ou 365 e sem horas): "1 ano, 2 meses e 3 dias", "16 dias", "Entrou hoje". Para ordenar e comparar, vale o total de dias. Filtros: material, tipo de peça e "Parada há pelo menos" (30, 60, 90, 180 ou 365 dias; padrão 90). O limite define o que conta como parada na tabela de RN-142 e não esconde peças da lista de RN-143.
- **RN-142 Produtos parados — tabela por material e tipo de peça.** Colunas, nesta ordem: Material; Tipo de peça; Peças em estoque (Σ saldo do grupo); Peças paradas (Σ saldo das paradas há pelo menos o limite escolhido); % parada (sem giro) = paradas ÷ estoque do grupo, com uma casa decimal; Parada há mais tempo; Tempo médio parado (média ponderada pelo saldo, arredondada para dias inteiros e mostrada em anos, meses e dias). Ordem: % parada decrescente (pela razão exata), depois peças paradas decrescente. Linha de total no fim, com as mesmas regras. Sob a tabela: "A % compara as peças paradas com o estoque do mesmo tipo: 5 paradas em 100 anéis giram melhor que 4 paradas em 5 colares."
- **RN-143 Produtos parados — lista das peças.** As peças em estoque, das paradas há mais tempo para as mais recentes, com código (link para o produto), descrição, material, tipo, local ("Consignado – Nome", como no estoque, RN-123), saldo, data de entrada e tempo parado. Paginada com 50 por página, informando o total; uma página além da última mostra a última.

### 3.9 Auditoria

- **RN-80** São registrados: login com sucesso e com falha, saída, criação e alteração de usuário, redefinição de senha, alteração de cadastros de domínio, de produto, de consignatário (e anexos), de locais de estoque, a mudança de peças em lote (RN-136) e a alteração de configuração. As operações de estoque já deixam o seu próprio registro imutável.
- **RN-81** O registro guarda quem, quando, a ação, a entidade e os valores de antes e depois, sem senha nem hash. Só o administrador consulta.

### 3.10 Indicadores e escolha do formato de visualização

A aplicação oferece os principais indicadores em mais de um formato de apresentação e ajuda o usuário a escolher o mais adequado ao tipo de dado. A tela Relatórios (3.8) é a análise completa, sobre o DW; esta tela é a visão rápida, sobre o banco operacional.

- **RN-110 Indicadores.** A tela Indicadores mostra três indicadores, todos com os dados do banco operacional:

| Indicador | Medida | Unidade | Formatos | Recomendado |
|---|---|---|---|---|
| Vendas por mês | Quantidade de peças vendidas **ou** valor vendido, escolhido pelo usuário | peças ou R$ | Linha, Barras, Tabela | Linha |
| Estoque por categoria | Soma dos saldos dos produtos ativos | peças | Barras, Rosca, Tabela | Barras (com mais de 5 categorias); Rosca (com até 5) |
| Estoque por material | Soma dos saldos dos produtos ativos | peças | Rosca, Barras, Tabela, Cartões | Rosca (com até 5 materiais); Barras (com mais de 5) |

- **RN-111 Recomendação.** Cada indicador abre no formato recomendado, marcado como "Recomendado" no seletor, com uma frase curta do motivo: série no tempo → linha, porque mostra a tendência; comparação entre muitas categorias → barras ordenadas, porque facilita comparar tamanhos; composição de poucas partes → rosca, porque mostra a participação de cada parte no todo; valores exatos → tabela. A regra é uma função única, testada, que recebe o tipo do dado e a quantidade de itens.
- **RN-112 Escolha do usuário.** O usuário troca o formato de cada indicador a qualquer momento. A tabela está sempre disponível. A escolha vale para a tela aberta; recarregar volta ao recomendado.
- **RN-113 Vendas por mês.** Junta as vendas registradas na aplicação (confirmadas; canceladas não entram) e o histórico de vendas importado das planilhas, separados por origem na tabela e somados no gráfico. Vendas de valor simbólico e vendas sem valor contam na quantidade, mas não no valor. O período padrão são os últimos 24 meses, com meses sem venda exibidos como zero.
- **RN-114 Unidades.** Peças e reais nunca aparecem no mesmo gráfico nem no mesmo eixo. Peso não entra em nenhum indicador.
- **RN-115 Acesso e acessibilidade.** Administrador e Vendedor veem a tela; nenhum indicador mostra custo. Cada gráfico tem título, legenda e descrição acessível, e a tabela é a alternativa textual. A tela funciona a 360 px sem rolagem horizontal.

## 4. Modelo lógico

Banco `nobreza_app` (dados reais) e `nobreza_app_teste` (testes), separados de `dw_joalheria`. No desenvolvimento, os dois ficam no PostgreSQL 18 local. No cliente, só `nobreza_app` existe, num PostgreSQL 18 portátil instalado junto com o sistema, no próprio computador (seção 6B). Um único esquema, `app`.

### 4.1 Papéis de banco

| Papel | Uso | Privilégios |
|---|---|---|
| `nobreza_migracao` | Dono do esquema; aplica migrations | Todos, no esquema `app` |
| `nobreza_aplicacao` | Conexão da aplicação | SELECT em tudo; INSERT e UPDATE nos cadastros, sessão, auditoria (só INSERT), configuração e rascunho de compra; INSERT e DELETE nos anexos de consignatário (RN-121); INSERT (nome) e UPDATE (nome e situação) em `local_estoque`, sem mudar a marca de consignação; EXECUTE nas funções de estoque. **Sem** escrita direta em `venda`, `venda_item`, `movimentacao_estoque` e `saldo_estoque` |

O papel `nobreza_leitura_dw` existe só como NOLOGIN, sem privilégios (seção 6A). A aplicação nunca se conecta como `postgres`.

### 4.2 DDL proposta

Convenções: chaves `bigint` geradas pelo banco; `timestamptz` para momentos e `date` para datas de negócio; valores em `numeric(14,2)`; quantidades inteiras, em peças; nada exclusivo do PostgreSQL 18.

```sql
create schema app;

create table app.usuario (
  id                bigint generated always as identity primary key,
  nome              text not null check (btrim(nome) <> ''),
  login             text not null unique check (login ~ '^[a-z0-9._-]{3,40}$'),
  senha_hash        text not null,
  perfil            text not null check (perfil in ('ADMINISTRADOR', 'VENDEDOR')),
  ativo             boolean not null default true,
  deve_trocar_senha boolean not null default true,
  falhas_login      integer not null default 0 check (falhas_login >= 0),
  bloqueado_ate     timestamptz,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);

create table app.sessao (
  token_hash    text primary key,
  usuario_id    bigint not null references app.usuario,
  criada_em     timestamptz not null default now(),
  ultimo_uso_em timestamptz not null default now(),
  expira_em     timestamptz not null,
  revogada_em   timestamptz
);

create table app.material (
  id    bigint generated always as identity primary key,
  nome  text not null check (btrim(nome) <> ''),
  ativo boolean not null default true
);
create unique index material_nome_uk on app.material (lower(nome));

create table app.categoria (
  id          bigint generated always as identity primary key,
  nome        text not null check (btrim(nome) <> ''),
  usa_tamanho boolean not null default false,
  ativo       boolean not null default true
);
create unique index categoria_nome_uk on app.categoria (lower(nome));

create table app.subcategoria (
  id           bigint generated always as identity primary key,
  categoria_id bigint not null references app.categoria,
  nome         text not null check (btrim(nome) <> ''),
  ativo        boolean not null default true,
  unique (id, categoria_id)
);
create unique index subcategoria_nome_uk on app.subcategoria (categoria_id, lower(nome));

create table app.produto (
  id              bigint generated always as identity primary key,
  codigo          text not null unique check (codigo <> '' and codigo = upper(btrim(codigo))),
  descricao       text not null check (btrim(descricao) <> ''),
  material_id     bigint not null references app.material,
  categoria_id    bigint not null references app.categoria,
  subcategoria_id bigint,
  modo_controle   text not null check (modo_controle in ('UNITARIO', 'QUANTIDADE')),
  peso_gramas     numeric(10,3) check (peso_gramas > 0),
  tamanho         text,
  pedras          text,
  preco_venda     numeric(14,2) check (preco_venda >= 0),
  estoque_minimo  integer check (estoque_minimo >= 0),
  observacao      text,
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  foreign key (subcategoria_id, categoria_id) references app.subcategoria (id, categoria_id)
);

create table app.saldo_estoque (
  produto_id    bigint primary key references app.produto,
  quantidade    integer not null default 0 check (quantidade >= 0),
  atualizado_em timestamptz not null default now()
);

create table app.tipo_movimentacao (
  codigo         text primary key,
  descricao      text not null,
  sinal          smallint not null check (sinal in (-1, 1)),
  eh_venda       boolean not null default false,
  exige_motivo   boolean not null default false,
  origem_exigida text not null check (origem_exigida in ('NENHUMA', 'VENDA_ITEM', 'COMPRA_ITEM')),
  uso_manual     boolean not null default false
);

create sequence app.venda_numero_seq;

create table app.venda (
  id                  bigint generated always as identity primary key,
  numero              bigint not null unique default nextval('app.venda_numero_seq'),
  chave_idempotencia  uuid not null unique,
  data_venda          date not null,
  situacao            text not null default 'CONFIRMADA' check (situacao in ('CONFIRMADA', 'CANCELADA')),
  vendedor_id         bigint not null references app.usuario,
  valor_total         numeric(14,2) not null check (valor_total >= 0),
  observacao          text,
  registrada_em       timestamptz not null default now(),
  cancelada_em        timestamptz,
  cancelada_por       bigint references app.usuario,
  motivo_cancelamento text,
  check (data_venda <= (registrada_em at time zone 'America/Sao_Paulo')::date),
  check ((situacao = 'CANCELADA')
         = (cancelada_em is not null and cancelada_por is not null
            and btrim(coalesce(motivo_cancelamento, '')) <> ''))
);

create table app.venda_item (
  id              bigint generated always as identity primary key,
  venda_id        bigint not null references app.venda,
  produto_id      bigint not null references app.produto,
  quantidade      integer not null check (quantidade > 0),
  preco_tabela    numeric(14,2) check (preco_tabela >= 0),
  preco_praticado numeric(14,2) not null check (preco_praticado >= 0),
  valor_item      numeric(14,2) generated always as (quantidade * preco_praticado) stored,
  unique (venda_id, produto_id)
);

create table app.compra (
  id                  bigint generated always as identity primary key,
  data_compra         date not null,
  situacao            text not null default 'RASCUNHO' check (situacao in ('RASCUNHO', 'CONFIRMADA', 'CANCELADA')),
  observacao          text,
  criada_por          bigint not null references app.usuario,
  criada_em           timestamptz not null default now(),
  confirmada_por      bigint references app.usuario,
  confirmada_em       timestamptz,
  cancelada_por       bigint references app.usuario,
  cancelada_em        timestamptz,
  motivo_cancelamento text
);

create table app.compra_item (
  id             bigint generated always as identity primary key,
  compra_id      bigint not null references app.compra,
  produto_id     bigint not null references app.produto,
  quantidade     integer not null check (quantidade > 0),
  custo_unitario numeric(14,2) not null check (custo_unitario >= 0),
  unique (compra_id, produto_id)
);

create table app.movimentacao_estoque (
  id              bigint generated always as identity primary key,
  produto_id      bigint not null references app.produto,
  tipo_codigo     text not null references app.tipo_movimentacao,
  quantidade      integer not null check (quantidade > 0),
  saldo_apos      integer not null check (saldo_apos >= 0),
  custo_unitario  numeric(14,2) check (custo_unitario >= 0),
  motivo          text,
  venda_item_id   bigint references app.venda_item,
  compra_item_id  bigint references app.compra_item,
  estorna_id      bigint unique references app.movimentacao_estoque,
  data_ocorrencia date not null,
  usuario_id      bigint not null references app.usuario,
  registrada_em   timestamptz not null default now(),
  check (venda_item_id is null or compra_item_id is null),
  check (data_ocorrencia <= (registrada_em at time zone 'America/Sao_Paulo')::date)
);
create index movimentacao_produto_ix on app.movimentacao_estoque (produto_id, id);

create table app.auditoria (
  id           bigint generated always as identity primary key,
  ocorrido_em  timestamptz not null default now(),
  usuario_id   bigint references app.usuario,
  acao         text not null,
  entidade     text not null,
  entidade_id  text,
  dados_antes  jsonb,
  dados_depois jsonb
);

create table app.configuracao (
  chave          text primary key,
  valor          text not null,
  descricao      text not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por bigint references app.usuario
);
```

Complementos da DDL:

- Gatilhos que recusam UPDATE e DELETE em `movimentacao_estoque` e `venda_item`, e DELETE em `venda`, `compra`, `compra_item` confirmada e `auditoria` (I6).
- Gatilho que recusa alteração de `compra_item` quando a compra não está em RASCUNHO.
- `estorna_id` único garante que uma movimentação é estornada no máximo uma vez (I5).
- A chave estrangeira composta de `produto` garante que a subcategoria pertence à categoria do produto.

### 4.3 Tipos de movimentação iniciais

| Código | Sinal | É venda | Exige motivo | Origem exigida | Uso manual |
|---|---|---|---|---|---|
| IMPLANTACAO | +1 | não | não | NENHUMA | sim |
| ENTRADA_COMPRA | +1 | não | não | COMPRA_ITEM | não |
| ESTORNO_COMPRA | −1 | não | sim | COMPRA_ITEM | não |
| SAIDA_VENDA | −1 | sim | não | VENDA_ITEM | não |
| ESTORNO_VENDA | +1 | não | sim | VENDA_ITEM | não |
| SAIDA_PRESENTE | −1 | não | sim | NENHUMA | sim |
| SAIDA_PERDA | −1 | não | sim | NENHUMA | sim |
| SAIDA_ROUBO | −1 | não | sim | NENHUMA | sim |
| AJUSTE_POSITIVO | +1 | não | sim | NENHUMA | sim |
| AJUSTE_NEGATIVO | −1 | não | sim | NENHUMA | sim |

Os códigos coincidem com os de `dim_tipo_movimentacao` sempre que o tipo existe no DW, para o ETL mapear sem tradução. A tela de gestão de tipos fica fora; o domínio vive na tabela.

### 4.4 Operações de estoque (funções)

Todas são `SECURITY DEFINER`, com `search_path` fixo, pertencem a `nobreza_migracao` e rodam numa única transação. Bloqueiam as linhas de saldo em ordem crescente de `produto_id`, para evitar bloqueio mútuo.

| Função | Entrada | Efeito | Perfil exigido |
|---|---|---|---|
| `app.movimentar_manual` | produto, tipo, quantidade, data da ocorrência, motivo, custo unitário, usuário | Uma movimentação de tipo com `uso_manual` e a atualização do saldo | Administrador |
| `app.confirmar_venda` | chave, usuário, data da venda, observação, itens (produto, quantidade, preço praticado) | Venda, itens e uma SAIDA_VENDA por item; devolve a venda existente se a chave já foi usada | Administrador ou Vendedor |
| `app.cancelar_venda` | venda, usuário, motivo | Venda CANCELADA e um ESTORNO_VENDA por item | Administrador |
| `app.confirmar_compra` | compra, usuário | Compra CONFIRMADA e uma ENTRADA_COMPRA por item, com o custo | Administrador |
| `app.cancelar_compra` | compra, usuário, motivo | Rascunho: só muda a situação. Confirmada: CANCELADA e um ESTORNO_COMPRA por item | Administrador |

Uma função interna, sem EXECUTE para a aplicação, concentra a escrita: bloqueia o saldo, valida produto ativo, sinal, saldo suficiente, limite da peça única, motivo e coerência entre o tipo e a origem, grava a movimentação com o saldo resultante e atualiza o saldo.

Erros de negócio são sinalizados com códigos próprios, que a camada de servidor traduz em mensagens:

| Código | Situação |
|---|---|
| NJ001 | Saldo insuficiente |
| NJ002 | Peça única com saldo acima de 1 |
| NJ003 | Produto inexistente ou inativo |
| NJ004 | Usuário inexistente, inativo ou sem o perfil exigido |
| NJ005 | Situação inválida para a operação (venda já cancelada, compra já confirmada) |
| NJ006 | Dados inválidos (sem itens, produto repetido, quantidade, preço, data futura, motivo ausente, tipo não permitido) |
| NJ007 | Implantação em produto que já tem movimentação |

### 4.5 Configuração inicial

| Chave | Valor padrão | Uso |
|---|---|---|
| `dias_produto_parado` | 180 (a confirmar) | RN-61 |
| `fator_preco_ouro` | 1,6 (a confirmar) | RN-68 |

Variáveis de ambiente (nunca versionadas com valor): `DATABASE_URL` (papel da aplicação), `DATABASE_URL_MIGRACAO`, `DATABASE_URL_TESTE`, `DATABASE_URL_TESTE_MIGRACAO` e `DATABASE_URL_LEITURA_DW` (papel de leitura do ETL).

### 4.6 Consignatários

```sql
create table app.consignatario (
  id            bigint generated always as identity primary key,
  nome          text not null check (nome <> '' and nome = btrim(nome) and length(nome) <= 120),
  cpf           text unique check (app.cpf_valido(cpf)),
  telefone      text,     -- até 40 caracteres
  endereco      text,     -- até 300
  observacao    text,     -- até 1000
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table app.consignatario_anexo (
  id               bigint generated always as identity primary key,
  consignatario_id bigint not null references app.consignatario,
  nome_arquivo     text not null,
  tipo             text not null check (tipo in ('application/pdf', 'image/jpeg', 'image/png')),
  tamanho_bytes    integer not null check (tamanho_bytes between 1 and 10485760),
  conteudo         bytea not null,  -- assinatura conferida de acordo com o tipo
  enviado_em       timestamptz not null default now(),
  enviado_por      bigint not null references app.usuario
);

alter table app.produto
  add column consignatario_id bigint references app.consignatario,
  add check ((local_estoque is not distinct from 'Consignado') = (consignatario_id is not null));
```

Gatilhos: o produto só passa a apontar para um consignatário ativo (RN-125), e a inativação de quem tem peça consignada com saldo é recusada (RN-124).

### 4.7 Locais de estoque

```sql
create table app.local_estoque (
  id            bigint generated always as identity primary key,
  nome          text not null unique check (nome <> '' and nome = btrim(nome) and char_length(nome) <= 60),
  consignado    boolean not null default false check (not consignado or nome = 'Consignado'),
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
-- Únicos: lower(nome); no máximo um local com consignado = true.

alter table app.produto
  -- substitui o CHECK da lista fixa de locais
  add foreign key (local_estoque) references app.local_estoque (nome) on update cascade,
  add column local_alterado_em timestamptz;  -- RN-134, preenchida pelo gatilho
```

Gatilhos: o local Consignado não é renomeado, inativado nem perde a marca (RN-129); um local com peça com saldo não é inativado (RN-131); a peça só passa a um local ativo (RN-130) e guarda o momento da mudança de local ou de pessoa, sem contar a atualização em cascata de um local renomeado (RN-134). A mudança em lote (RN-135) é feita pelo servidor numa única transação: bloqueia o destino e as peças (em ordem de id), confere todas, atualiza o local e grava a auditoria.

## 5. Telas e navegação

Interface em português do Brasil, valores em reais e datas no formato dia/mês/ano, no fuso de São Paulo. Largura mínima de 360 px. No celular, a navegação fica num menu recolhido; no desktop, numa barra lateral. | Rota | Tela | Conteúdo | Situação |
|---|---|---|---|
| `/login` | Login | Login, senha, mensagem de erro única | Implementada |
| `/trocar-senha` | Troca de senha | Senha atual, nova e confirmação; obrigatória no primeiro acesso | Implementada |
| `/` | Início | Atalhos e totais de vendas do dia e do mês (RN-64) | Implementada |
| `/relatorios` | Relatórios | Vendas por período (ano › mês › dia) e produtos parados, lidos do banco do sistema, com filtros de material e tipo de peça (3.8) | Implementada |
| `/indicadores` | Indicadores | Vendas por mês, estoque por categoria e por material, com seletor de formato e formato recomendado (3.10) | Implementada |
| `/admin/usuarios` | Usuários | Lista, criar, editar, desativar, redefinir senha | Implementada |
| `/admin/cadastros` | Cadastros | Materiais, categorias e subcategorias | Implementada |
| `/admin/locais` | Locais de estoque | Lista com peças com saldo e situação; criar, renomear, inativar e reativar (RN-128 a RN-131) | Implementada |
| `/admin/configuracoes` | Configurações | Parâmetros de 4.5 | Implementada |
| `/admin/auditoria` | Auditoria | Lista filtrável por período, usuário e entidade | Implementada |
| `/produtos` | Produtos | Busca e filtros de RN-25; lista com código, descrição, categoria, saldo, local e preço | Implementada |
| `/produtos/novo`, `/produtos/[id]/editar` | Cadastro de produto | Campos de RN-21; saldo inicial opcional no cadastro novo | Implementada |
| `/produtos/[id]` | Detalhe do produto | Dados, saldo (com "Consignado – Nome", RN-123), último local alterado (RN-134) e histórico de RN-37 | Implementada |
| `/produtos/mover` | Mover peças | Origem e destino, lista das peças marcadas, confirmação com o total (RN-132 a RN-135) | Implementada |
| `/consignatarios` | Consignatários | Lista com busca por nome e CPF e situação (RN-119) | Implementada |
| `/consignatarios/novo`, `/consignatarios/[id]/editar` | Cadastro de consignatário | Nome, CPF, telefone, endereço e observação (RN-116, RN-117) | Implementada |
| `/consignatarios/[id]` | Ficha do consignatário | Dados, peças consignadas com o atalho "Devolver peças" (RN-137), anexos, inativar e reativar (RN-120, RN-121, RN-124) | Implementada |
| `/estoque/movimentar` | Saída ou ajuste | Produto, tipo, quantidade, data e motivo | Implementada |
| `/vendas/nova` | Nova venda | Busca de produto, lista de itens com quantidade e preço, total, data e confirmar | Implementada |
| `/vendas`, `/vendas/[id]` | Vendas | Lista por período; detalhe com itens e cancelamento | Implementada |
| `/compras`, `/compras/[id]` | Compras | Lista; rascunho com itens, cadastro rápido, confirmar e cancelar | Versão posterior |
| `/consultas` | Consultas | Sem estoque, parados, mais vendidos, baixo estoque | Versão posterior |

Fluxo de venda no celular, que é o caminho mais usado: Início → Nova venda → digitar código ou descrição → tocar no produto (entra com quantidade 1 e o preço do cadastro) → ajustar o preço, se preciso → Confirmar → tela da venda com o número. São cinco toques para uma peça com preço de tabela.

## 6. Importação dos dados reais

A aplicação começa com os dados reais das planilhas de `data/raw/`. A importação é feita **uma única vez**, num banco sem produtos, por comando de linha. Os arquivos de origem são abertos somente para leitura e nunca alterados. As contagens citadas vêm de `docs/source_inventory.md` (inspeção de 2026-10-31) e são conferidas pela própria importação.

### 6.1 Fontes e alcance

| Fonte | Tratamento |
|---|---|
| Aba FOLHEADOS (linhas 3–1543) | Fonte principal. Cada linha é uma peça |
| Aba RAMON - PEÇAS | Só entram as peças cujo código não existe em FOLHEADOS (274 dos 275 códigos já existem lá, com o mesmo custo). O bloco de colunas deslocadas, as linhas de serviço e conserto e o registro de pagamentos (linhas 288 em diante) não entram |
| Aba CATEGORIAS | Não usada (uma única célula) |
| CLS (catálogo de ouro) | **Importado**: cada linha é uma peça de ouro em estoque, saldo 1. Colunas: CODIGO, CATEGORIA, DESCRIÇÃO, PESO, Ø (tamanho, só em anéis) e Ind Preço. Não tem valor nem data de aquisição: os campos ficam vazios para o cliente preencher |

### 6.2 Regras de transformação

- **RN-90 Grão.** Uma linha da planilha é uma peça física: produto `UNITARIO` (a confirmar), nas três fontes. Nenhum produto `QUANTIDADE` é criado pela importação.
- **RN-91 Código.** Sem espaços nas pontas e em maiúsculas. Linhas com código "Serviço" não são peças e são rejeitadas. Códigos repetidos (6 casos observados) têm **todas** as ocorrências rejeitadas: a aplicação não inventa código. O administrador cadastra essas peças depois, à mão.
- **RN-92 Material.** Código no padrão `R07…` → Prata; padrão `N-NNNN` → Folheado (a confirmar); toda linha do CLS → Ouro. Código fora desses padrões é rejeitado. Um código do CLS que coincida com um de FOLHEADOS ou RAMON tem as duas ocorrências rejeitadas.
- **RN-93 Categoria.** FOLHEADOS e RAMON: a primeira palavra da descrição, comparada com uma tabela de grafias observadas (por exemplo, BRINCO, BINCO e BRNCO → Brinco). CLS: a coluna CATEGORIA, normalizada pela mesma tabela (18 grafias observadas, com maiúsculas e minúsculas misturadas). Palavra fora da tabela → categoria "A classificar", para revisão. As categorias Anel e Aliança são criadas com `usa_tamanho = true`. O prefixo numérico do código não é usado: o significado não foi confirmado.
- **RN-94 Demais campos.** Descrição como está, sem espaços nas pontas. Peso → `peso_gramas` (a confirmar) (unidade não declarada). Índice: coluna INDICE (FOLHEADOS) e Ind Preço (CLS) → `indice_preco`. Valor e data de aquisição: VALOR DE COMPRA e DATA DA COMPRA em FOLHEADOS e RAMON; vazios no CLS. A coluna de lucro e a coluna sem título são ignoradas.
- **RN-94A Tamanho.** TAMANHO (FOLHEADOS) e Ø (CLS) só são gravados em `tamanho` quando a categoria usa tamanho (RN-21A). Em outra categoria, o valor fica guardado em `produto_origem.tamanho_original` e a linha gera uma ocorrência REVISAR; nada é descartado em silêncio.
- **RN-95 Situação pelo local do estoque.**

| LOCAL DO ESTOQUE | Situação | Saldo | Local na aplicação |
|---|---|---|---|
| ESTOQUE, ARMARIO, MALETA 1, 2 MALETA, "novo" | Em estoque | 1 (implantação) | O mesmo, normalizado: Estoque, Armário, Maleta 1, Maleta 2 |
| Nome de pessoa | Consignada | 1 (implantação) | Consignado, ligada ao consignatário com esse nome (RN-127) |
| VENDIDO | Vendida, com ou sem data de venda. Sem data, não gera histórico de venda nem ocorrência de revisão | 0 | — |
| "sumiu" | Perdida | 0 | — |
| Vazio | A revisar (a confirmar) | 0 | — |

- **RN-96 Venda prevalece.** Uma linha com data de venda válida é tratada como vendida, qualquer que seja o local (11 casos observados com local diferente de VENDIDO). A divergência fica registrada para revisão.
- **RN-97 Implantação.** Cada peça com saldo 1 recebe uma movimentação `IMPLANTACAO`, com custo unitário igual ao valor de aquisição (vazio no CLS) e data da ocorrência igual à data da importação. Peças com saldo 0 não recebem movimentação.
- **RN-98 Origem.** Toda peça importada guarda o arquivo, a aba e a linha de origem, o local original, o tamanho original e a situação original (tabela `produto_origem`).
- **RN-99 Histórico de vendas.** Cada linha com data de venda válida gera um registro em `venda_historica`: data, valor de venda (pode estar vazio) e valor de compra. Valor de R$ 0,01 é marcado como **simbólico** e não entra no faturamento. Esses registros **não** são vendas da aplicação: não têm número de venda, não entram em ticket médio nem em associação e não são cancelados. O nome do cliente **nunca** é importado. Data de venda inválida (1 caso observado) leva a linha para a lista de revisão.
- **RN-100 Perdas da planilha.** Peças "sumiu" ficam registradas em `produto_origem` com a situação PERDIDA, sem movimentação: a data da perda é desconhecida e não é inventada.

### 6.3 Execução e auditoria

- **RN-101** O comando recusa a execução se já houver qualquer produto no banco. Repetir a importação exige um banco recriado, com confirmação explícita do usuário.
- **RN-102** Tudo numa única transação: ou a importação inteira entra, ou nada entra.
- **RN-103** Cada execução gera um lote (`importacao_lote`) com início, fim, arquivo e contagens por aba: linhas lidas, peças importadas, vendas históricas e rejeições. Cada rejeição ou pendência de revisão (`importacao_ocorrencia`) guarda aba, linha, motivo e o código, **sem** descrição, cliente nem nome de pessoa.
- **RN-104** O relatório do comando no terminal mostra só contagens e motivos agrupados. Nenhum nome de pessoa aparece em log, terminal ou auditoria.
- **RN-105** Critério de aceite: lidas = importadas + rejeitadas para cada aba e para o CLS; a soma dos saldos é igual ao número de peças em estoque e consignadas; o invariante I2 vale para todas as peças.

### 6.4 Tabelas novas

```sql
alter table app.produto
  add column indice_preco    numeric(14,4) check (indice_preco > 0),
  add column valor_aquisicao numeric(14,2) check (valor_aquisicao >= 0),
  add column data_aquisicao  date,
  add column local_estoque  text check (local_estoque in ('Estoque', 'Armário', 'Maleta 1', 'Maleta 2', 'Consignado'));
-- A pessoa da peça consignada: produto.consignatario_id (seção 4.6).
-- A lista fixa de locais deu lugar ao cadastro de locais (seção 4.7).

create table app.importacao_lote (
  id            bigint generated always as identity primary key,
  arquivo       text not null,
  iniciado_em   timestamptz not null default now(),
  concluido_em  timestamptz,
  usuario_id    bigint not null references app.usuario,
  contagens     jsonb not null default '{}'
);

create table app.importacao_ocorrencia (
  id       bigint generated always as identity primary key,
  lote_id  bigint not null references app.importacao_lote,
  aba      text not null,
  linha    integer not null,
  codigo   text,
  tipo     text not null check (tipo in ('REJEITADA', 'REVISAR')),
  motivo   text not null
);

create table app.produto_origem (
  produto_id        bigint primary key references app.produto,
  lote_id           bigint not null references app.importacao_lote,
  aba               text not null,
  linha             integer not null,
  arquivo           text not null,
  local_original    text,
  tamanho_original  text,
  situacao_original text not null check (situacao_original in ('EM_ESTOQUE', 'CONSIGNADA', 'VENDIDA', 'PERDIDA', 'REVISAR'))
);

create table app.preco_ouro (
  id               bigint generated always as identity primary key,
  valor_grama      numeric(14,2) not null check (valor_grama > 0),
  vigente_desde    date not null,
  registrado_em    timestamptz not null default now(),
  registrado_por   bigint not null references app.usuario
);

create table app.venda_historica (
  id            bigint generated always as identity primary key,
  produto_id    bigint not null references app.produto,
  lote_id       bigint not null references app.importacao_lote,
  data_venda    date not null,
  valor_venda   numeric(14,2) check (valor_venda >= 0),
  valor_compra  numeric(14,2) check (valor_compra >= 0),
  simbolico     boolean not null default false
);
```

`preco_ouro` é imutável (gatilho que recusa UPDATE e DELETE). Um gatilho em `produto` recusa `tamanho` preenchido quando a categoria não usa tamanho, e `data_aquisicao` futura. A função `app.preco_sugerido(produto_id, data)` implementa RN-68.

`local_original` guarda o texto da planilha e pode conter nome de pessoa: é dado pessoal, lido só pela aplicação e **nunca** exportado ao DW. `local_estoque` e o consignatário podem ser alterados pelo administrador na edição do produto ou em lote (3.3B), com auditoria. A mudança de local não é movimentação de estoque e não altera o saldo (RN-134).

### 6.5 Leitura dos arquivos

O comando `npm run importar:planilhas -- <caminho do XLSX>` lê o arquivo com a biblioteca ExcelJS, dentro de `web/` [decisão E9]. Os testes usam uma planilha de teste gerada pelo próprio teste, com linhas inventadas que reproduzem cada caso das regras RN-90 a RN-100; a planilha real nunca vai para o repositório nem para os testes.

## 6A. Papel de leitura para o DW (revogado)

O papel `nobreza_leitura_dw` era usado pelo ETL do Data Warehouse, com SELECT em parte das tabelas de `app` e sem nunca enxergar consignatários, usuários, sessões nem auditoria (migrations 0008, 0011 e 0012). O DW deixou de fazer parte do produto e a migration 0013 revoga **todos** os privilégios do papel no banco: tabelas, colunas, funções, sequências, esquemas e a conexão. Ela aborta se sobrar alguma concessão.

O papel continua existindo, sempre **NOLOGIN**, porque as migrations antigas o citam e um banco novo ainda é criado do zero por elas (no desenvolvimento, pelo script `web/db/bootstrap/02_criar_papel_leitura_dw.sql`; no cliente, pelo primeiro uso).

## 6B. Execução no computador do cliente

O sistema roda só no computador do cliente (Windows), sem nada na internet. O instalador `Instalar Nobreza Jóias.exe` (gerado com o IExpress do Windows, ver `web/README.md`) instala, sem exigir administrador, em `%LOCALAPPDATA%\NobrezaJoias\`:

| Pasta | Conteúdo | Na atualização |
|---|---|---|
| `programa\` | Lançador `Nobreza Jóias.exe`, Node.js 22 portátil, servidor Next.js (saída `standalone`), PostgreSQL 18 portátil (`bin`, `lib`, `share` e o runtime do Visual C++), migrations, dados iniciais e `Restaurar backup.cmd` | Substituída |
| `dados\` | Pasta de dados do PostgreSQL | Preservada |
| `config\` | Portas e senhas geradas no primeiro uso, acessível só pelo usuário do Windows | Preservada |
| `edge\`, `logs\` | Perfil próprio da janela do Edge e registros | Preservados |

- **Lançador.** Uma execução por instalação. Sobe o banco e o servidor só em `127.0.0.1` (portas 54329 e 3210), abre o Microsoft Edge em modo aplicativo (`--app`, perfil próprio) e, quando a última janela fecha, encerra o servidor e o banco (`pg_ctl stop -m fast`). Abrir o atalho com o sistema já aberto só abre outra janela. Porta ocupada por outro programa: mensagem clara, e o sistema não abre. Sem o Edge, o sistema abre no navegador padrão e uma janela pequena controla o encerramento.
- **Primeiro uso.** Sem `dados\` e sem `config\`: `initdb` (UTF-8, `Portuguese_Brazil.1252`, `scram-sha-256`), `listen_addresses = '127.0.0.1'`, `pg_hba.conf` só com `127.0.0.1/32` e `::1/128`; papéis `nobreza_migracao` e `nobreza_aplicacao` com senhas aleatórias e `nobreza_leitura_dw` NOLOGIN; banco `nobreza_app` como no bootstrap; restauração dos dados iniciais e migrations pendentes. Tudo é feito numa pasta provisória que só vira `dados\` no fim: uma falha no meio não deixa um banco pela metade. Nenhuma senha fixa vai no pacote.
- **A cada abertura.** Backup (`pg_dump -Fc`) em `Documentos\Nobreza Jóias\Backups\nobreza_AAAAMMDD_HHMM.dump`, mantendo os 30 mais recentes; depois, as migrations pendentes. Se uma migration falhar, o sistema não abre e a mensagem informa o backup feito logo antes.
- **Restauração.** `Restaurar backup.cmd` (também no menu Iniciar) recusa a execução com o sistema aberto, pede que se digite RESTAURAR, faz antes um backup dos dados atuais e então recria `nobreza_app` com os dados do backup escolhido e aplica as migrations.
- **Segurança.** Login obrigatório; o cookie de sessão dispensa `Secure` só em `127.0.0.1`, `localhost` e `[::1]` (RN-05). Nenhuma chamada externa em tempo de execução. Acesso por outro computador da rede fica fora.

Manual do cliente: `docs/app_web/manual_instalacao.md`.

## 7. Testes

| Nível | Alvo | Onde roda |
|---|---|---|
| Unitário | Validação de entrada, permissões, tradução de erros | Sem banco |
| Integração | Migrations, privilégios do papel da aplicação, funções de estoque, invariantes I1 a I10, concorrência (RN-31, RN-43) | `nobreza_app_teste` |
| Ponta a ponta | Login e fluxo de venda, se o prazo permitir | Aplicação em execução |

Os dados dos testes são inventados e criados pelo próprio teste ("dados de teste"); dado real nunca entra nos testes. Os testes de integração recriam o esquema `app` do banco de teste. A rotina recusa a execução se o nome do banco não terminar em `_teste`. Os testes rodam a aplicação com o papel `nobreza_aplicacao`, e não com o dono do esquema, para que os privilégios também sejam testados.

## 8. Fora do escopo

Clientes, fornecedores, financeiro, fotos, comprovantes, exportação, recuperação de senha por e-mail, transferência entre locais como movimentação, preço por índice, agrupamento por modelo, forma de pagamento, desconto sobre o total, devolução e troca, cancelamento parcial, gestão de tipos de movimentação pela interface, exclusão física e modo offline. Na primeira versão também ficam fora as compras e as consultas operacionais (E10).
