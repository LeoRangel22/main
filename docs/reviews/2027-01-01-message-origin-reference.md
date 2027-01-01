# P0-R1 — referência registrada de mensagens (candidato)

Base original do candidato: `c1761b41489cdef904fd80ffee735840ba713078`. Base do artefato combinado preparado: `3dc6a1f2308e86f3941ce742d278ae899ba533e9` (PR163 integrada). Parte independente da onda #161.

## Problema e comportamento preparado

O histórico de um evento agrega mensagens de suas versões. A interface anterior mostrava canal, data, texto e entrega, sem mostrar proposta/versão e revisão registradas. Uma resposta tardia à V1 podia aparecer na conversa aberta a partir da V2 sem essa distinção visível.

O candidato acrescenta a referência em cada mensagem e no último registro usado pelo resumo da conversa. A versão comercial vem da proposta identificada exatamente no registro; a revisão vem exclusivamente de `event_messages.proposal_revision`. A revisão técnica atual da proposta não completa campos ausentes. Mensagens de outra versão são identificadas sem serem ocultadas, transferidas ou tratadas como aprovação da seleção.

Origem ausente, proposta não carregada, metadados inválidos e identidades conflitantes ficam explícitos. Se a origem está carregada mas a proposta selecionada não está, a referência da mensagem permanece e a comparação com a seleção é declarada não comprovada. Histórico legado sem revisão continua sem revisão. Leitura desatualizada/sessão diferente não recebe um rótulo de origem atualizada. Os rótulos descrevem metadados registrados; não autenticam autoria nem representam aceite comercial.

## Fonte e contrato delimitados

- PR #162 / migração `20270101203500_outbound_reviewed_revision.sql`, blob `701d9580052e21a35624b667839687e0b63542e6`: grava a revisão aprovada na saída. Não foi reaplicada.
- `event-operations.js`, blob `21126022191e30fa35000d637855772a4f0c48cf`: renderer da conversa agrega por oportunidade e não exibia referências de revisão.
- `event-data.js`, blob `4c37ff044ce1312ceb97e0d8c775143f2e61ef87`: mantém os objetos retornados nas páginas.
- `commercial-dashboard.js`, blob `3cfbfd5b9d58df8e99e03cdc10794e37ea8ee62d`: atribui as mensagens retornadas à coleção da interface; propostas preservam seus identificadores.
- Contrato SQL documentado no código de `commercial_cockpit`: mensagens retornam seus campos; resumos de propostas preservam versão e revisão. Esses apontamentos são prova estática do código consultado, não leitura de configuração ou dados de produção.

A referência é opcional e falha para “não comprovada/não registrada” quando os campos necessários não estão disponíveis. Nenhum vínculo é inferido de nome, assunto, corpo ou contato.

## Escopo

Apenas `event-operations.js`, testes novos e este parecer. Sem alteração de associação, captura, fila de envio, pagamentos, preços, reservas, contatos, permissões, relógio da conversa ou classificação do funil. `getOpsIncoming`, `getConversationWait` e a seleção por oportunidade permanecem preservados. A resposta histórica continua exigindo atenção da equipe.

Sem acesso ao código bruto de `app.js`, fontes excluídas, caixa de e-mail ou dados reais.

## Provas e limites

- A regressão reproduziu no template original a ausência da revisão registrada. A bateria inicial teve 18 falhas esperadas e dois comportamentos antigos preservados.
- Três casos adicionais reproduziram a falta da referência/aviso no modo de produção, com cliente alterado e falha de atualização, sem acessar produção.
- A revisão independente encontrou a seleção ausente na coleção; duas regressões reproduziram esse caso antes da correção.
- O candidato passou 25/25 casos em V8 hospedado, com adaptadores em memória para test/assert/fs e estado fictício; nenhuma aplicação, Node, navegador ou banco foi executado.
- Quatro cenários Playwright preparados: desktop/mobile, origem incompleta e leitura desatualizada. Ainda não executados.
- Nenhuma instalação, novo acesso, CI, merge ou publicação em produção nesta frente. O ramo deverá continuar sem PR enquanto o bloqueio de execução estiver vigente.
- A revisão independente estática fechou o achado de seleção ausente e não identificou novos achados no delta de código `469c6649a78d0c90a56923f056f9ab9f63e3b976`; ela não executou nem atesta independentemente os 25 casos. Os gates do artefato exato precedem qualquer promoção. A nova exibição não comprova causa ou correção de entrega/captura em produção.

