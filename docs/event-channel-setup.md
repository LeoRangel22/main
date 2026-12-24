# Recebimento e comprovantes de entrega dos canais

O Sistema de Eventos recebe mensagens e retornos por `event-channel-webhook`.
Enviar uma proposta exige login e revisão explícita do vendedor. A fila geral do
gestor é opcional conforme a política vigente; descontos fora da alçada e aditivos
preservam suas decisões próprias.
Callbacks de entrega nunca disparam novo envio. Capacidade operacional: 200 pessoas,
configurada por Leo em 06/10/2026; não é alterada pelas migrações deste pacote.

## Ativação pelo gestor

Entre com o usuário gestor no site e abra **Central comercial → Canais**.
URLs e chaves de cada origem são geradas no banco e mostradas somente ao gestor.
Não publique essas URLs/chaves em documentos, código, comentários ou mensagens.
O painel distingue canal habilitado de primeiro retorno autenticado recebido.
Nenhum canal é apresentado como homologado apenas porque o código foi publicado.

### WhatsApp / transporte protegido do Bot

1. Abra **Configurar WhatsApp → Verificar instância** para uma leitura da conexão.
   Essa inspeção usa as credenciais existentes no servidor e não devolve tokens.
   Uma instância conectada não comprova autorização para enviar propostas.
2. O Bot é o único responsável pelo transporte e pelos callbacks. O caminho de
   ativação direta de callbacks foi desativado no servidor. Não altere
   `receivedCallbackUrl` nem `messageStatusCallbackUrl` para liberar Eventos.
3. Confira separadamente o transporte protegido v2: implantação vigente do Bot,
   conta, chave exclusiva, autorização do contexto/revisão/destinatário e prazo.
   `EVENT_BOT_SEND_ENABLED` desligado mantém o envio pausado. Não ative essa flag
   com base apenas na presença de secrets ou na conexão da instância.
4. Para respostas e comprovantes, use a ponte restrita descrita abaixo. A consulta
   e a ativação não substituem o consentimento e os grants exigidos pelo Bot para
   um envio. Nenhum resultado incerto autoriza uma nova tentativa.
5. As mensagens recebidas verificam chave da URL e instância igual àquela usada
   no envio. Mensagens próprias, grupos, newsletters, edições, status replies e
   mensagens aguardando decodificação são ignoradas.
6. `SENT` significa aceito; `RECEIVED` significa entregue; `READ` informa leitura.
   `READ_BY_ME` não é leitura do cliente. Os retornos são vinculados por ID do
   provedor e destinatário exato, nunca apenas por telefone.

#### Preparar uma autorização comercial exata (política geral de gestor desligada)

No editor da versão atual, use **Revisar e enviar · WhatsApp → Preparar ou recuperar autorização** após conferir a mensagem completa. **Consultar nova preparação** chama apenas o modo `prepare:true` do serviço existente (PR 78). A consulta não cria outbox, tentativa, autorização, mensagem, nem muda a etapa do funil. O prazo é limitado a 23 horas e ao prazo do link; a tela mostra a hora do Rio.

**Copiar dados para autorização** copia, por ação explícita da equipe autenticada, a identidade completa com o destino e o texto revisados. É informação de cliente: use somente no procedimento administrativo privado do Bot, nunca em Git, comunicação externa ou logs. Não é credencial nem autorização. O proprietário verifica o consentimento real para `event_proposal` e o contexto exato, inclusive contatos feitos manualmente; então usa as funções protegidas já existentes `_eventsRecordConsent_` (somente com evidência válida) e `_eventsRegisterGrant_` (escopo novo, entrada exata, hash do destino calculado dentro do Bot, prazo compatível e referência da decisão). Não registrar consentimento presumido. A preparação não habilita flags nem altera o callback.

Quando houver autorização exata vigente e consentimento, o vendedor reabre a mesma revisão se necessário, cola a preparação em **Recuperar uma preparação ainda válida**, revalida e escolhe **Enviar preparação autorizada**. Nenhum envio é automático; o backend compara novamente os hashes, contexto, prazo, última resposta e identidade, e o Bot aplica suas próprias autorizações, restrições e janela comercial. A identidade consultada não prova aceite do provedor; existência de registro aceito/incerto impede nova tentativa. Se a sessão, versão ou resposta mudar, revisar novamente. Não recuperar filas antigas nem usar histórico de outro cliente.

O caminho de aprovação comercial pelo gestor designado, quando habilitado pela política, permanece separado e inalterado. A autorização técnica do Bot não altera a alçada comercial da Giovanna. A operação comercial entra em produção somente após escopo elegível e autorização específica; o modo de preparação pode ser publicado isoladamente sem ativar envio.

