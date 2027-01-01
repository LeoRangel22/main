# Registrar sinal recebido — patch em revisão

Base: `2d7d08f4970c6f6403cc951707e27fde8e38dab7` (`LeoRangel22/main`).

## Comportamento preparado

- Atalho visível “Registrar sinal recebido” na linha de ações já existente do card da proposta, fora dos detalhes recolhidos. O gate de card compacto mantém o limite de altura de 360px nos dois tamanhos de tela.
- Seletor independente em Operação, antes da agenda: o evento ainda não precisa estar confirmado para acessar a conferência do sinal.
- Os atalhos abrem `validateOpsSignal`, com conferência bancária obrigatória e preservação da etapa por padrão.
- A sessão deve ser autorizada pela regra existente `isSignalSession`. Sem alteração de perfis, políticas de banco ou permissões.
- Somente propostas vigentes, fora de rascunho, sem aditivo, cancelamento, pós-venda ou sinal já validado são oferecidas pelos novos atalhos. A elegibilidade é conferida novamente após a leitura atualizada e a conferência.
- Exclusão mútua no fluxo compartilhado impede conferências concorrentes por atalhos ou entradas antigas. Sessão e trava de autenticação são rechecadas após esperas, inclusive após persistência: um retorno tardio não é aplicado à nova sessão nem repetido automaticamente. Isso não afirma que a gravação anterior deixou de ocorrer.
- A vinculação dos atalhos acompanha a substituição do quadro do funil.

Não cria solicitação de cobrança, não confirma reserva nem libera operação automaticamente. O fluxo antigo mantém suas opções e verificações. Nenhuma alteração em `app.js`, backend, dados de clientes ou registros financeiros.

## Registro da preparação inicial

- Cinco arquivos JavaScript passaram por análise sintática em V8 hospedado.
- 22/22 verificações do arquivo `checks/signal-entry-access.test.cjs` passaram em V8 hospedado, com adaptadores em memória para Node test/assert/fs/path e clone de fixtures sintéticas. Isso não constitui execução de Node, navegador, aplicação ou banco.
- Oito cenários Playwright preparados em `tests/signal-entry-access.spec.js`; nessa primeira etapa ainda não tinham sido executados.
- Revisão independente do desenho e dos deltas: apto para ramo isolado em revisão; nenhum GO de homologação ou produção.
- Conferência estática: `event-operations.js` mudou somente no fluxo `validateOpsSignal`; conteúdo anterior de `payment-ui.js` preservado, com entradas adicionadas.
- Workflows existentes foram consultados: push de main/PR para main e verificação posterior de main. A etapa inicial não criou PR; a autorização posterior de testes abriu a [PR #160](https://github.com/LeoRangel22/main/pull/160), sem merge/deploy.

## Gates antes de publicar

A [PR #160](https://github.com/LeoRangel22/main/pull/160) executa os checks Node, os oito cenários Chromium (desktop/mobile), integração com PostgreSQL descartável e os gates existentes de qualidade nos três navegadores. Consultar os resultados do HEAD exato na PR; este documento não substitui o recibo de execução.

A integração específica carrega a proposta sintética pelo histórico normal usando uma leitura autenticada do PostgreSQL local, e exige contador de leitura maior que zero. Abre e cancela a conferência pelos dois atalhos, verifica a checkbox bancária inicialmente desmarcada, recusa qualquer RPC e compara proposta, oportunidade, outbox e reservas antes/depois. Tudo fica em transação desfeita. O teste do perfil negado simula o retorno falso do guard da interface; as permissões do servidor continuam cobertas pelos gates SQL existentes, sem alteração de política.

Os dois fixtures antigos foram adaptados apenas para fornecer DOM mínimo exigido pelas novas proteções; suas asserções foram preservadas. O teste de dupla ativação do ajuste mantém o primeiro save pendente de forma controlada para comprovar a exclusão mútua sem depender da velocidade local do PostgreSQL, preservando a exigência de uma única chamada e uma única V2.

A fonte bruta excluída de `app.js` não foi aberta ou alterada nesta preparação. O CI executa a integração do artefato canônico, com fixtures sintéticas e rede externa bloqueada nos cenários. Nenhum teste de produção, pagamento real ou dado de cliente é autorizado. Publicação exige aprovação específica depois de todos os gates do HEAD passarem.

## Reversão

Antes de publicação, descartar este ramo isolado preserva main. Se futuramente aprovado e integrado, reverter o commit completo do patch; não há migração, configuração, scheduler ou alteração de dados a desfazer nesta preparação.

O gate WebKit também expôs uma leitura antecipada do contador do SDK no teste de recuperação de senha. A asserção aguarda a inicialização explícita por condição (sem sleep/retry do teste), mantendo a exigência de nenhuma solicitação automática. O código de autenticação não mudou.

A regressão identificou 351px no desktop e 370px no celular com quebra da linha de ações. O ajuste responsivo é restrito aos cards com o atalho: uma linha flexível, texto completo com quebra dentro dos botões e alvo mínimo de 44px. O limite original de 360px foi mantido; um cenário adicional de geometria/leitura do botão integra o gate nos três navegadores. Os resultados do SHA final devem comprovar ambos os tamanhos.