## Conciliação de trabalho

A PR #163 foi integrada em `3dc6a1f2308e86f3941ce742d278ae899ba533e9`. Os intervalos autorizados de sinal e conversa foram conferidos nesse commit, blob `fc4c0bc73702d6805b3ddf892fba614815e2b0a2`. Reconstruir a base anterior com as duas alterações autorizadas de sinal produziu exatamente esse blob, comprovando a identidade integral do arquivo reconstruído sem abrir app.js. O artefato combinado acrescenta apenas o delta da conversa sobre a árvore desse merge e preserva o parâmetro reason e os metadados toStatus/reason da PR163. Não é uma integração em main, nem prova de execução. A identidade da base deve ser revalidada se main avançar.

## Próximos critérios, sem implementação nesta frente

- E-mail manual: V1 → V2 deve preservar uma escolha explícita e auditada da versão de origem; resposta tardia da V1 continua na origem e não move ou aprova a V2. O rótulo novo apenas torna visível quando essa prova falta. O contrato de gravação manual precisa ser confirmado antes de acrescentar parâmetros ou conciliar históricos.
- Respostas longas: prévia claramente identificada e acesso ao texto integral por pessoa autorizada; informar qualquer limitação de conteúdo disponível. Não reconstruir trechos ausentes.
- Mobile: “Mover para…” por toque/teclado, usando as mesmas regras de transição e evidência bancária existentes.
- Envios automáticos: relato de “canal pausado” exige diagnóstico próprio; não inferir causa, ativar canal ou repetir mensagens.
- Relatos anteriores ao deploy não atestam falha posterior nem ausência de crédito. Não recontatar usuários ou clientes para esta preparação.

## Sequência da onda

P00: quatro contratos ainda não integralmente comprovados; HOLD e preflights de extração continuam.
P0: este candidato é somente visibilidade de referências já registradas, independente do fechamento desses quatro contratos; vínculo automático e evolução de etapas não mudam.
P1: integração gerencial permanece documental, preservando a prioridade Folha/CMO.

## Reversão

Antes de integração, descartar o ramo preserva main e dados. Após eventual aprovação/publicação, reverter somente o commit deste candidato e verificar o artefato público; não apagar mensagens ou reprocessar envios.

## Registro da execução recorrente e gates

- Continuidade autorizada pelo titular até o marco 12, preservando as restrições específicas anteriores. Rotina de continuidade horária registrada, com pausa após fechamento comprovado dos 12 marcos; não substitui execução permanente nem garante disponibilidade de executor.
- Marco 4: artefato combinado preparado sobre a árvore `dc9362cfb0222ac4030678a346cbdcb36ff2504f`, sem modificar main ou o ramo original `000752734d8eaf1f8530090cec5f682ee080801f`. Conferir o SHA resultante e a revisão independente antes de considerar o preparo encerrado.
- Marco 5: BLOQUEADO neste turno. Não há computador anexado nem ferramenta environment_management list/attach exposta. Não usar terminal de outro contexto como substituto. Node, navegador, aplicação e banco não executados; os 25 resultados históricos V8 são apenas referência do candidato anterior.
- Decisão de escopo: usar ramo e objetos Git isolados como artefato revisável enquanto o worktree local não está disponível; não tratar esse preparo como conclusão dos gates da skill ou homologação real.
- Matriz pendente do artefato combinado: Node dos 25 casos existentes; checks existentes de conversa e sinal; quatro cenários Playwright preparados; caso de seleção ausente no navegador ainda a preparar; cancelamento/revisão obsoleta/permissão e motivo do sinal em fixtures; ausência de efeitos externos. Não executar scripts que abram app.js bruto ou fontes excluídas; a viabilidade desse gate exige revisão de dependências antes de execução.
- P00 continua 0/4 contratos integrais e HOLD; P0 amplo e P1 não foram promovidos. Não inventar avanço nos marcos 6–12 nem repetir atividade sem nova evidência.
- Próximo passo concreto: revisão estática independente do delta combinado e de sua preservação da PR163, depois disponibilização oficial de executor para os gates. Sem alteração de canais, pagamentos, dados reais, credenciais ou configuração.