#### Ponte de leitura do Bot

Quando os dois callbacks pertencem ao Bot, use **Verificar ponte do Bot** e
**Ativar ponte sem trocar callbacks**. O Bot continua sendo o único dono dos
callbacks e mantém um ledger normalizado; o Sistema de Eventos apenas consulta
esse ledger. A ponte não envia mensagens, não altera auto-read e não escreve na
configuração Z-API.

A implantação exige dois secrets Supabase que nunca vão ao frontend ou ao Git:

- `EVENT_BOT_BRIDGE_URL`: URL HTTPS publicada do Apps Script, exatamente sob
  `script.google.com/macros/s/`;
- `EVENT_BOT_BRIDGE_SECRET`: segredo exclusivo da ponte, com ao menos 32 caracteres.

No projeto do Bot, configure o mesmo valor em `EVENTS_BRIDGE_SECRET` e só então
defina `EVENTS_BRIDGE_ENABLED=true`. Não reutilize o segredo do webhook Z-API.
Antes de verificar, o escopo privado precisa estar aprovado e configurado no Bot
e em Eventos. O contrato v2 exige o mesmo escopo, conta e cursor, além da chave.
Primeiro execute **Verificar ponte do Bot**; a resposta precisa identificar a conta
`bot:embaixada_urca` e o escopo autorizado. A ativação começa no cursor atual, portanto não importa o
histórico de mensagens de clientes armazenado antes da aprovação. O worker consulta
novos eventos a cada minuto, ingere o lote de forma idempotente e só depois avança
o cursor. Falhas preservam o cursor; o diagnóstico é estritamente somente leitura.
O segredo é enviado no corpo POST autenticado, nunca em parâmetros da URL.

Para interromper, desabilite o canal na Central e defina
`EVENTS_BRIDGE_ENABLED=false` no Bot. Isso não muda os callbacks. O ledger fica
limitado a 20.000 linhas; capacidade esgotada interrompe novas cópias sem afetar o
atendimento principal do Bot e requer manutenção explícita.

### ZeptoMail / Zoho CPaaS

1. No agente que envia os e-mails, adicione um webhook com a URL de **Retornos de
   e-mail**. Habilite hard bounce, soft bounce, open, click e feedback loop.
2. Configure a Authentication Key com a chave gerada no Sistema de Eventos.
   Se o agente já usa uma chave, preserve-a e configure a chave existente no
   RPC autenticado `configure_event_channel`; trocar a chave global afeta outros
   webhooks desse agente. Não compartilhar a chave na conversa.
3. Informe a `mailagent_key` exata na Central e habilite a origem. A função verifica
   `producer-signature` HMAC SHA-256, timestamp até ±10 minutos e conta de origem.
   Aceita JSON ou o campo `data` de formulário URL encoded e verifica o conteúdo
   assinado antes de interpretar seus campos.
4. Novos envios carregam `client_reference=EV:<send_uuid>:<attempt>`. Isso permite
   conciliar retorno anterior à resposta HTTP e rejeitar retornos de outra tentativa.
   `request_id` e `email_reference` são preservados para correlacionar respostas.
5. Bounce do lote afeta somente `bounced_recipient`. Abertura/clique sem destinatário
   explícito só são aplicados a mensagens com um destinatário. Não são prova de
   leitura humana, nem são usados para marcar entrega.

#### Entrega real de e-mail

O token de envio `Zoho-enczapikey` não permite consultar registros. Crie autorização
OAuth com escopo **Zeptomail.email.READ** na conta correta. Configure no servidor:

- `EVENT_ZOHO_CLIENT_ID`
- `EVENT_ZOHO_CLIENT_SECRET`
- `EVENT_ZOHO_REFRESH_TOKEN`
- Quando a conta estiver em outro centro de dados, `EVENT_ZOHO_ACCOUNTS_URL` e
  `EVENT_ZOHO_LOGS_URL`, usando as origens oficiais admitidas pelo código.

Secrets são definidos no Supabase, sem expô-los ao frontend ou incluí-los no Git.
Depois clique **Consultar entregas de e-mail**. Só uma consulta OAuth bem-sucedida
habilita a rotina. O job `event-email-delivery-check` verifica a cada cinco minutos,
mesmo com a Central fechada, se há mensagens pendentes nos últimos 60 dias.
Até cinco registros são consultados por ciclo, priorizando os menos recentemente
verificados. Uma falha transitória continua pendente para o próximo ciclo.

