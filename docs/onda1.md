# Onda 1 · 12/12/2026
Base c89f394. Etapas em app.js (getSalesFunnelState) e commercial-rules.js (getWorkingProposals). Hoje usa getActionTasks, CommercialPriority.rank e renderActionTasks. Editor em app.js e sales-guide.js, agenda em getCommercialCalendarEntries, custo em production-ui.js e production-planning.js, saúde em runSystemHealthCheck. O gestor autorizou substituir a confirmação por status pela evidência financeira e preservar os casos históricos para conferência.

A consulta de leitura encontrou 37 propostas enviadas e 6 em negociação pelo status. Três e duas, respectivamente, têm apenas notas internas na conversa. getConversationWait devolve unknown e o quadro apresenta 34 e 4. Os 35 prazos vencidos de propostas passam a 36 ao incluir uma oportunidade sem proposta nem solicitação vinculada. Os IDs ficam no relatório privado. Nenhum registro foi alterado.

No navegador, EventPerformance.samples() retorna tempos locais em ms até ação disponível, resultado de busca e reencontro do cartão, com faixa de tela e tamanho da carteira. Sem envio externo.

## Etapa única

A decisão financeira usa os campos do resumo do servidor vinculados à revisão. O comprovante mantém o sinal em conferência. Uma exceção exige gestor, motivo, versão atual e aceite datado. A exceção não registra crédito nem reserva. O relatório identifica uma venda histórica para conferência, com status gravado preservado.

Instalar a migração 20261213030000_commercial_stage antes do front-end após a revisão privada. Recarregar o painel para obter a evidência auditada. A view event_commercial_stage é restrita à equipe. A função approve_sale_exception não é chamada automaticamente. O painel de Reservas permite ao gestor ajustar a janela de atendimento e o prazo de primeira resposta. Para reverter, restaurar a interface anterior e executar o arquivo homônimo de rollback. O histórico de exceções e os parâmetros de atendimento são preservados.

Os testes stage-parity verificam casos de decisão, a consulta autenticada, a recusa sem sessão e a reinstalação após rollback em banco descartável. A simulação não reclassifica dados. Validar os IDs privados com a gestão antes da publicação. Não publicar a mudança de selo da PR 145 em paralelo sem conciliar o mesmo trecho da agenda.
