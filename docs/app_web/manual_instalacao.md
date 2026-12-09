# Nobreza Jóias: manual de instalação e uso

O sistema funciona só neste computador, sem internet. Os dados ficam no próprio computador, e uma cópia de segurança (backup) é feita automaticamente sempre que o sistema é aberto.

## 1. Instalar

1. Dê dois cliques em **Instalar Nobreza Jóias.exe**.
2. Na primeira vez, o Windows pode mostrar o aviso **"O Windows protegeu o computador"** (SmartScreen), porque o instalador não tem assinatura digital. Clique em **Mais informações** e depois em **Executar assim mesmo**.
3. Ao final aparece a mensagem "O Nobreza Jóias foi instalado". Responda **Sim** para abrir agora.

Não é preciso ser administrador do computador. O instalador cria:

- o atalho **Nobreza Jóias** na área de trabalho;
- no menu Iniciar, a pasta **Nobreza Jóias**, com o atalho do sistema e o **Restaurar backup do Nobreza Jóias**.

## 2. Abrir e fechar

- Abra pelo atalho **Nobreza Jóias**. Aparece uma janela pequena com o andamento e, em seguida, o sistema numa janela própria (do Microsoft Edge, sem barra de endereço).
- **Na primeira abertura**, o sistema prepara o banco de dados com os dados da loja. Isso leva alguns segundos (em computadores mais lentos, alguns minutos). Nas próximas vezes, abre mais rápido.
- Entre com o seu login e a sua senha.
- Para encerrar, feche a janela do sistema. O banco de dados é fechado sozinho logo em seguida.
- Se o atalho for aberto com o sistema já aberto, só aparece outra janela.

Se aparecer uma mensagem de que uma **porta está ocupada**, outro programa está usando o mesmo número de conexão: feche esse programa ou reinicie o computador e abra o sistema de novo.

## 3. Onde ficam as coisas

| O quê | Onde |
|---|---|
| Programa e dados do sistema | `C:\Users\<seu usuário>\AppData\Local\NobrezaJoias` |
| Backups automáticos | `Documentos\Nobreza Jóias\Backups` |

Não apague nem mova nada da pasta `NobrezaJoias`. Ela guarda os dados da loja e as senhas internas do banco.

## 4. Backups

- A cada abertura do sistema é gravado um arquivo `nobreza_AAAAMMDD_HHMM.dump` (por exemplo, `nobreza_20261208_0930.dump` é de 8/12/2026 às 9h30).
- Ficam guardados os **30 mais recentes**; os mais antigos são apagados automaticamente.
- Recomendação: copie de vez em quando a pasta `Documentos\Nobreza Jóias\Backups` para um pen drive ou para outro lugar fora do computador. Se o computador quebrar, é dessa cópia que os dados voltam.

## 5. Restaurar um backup

Restaurar **substitui todos os dados atuais** pelos do backup escolhido. Use só quando precisar voltar os dados a um momento anterior.

1. Feche o sistema.
2. No menu Iniciar, abra **Nobreza Jóias › Restaurar backup do Nobreza Jóias**.
3. Aparece a lista dos backups, do mais recente para o mais antigo. Digite o número do backup e tecle Enter.
4. Para confirmar, digite **RESTAURAR** (em maiúsculas) e tecle Enter. Qualquer outra resposta cancela sem alterar nada.
5. Antes de substituir os dados, o sistema grava um backup dos dados atuais. Assim, uma restauração feita por engano também pode ser desfeita.
6. Quando aparecer "Restauração concluída", abra o sistema normalmente.

Para restaurar um backup que está em outro lugar (por exemplo, no pen drive), arraste o arquivo `.dump` sobre o atalho **Restaurar backup do Nobreza Jóias**.

## 6. Atualizar o sistema

Execute o novo **Instalar Nobreza Jóias.exe**. Se o sistema estiver aberto, ele é fechado antes. Os dados, as senhas e os backups são mantidos; na próxima abertura, o sistema faz o backup e atualiza o banco de dados. Se a atualização do banco falhar, o sistema não abre e a mensagem informa o nome do backup feito logo antes.

## 7. Se algo der errado

Os registros ficam em `C:\Users\<seu usuário>\AppData\Local\NobrezaJoias\logs`. Envie essa pasta a quem dá suporte ao sistema. Ela não contém senhas.
