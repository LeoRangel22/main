# Registrar sinal recebido — patch em revisão

Base: `2d7d08f4970c6f6403cc951707e27fde8e38dab7` (`LeoRangel22/main`).

## Comportamento preparado

- Atalho visível “Registrar sinal recebido” no card da proposta, fora dos detalhes recolhidos.
- Seletor independente em Operação, antes da agenda: o evento ainda não precisa estar confirmado para acessar a conferência do sinal.
- Os atalhos abrem `validateOpsSignal`, com conferência bancária obrigatória e preservação da etapa por padrão.
- A sessão deve ser autorizada pela regra existente `isSignalSession`. Sem alteração de perfis, políticas de banco ou permissões.
- Somente propostas vigentes, fora de rascunho, sem aditivo, cancelamento, pós-venda ou sinal já validado são oferecidas pelos novos atalhos. A elegibilidade é conferida novamente após a leitura atualizada e a conferência.
- Exclusão mútua no fluxo compartilhado impede conferências concorrentes por atalhos ou entradas antigas. Sessão e trava de autenticação são rechecadas após esperas.
- A vinculação dos atalhos acompanha a substituição do quadro do funil.

Não cria solicitação de cobrança, não confirma reserva nem libera operação automaticamente. O fluxo antigo mantém suas opções e verificações. Nenhuma alteração em `app.js`, backend, dados de clientes ou registros financeiros.

## Evidências desta preparação

- Cinco arquivos JavaScript passaram por análise sintática em V8 hospedado.
- 22/22 verificações do arquivo `checks/signal-entry-access.test.cjs` passaram em V8 hospedado, com adaptadores em memória para Node test/assert/fs/path e clone de fixtures sintéticas. Isso não constitui execução de Node, navegador, aplicação ou banco.
- Oito cenários Playwright preparados em `tests/signal-entry-access.spec.js`, sem execução nesta tarefa.
- Revisão independente do desenho e dos deltas: apto para ramo isolado em revisão; nenhum GO de homologação ou produção.
- Conferência estática: `event-operations.js` mudou somente no fluxo `validateOpsSignal`; conteúdo anterior de `payment-ui.js` preservado, com entradas adicionadas.
- Workflows existentes foram consultados: push de main/PR para main e verificação posterior de main. Não foi criada PR nem disparado workflow por esta preparação.

## Validação ainda necessária

Em executor autorizado e isolado, usar as dependências e procedimentos existentes para executar os checks Node e os oito cenários Playwright, inclusive mobile, desktop, cancelamento, sessão alterada, acesso não autorizado e concorrência com entrada antiga. Depois, executar os gates de integração existentes para o artefato exato; testes de gravação somente em banco de teste isolado, nunca em produção.

A revisão não autentica compatibilidade com o código bruto excluído de `app.js`. A integração dos módulos e o comportamento visual real permanecem pendentes. Não declarar pronto para uso no sistema publicado antes dessa validação e da autorização específica de publicação.

## Reversão

Antes de publicação, descartar este ramo isolado preserva main. Se futuramente aprovado e integrado, reverter o commit completo do patch; não há migração, configuração, scheduler ou alteração de dados a desfazer nesta preparação.