A confirmação exige um registro único com `request_id`, agente e destinatário
exatos, com `status=delivered` na API do provedor. Isso comprova entrega ao servidor
do destinatário, não caixa principal, ausência de spam ou leitura humana.
O job usa chave própria privada; sua autenticação não é a chave do webhook.

### Respostas de e-mail / caixa de entrada

ZeptoMail envia e-mails e informa eventos de envio. Ele não é a caixa que recebe
respostas. O domínio de `eventos@embaixadacarioca.com.br` usa MX do Zoho Mail (consulta pública
em 20/10/2026). O [adaptador único Zoho Mail](zoho-mailbox-adapter.md) usa leitura
limitada, valida a conta e o endereço confirmado e mantém a ingestão canônica.
A existência do código ou do MX não comprova acesso à caixa: conta, centro de dados,
OAuth e ativação precisam de verificação e autorização próprias. O adaptador nasce
desativado, sem agendamento ou importação histórica. ZeptoMail continua apenas
como transporte de saída/entrega; não é usado como caixa de entrada.

O adaptador de confiança deve validar a origem, autenticar notificações/conta,
deduplicar pelo Message-ID, extrair texto e headers de reply, e enviar:

```json
{
  "mailbox": "identificador-exato-configurado",
  "kind": "inbound",
  "message_id": "Message-ID-exato",
  "in_reply_to": "Message-ID-original-opcional",
  "from": "cliente@example.com",
  "text": "Mensagem recebida",
  "received_at": "2026-10-06T12:00:00Z"
}
```

Assinar o corpo exato JSON com HMAC SHA-256 e a chave da origem mailbox.
Header: `producer-signature: ts=<Unix milliseconds>;s=<URL-encoded Base64 HMAC>;s-algorithm=HmacSHA256`.
A URL usa `?provider=mailbox`; só a caixa configurada é admitida. Não enviar HTML
ativo nem baixar URLs de mídia recebidas. Attachments permanecem na caixa original.

## Atendimento e triagem

Respostas entram na conversa quando um reply identifica um envio ao mesmo contato
ou existe exatamente um evento ativo com contato exato. Telefone brasileiro local
de 11 dígitos usa a mesma regra de país +55 do remetente de propostas.
Vários eventos do mesmo contato, contatos desconhecidos e falta de vínculo seguro
ficam em **Conversas → Mensagens para vincular**. A equipe revisa e vincula ao evento
correto, ou arquiva sem vínculo. Essas ações têm usuário e horário registrados.
Respostas não criam novas vendas, não reabrem eventos passados e não confirmam sinal.
Uma resposta mais recente que o último contato prioriza atendimento. Salvar a
proposta preserva a data de uma resposta de canal mais recente que o link público.

Receipts aguardando o ID de envio ficam persistidos, com reconciliação após o commit
do envio. Duplicações não repetem mensagens. `read` não regride para `delivered` ou
`accepted`; uma entrega provada não habilita retry, mesmo com erro HTTP registrado.
Uma nova tentativa permitida limpa os metadados da tentativa anterior.
Chaves são privadas, ingressos/RPCs de worker não são executáveis por anon/equipe,
e a equipe lê apenas a fila/conversas autorizadas por RLS.

## Homologação operacional

É necessário um telefone e e-mail controlados e autorização de envio para esse
destino. Sem isso, executar apenas testes isolados e consultas sem mensagens reais.

1. Enviar uma proposta revisada para o destino de teste pela interface autenticada.
2. Confirmar receipt de WhatsApp por ID/destino e consulta `delivered` de e-mail.
3. Responder no WhatsApp e no e-mail; verificar ingestão e conversa/triagem.
4. Repetir o retorno e verificar que não cria duplicação nem dispara outro envio.
5. Verificar com o destinatário a chegada real. Registrar evidência de provedor e
   confirmação do destinatário separadamente; ambas não são equivalentes.

## Verificação técnica

`npm test`: testes Node dos handlers e Playwright da interface.
`checks/channel-events.sql`: asserções transacionais com rollback; não usa provedores.
Também executar regressões `checks/event-operations.sql` e `checks/capture-idempotency.sql`.
Não interpretar fixtures ou requests anônimos recusados como teste de entrega real.

Fontes primárias verificadas em 06/10/2026:

- https://developer.z-api.io/en/webhooks/on-message-received-examples
- https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes
- https://developer.z-api.io/en/instance/me
- https://www.zoho.com/cpaas/help/webhooks.html
- https://www.zoho.com/cpaas/webhooks-instant-notification.html
- https://www.zoho.com/cpaas/help/api/get-email-logs.html
- https://supabase.com/docs/guides/functions/auth-headers
- https://supabase.com/docs/guides/database/extensions/pg_net
