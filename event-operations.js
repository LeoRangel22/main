/* Central independente do Bot. Nenhum envio automático sem revisão humana. */
const eventOps = { messages: [], outbox: [], reservations: [], approvals: [], providerEvents: [], channelHealth: [], handoffs: [], handoffTasks: [], handoffChanges: [], policy: {}, loadedFor: "", loading: null, tab: "execution", opportunity: "", error: "" };
window.EventOperationsState = eventOps;
const eventOfferDrafts = new Map();
// Read-only queue: human decisions stay in their existing authenticated workflows.
function resetOpsExecution() {
  eventOps.execution = {client:state.supabase,userId:state.session?.user?.id,rows:[],loadedAt:0,attemptedAt:0,error:"",pending:null};
  return eventOps.execution;
}
function opsExecutionState() {
  const cached=eventOps.execution;
  return cached && cached.client===state.supabase && cached.userId===state.session?.user?.id ? cached : resetOpsExecution();
}
async function loadOpsExecution({force=false}={}) {
  if(!state.session||!state.supabase||QA_MODE)return;
  const cache=opsExecutionState();
  if(cache.pending)return cache.pending;
  if(!force&&Date.now()-cache.attemptedAt<30000)return;
  cache.attemptedAt=Date.now();
  const current=()=>eventOps.execution===cache&&state.supabase===cache.client&&state.session?.user?.id===cache.userId;
  cache.pending=Promise.resolve().then(async()=>{
    try {
      const policy=await cache.client.rpc('event_approval_policy');
      if(!current())return;
      if(policy.error||typeof policy.data?.enabled!=='boolean')throw Error('Não foi possível conferir a política de aprovação. Consulte Aprovações antes de decidir.');
      if(policy.data.enabled===false){cache.rows=[];cache.loadedAt=Date.now();cache.error="";return;}
      const rows=[];
      for(let offset=0;offset<10000;offset+=100){
        const {data,error}=await cache.client.from('event_proposal_approvals')
          .select('id,proposal_id,revision,status,created_at,expires_at,client_name:proposal_snapshot->>cliente_nome,event_date:proposal_snapshot->>data_evento,channel:content->>channel')
          .eq('status','pending').order('created_at').order('id').range(offset,offset+99);
        if(!current())return;
        if(error||!Array.isArray(data))throw Error('Não foi possível atualizar as aprovações. Confira Aprovações antes de decidir.');
        rows.push(...data);
        if(data.length<100){cache.rows=rows;cache.loadedAt=Date.now();cache.error="";return;}
      }
      throw Error('A lista excede este recorte. Consulte Aprovações; os dados anteriores continuam visíveis.');
    }catch(error){if(current())cache.error=error.message||'Aprovações indisponíveis.';}
    finally{if(current()){cache.pending=null;renderEventOperations();}}
  });
  return cache.pending;
}
// An older recorded send is evidence to reconcile, not permission to contact again.
function opsPreviousSendToReconcile(item,proposals,now=new Date()){
 if(item.kind!=='proposal'||item.isCurrentVersion!==true||item.publicationStatus!=='ready'||!item.opportunityId||item.pendingDraftId)return null;
 const p=proposals.find(p=>p.id===item.id&&p.oportunidade_id===item.opportunityId);
 const version=Number(p?.versao),prior=Number(item.previousSentVersion);
 if(!p||p.is_current!==true||p.publication_status!=='ready'||!['proposta_pronta','negociacao'].includes(p.status)||p.journey_booked_locked||
    p.snapshot?.amendmentOf||p.snapshot?.pagamentoSinal||p.snapshot?.pagamentoRestante||item.hasSignalProof||item.hasRemainingPayment||item.hasRemainingProof||
    ['confirmar','cancelar'].includes(p.cliente_resposta||p.snapshot?.clienteResposta?.acao)||
    !Number.isSafeInteger(version)||version!==Number(item.version)||!Number.isSafeInteger(prior)||prior<=0||prior>=version)return null;
 const previous=proposals.find(r=>r.id!==p.id&&r.oportunidade_id===p.oportunidade_id&&r.publication_status==='sent'&&Number(r.versao)===prior&&Number.isFinite(Date.parse(r.sent_at))&&Date.parse(r.sent_at)<=+now);
 return previous?{version,prior}:null;
}
function getOpsExecutionEntries(items=getOpsItems(), now=new Date()) {
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(now);
  const horizon=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date(now.getTime()+7*864e5));
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+864e5).toISOString().slice(0,10);
  const entries=[];
  for(const request of opsExecutionState().rows){
    const item=items.find(i=>i.id===request.proposal_id),expired=new Date(request.expires_at)<=now;
    entries.push({key:`approval:${request.id}`,kind:'approval',item,request,name:item?.name||request.client_name||'Proposta',date:item?.date||request.event_date||'',score:expired?50:110,reason:expired?'Aprovação expirada · revisar ou renovar no painel':'Aguardando decisão do gestor',owner:'Gestor'});
  }
  for(const item of items){
    const p=state.proposals.find(p=>p.id===item.id),past=Boolean(item.date&&item.date<today),plan=getTaskPlan(item);
    const terminal=['cancelado','perdido','realizado','pos_venda','sem_retorno'].includes(item.status);
    if(terminal)continue;
    const pending=p?.snapshot?.pagamentoSinal?.validacaoPendente===true;
    const proof=p?.comprovante_sinal||item.hasSignalProof;
    if(p&&(pending||proof&&!hasValidatedSignal(p.snapshot?.pagamentoSinal))){
      entries.push({key:`finance:${item.id}`,kind:'finance',item,name:item.name,date:item.date||'',score:past?65:130,reason:`Sinal sem validação bancária${past?' · histórico, não cobrar automaticamente':''}`,owner:'Eventos / Financeiro / gestor'});
    }
    if(item.stage==='desfecho_pendente'){
      entries.push({key:`outcome:${item.id}`,kind:'outcome',item,name:item.name,date:item.date||'',score:40,reason:'Data passada · confirmar o desfecho com a equipe',owner:plan.owner||'Equipe responsável'});continue;
    }
    if(past)continue;
    const handoff=p&&eventOps.handoffs.find(h=>h.proposal_id===p.id&&h.opportunity_id===item.opportunityId&&h.status==='active');
    const tasks=handoff?eventOps.handoffTasks.filter(t=>t.opportunity_id===item.opportunityId&&Number(t.source_version)===Number(handoff.version)):[];
    const incomplete=tasks.filter(t=>t.status!=='done'||!t.acknowledged_at);
    const unassigned=tasks.filter(t=>t.status!=='done'&&!String(t.responsible_name||'').trim());
    const reservation=p&&eventOps.reservations.find(r=>r.opportunity_id===item.opportunityId&&r.proposal_id===p.id&&r.status==='confirmed');
    const near=!item.date||item.date<=horizon;
    if(operationStatuses.has(item.status)){
      const issues=[];
      if(!reservation)issues.push('Reserva desta versão não confirmada nos dados carregados');
      if(!handoff||!tasks.length)issues.push('Prontidão sem checklist ativo carregado');
      if(incomplete.length)issues.push(`${incomplete.length} tarefas sem conclusão ou ciência`);
      if(unassigned.length)issues.push(`${unassigned.length} tarefas sem responsável nominal`);
      if(handoff?.changes_pending)issues.push('Alterações operacionais sem ciência');
      if(near||issues.length){
        const reason=issues.join(' · ')||'Revisar liberação da operação';
        entries.push({key:`operation:${item.id}`,kind:'operation',item,name:item.name,date:item.date||'',score:item.date===today?150:near?120:!reservation?100:70,reason,owner:plan.owner||'Equipe operacional'});
      }
    }
    if(!operationStatuses.has(item.status)){
      const critical=!!item.date&&item.date<=tomorrow;
      const incoming=getOpsIncoming(item);
      const reconcile=opsPreviousSendToReconcile(item,state.proposals,now);
      if(reconcile){
        entries.push({key:`reconcile:${item.id}`,kind:'reconcile',item,name:item.name,date:item.date||'',score:115,reason:`V${reconcile.prior} consta enviada; V${reconcile.version} sem envio registrado. Conferir a versão antes de contatar.`,owner:plan.owner||'Eventos'});
      }
      if(critical||incoming||(!reconcile&&(plan.overdue||!plan.owner||!plan.due))){
        entries.push({key:`contact:${item.id}`,kind:'contact',item,name:item.name,date:item.date||'',score:critical?(item.date===today?145:135):incoming?125:80,reason:critical?'Data crítica · conferir aceite, sinal, reserva e desfecho com a equipe antes de qualquer contato':incoming?'Resposta do cliente aguardando atendimento':plan.overdue?'Próximo contato vencido':!plan.owner?'Definir responsável':'Definir próximo contato',owner:plan.owner||'Sem responsável'});
      }
    }
  }
  return entries.sort((a,b)=>b.score-a.score||(a.date||'9999').localeCompare(b.date||'9999')||a.key.localeCompare(b.key));
}
function renderOpsExecution(items) {
  const cache=opsExecutionState(),entries=getOpsExecutionEntries(items),filter=eventOps.executionFilter||'all';
  const selected=entries.filter(e=>filter==='all'||e.kind===filter),limit=eventOps.executionLimit||20;
  return `<h3>Executar agora</h3><p>Confira as evidências antes de agir. Pagamento, decisão, ciência e desfecho exigem confirmação da pessoa responsável.</p><p role="status">${escapeHtml(cache.error||(cache.pending?'Atualizando aprovações…':cache.loadedAt?'Aprovações atualizadas em '+formatSavedAt(new Date(cache.loadedAt).toISOString()):QA_MODE?'Ambiente de testes · sem ações externas':'Aprovações ainda não carregadas.'))} <a href="./aprovacoes.html">Abrir Aprovações</a></p><nav aria-label="Filtrar execução">${[['all','Todas'],['approval','Aprovações'],['finance','Sinal'],['operation','Prontidão'],['reconcile','Conciliar envio'],['contact','Contatos'],['outcome','Desfechos']].map(([id,label])=>`<button class="secondary" type="button" data-ops-execution-filter="${id}" aria-pressed="${filter===id}">${label} (${id==='all'?entries.length:entries.filter(e=>e.kind===id).length})</button>`).join('')}</nav><p>${selected.length} pendências · exibindo até ${limit}. A mesma oportunidade pode exigir ações de setores diferentes.</p><div class="event-ops-list">${selected.slice(0,limit).map(e=>`<article class="event-ops-row" data-execution-kind="${e.kind}"><span><strong>${escapeHtml(e.name)}</strong><small>${escapeHtml(e.date||'Sem data')} · ${escapeHtml(e.owner)}</small><small>${escapeHtml(e.reason)}</small>${e.kind==='finance'&&e.item.hasSignalProof?`<button class="secondary" type="button" data-load-proof="${escapeHtml(e.item.id)}" data-proof-type="signal">Ver comprovante</button>`:''}</span>${e.kind==='approval'?`<a class="secondary" href="./aprovacoes.html?id=${encodeURIComponent(e.request.id)}">${new Date(e.request.expires_at)<=new Date()?'Revisar expiração':'Revisar aprovação'}</a>`:e.kind==='outcome'?`<button class="secondary" type="button" data-ops-outcome="${escapeHtml(e.item.id)}" data-kind="${escapeHtml(e.item.kind)}">Registrar desfecho</button>`:e.kind==='finance'&&isSignalSession()?`<button class="primary" type="button" data-ops-validate-signal="${escapeHtml(e.item.id)}">Conferir sinal no banco</button>`:e.kind==='reconcile'?`<button class="secondary" type="button" data-ops-reconcile="${escapeHtml(e.item.id)}">Conferir versão</button>`:`<button class="secondary" type="button" data-ops-work="${escapeHtml(e.item.opportunityId)}">Revisar evento</button>`}</article>`).join('')||'<p>Nenhuma pendência neste filtro.</p>'}</div>${selected.length>limit?'<button class="secondary" type="button" data-ops-execution-more>Mostrar mais 20</button>':''}`;
}
let opsSignalValidationPending=false;
async function validateOpsSignal(proposalId,{revalidateLegacy=false,confirmStage=false,entryOnly=false,reason=''}={}) {
 if(opsSignalValidationPending)throw Error('Já existe uma conferência de sinal em andamento. Conclua ou cancele antes de iniciar outra.');
 opsSignalValidationPending=true;
 try{
  if(document.body.classList.contains('auth-locked')||!isSignalSession())throw Error('Registro do sinal restrito à equipe autorizada de Eventos, Financeiro ou gestor.');
 const client=state.supabase,userId=state.session?.user?.id;
 const sameSignalSession=()=>Boolean(userId)&&state.supabase===client&&state.session?.user?.id===userId&&!document.body.classList.contains('auth-locked')&&isSignalSession();
  if(!QA_MODE){await refreshCommercialDashboard({force:true});if(!sameSignalSession())throw Error('A sessão mudou. Reabra e confira o sinal.');if(commercialRefreshError)throw Error(commercialRefreshError);}
  const proposal=await ensureFullProposal(proposalId);
 if(!sameSignalSession())throw Error('A sessão mudou. Reabra e confira o sinal.');
  if(!proposal||!proposal.is_current||proposal.snapshot?.amendmentOf)throw Error('Abra o acordo atual antes de validar o sinal.');
  if(entryOnly&&!(typeof signalEntryProposalEligible==='function'&&signalEntryProposalEligible(proposal)))throw Error('A proposta não está mais disponível para registrar o sinal. Atualize e confira o histórico.');
  if(confirmStage){const transition=canMoveProposalStatus(proposal.status,'confirmado');if(!transition.ok)throw Error(transition.message);}
  if(hasValidatedSignal(proposal.snapshot?.pagamentoSinal)&&(!revalidateLegacy||(proposal.snapshot?.pagamentoSinal?.validadoPor&&proposal.snapshot?.pagamentoSinal?.validadoEm))){showToast('O sinal já está validado. Confira o histórico.');return;}
  const source=structuredClone(proposal),previous=source.snapshot?.pagamentoSinal;
  const payment=await showSignalPaymentDialog(source.total,{defaultPreset:'custom',requireBankConfirmation:true,existingPayment:previous});
  if(!payment)return;
  if(!sameSignalSession())throw Error('A sessão mudou. Reabra e confira o sinal.');
  if(!QA_MODE){await refreshCommercialDashboard({force:true});if(!sameSignalSession())throw Error('A sessão mudou. Reabra e confira o sinal.');if(commercialRefreshError)throw Error(commercialRefreshError);}
  const current=await ensureFullProposal(proposalId);
  if(!sameSignalSession())throw Error("A sessão mudou. Reabra e confira o sinal.");
  if(!current||!current.is_current||Number(current.revision)!==Number(source.revision))throw Error('A proposta mudou durante a conferência. Revise novamente antes de validar.');
  if(entryOnly&&!(typeof signalEntryProposalEligible==='function'&&signalEntryProposalEligible(current)))throw Error('A proposta não está mais disponível para registrar o sinal. Atualize e confira o histórico.');
  const history=[];
  if(confirmStage&&normalizeProposalStatus(source.status)!=='confirmado')history.push(createCommercialHistoryEntry('etapa','Etapa alterada',`${getProposalStatusLabel(source.status)} → ${getProposalStatusLabel('confirmado')}.`,{toStatus:'confirmado',...(reason?{reason}:{})}));
  history.push(createCommercialHistoryEntry('sinal','Sinal validado',`${formatMoney(payment.valor)} · ${formatSignalPaymentDate(payment.data)} · ${(payment.bancos||[]).join(', ')}.`));
  if(payment.comprovante?.nome)history.push(createCommercialHistoryEntry('anexo','Comprovante do sinal anexado',payment.comprovante.nome));
  const snapshot=withCommercialHistoryEntries(structuredClone(source.snapshot),history);
  snapshot.pagamentoSinal={...payment,...(!payment.comprovante&&previous?.comprovante?{comprovante:previous.comprovante}:{}),validacaoPendente:false};
  const result=await persistEventProposal(source.id,{snapshot,...(confirmStage?{status:"confirmado"}:{})},source);
  // The write may already have committed; never replay it or apply its response to a changed session.
  if(!sameSignalSession())return false;
  if(result.error)throw Error(result.error.message||'A validação não foi confirmada. Confira o histórico antes de repetir.');
  upsertProposalState(result.data);
  if(confirmStage&&source.status!=='confirmado'&&result.data.status==='confirmado'&&typeof captureEventAnalytics==='function'){
    captureEventAnalytics('event_won',result.data,{previous_status:source.status||'unknown'},{dedupeKey:`event-won:${result.data.oportunidade_id||result.data.id}`});
  }
  showToast(confirmStage?'Sinal registrado e etapa atualizada diretamente.':'Sinal validado pelo seu usuário. A etapa do evento foi preservada.');
  await loadEventOperations();if(!sameSignalSession())return false;renderPipeline();
 }finally{opsSignalValidationPending=false;}
}
async function requestOpsDraftApproval(item, proposal, channel, destination, message) {
  if(QA_MODE)throw Error('Solicitação externa desativada no modo QA.');
  const client=state.supabase,userId=state.session?.user?.id;
  if(await remoteProposalApprovalEnabled()!==true||state.supabase!==client||state.session?.user?.id!==userId)throw Error('Não foi possível confirmar a aprovação remota. Use o fluxo revisado da proposta.');
  const {data,error}=await client.functions.invoke('event-proposal-approval',{body:{action:'request',channel,proposalId:proposal.id,reviewedRevision:Number(proposal.revision),destination,message,title:'Atendimento do seu evento',reviewedResponseAt:getOpportunityForItem(item)?.ultima_resposta_cliente_em||null}});
  if(error||!data?.ok||!data.approval?.id)throw Error(data?.message||await getFunctionErrorMessage(error)||'Solicitação não confirmada. Confira Aprovações antes de repetir.');
  if(state.supabase!==client||state.session?.user?.id!==userId)return;
  await loadOpsExecution({force:true});
  showToast('Solicitação registrada em Aprovações. O pedido não envia a mensagem ao cliente.');
}

function getOpsItems() {
 const selected=new Map();
 for(const item of getPipelineItems()){
  if(!item.opportunityId)continue;
  const prior=selected.get(item.opportunityId);
  if(!prior||prior.kind==='request'&&item.kind==='proposal')selected.set(item.opportunityId,item);
 }
 return [...selected.values()];
}
function getOpsOpenItems() { const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()); return getOpsItems().filter((i) => ["lead_recebido", "proposta_pronta", "proposta_enviada", "negociacao"].includes(i.status) && (!i.date || i.date >= today)); }
function getOpsWorkItems() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const active = getOpsItems().filter(i => i.stage !== "desfecho_pendente" && ["lead_recebido", "proposta_pronta", "proposta_enviada", "negociacao", "confirmado", "pagamento_final", "planejamento", "evento_proximo"].includes(i.status) && (!i.date || i.date >= today));
  const tasks = getActionTasks(active);
  const rank = i => {
    const response = getOpsIncoming(i) || (i.clientResponse && ["confirmar", "alteracao", "cancelar"].includes(i.clientResponse));
    const near = i.date && i.date <= new Date(Date.now() + 7 * 864e5).toLocaleDateString("en-CA", {timeZone:"America/Sao_Paulo"});
    return (response ? 1000 : 0) + (near ? 500 : 0) + Math.max(0, ...tasks.filter(t => t.item.opportunityId === i.opportunityId).map(t => t.priority)) + (getTaskPlan(i).overdue ? 10 : 0);
  };
  return active.sort((a,b) => rank(b)-rank(a) || (a.date || "9999").localeCompare(b.date || "9999"));
}
function renderOpsClosureReview(items) {
  const past = items.filter(i => i.stage === "desfecho_pendente");
  const pending = eventOps.handoffTasks.filter(t => t.status !== "done");
  const operational = items.filter(i => pending.some(t => t.opportunity_id === i.opportunityId));
  return `<h3>${past.length} eventos aguardando desfecho confirmado</h3><p>Registre o resultado informado pela equipe. A data passada e o pagamento não comprovam que o evento ocorreu.</p><div class="event-ops-list">${past.map(i=>`<article class="event-ops-row"><span><strong>${escapeHtml(i.name)}</strong><small>${escapeHtml(i.date||"Sem data")} · ${escapeHtml(getProposalStatusLabel(i.status))}</small></span><button type="button" class="secondary" data-ops-outcome="${escapeHtml(i.id)}" data-kind="${escapeHtml(i.kind)}">Registrar desfecho</button></article>`).join("")||"<p>Nenhum desfecho pendente.</p>"}</div><h3>${pending.length} tarefas operacionais pendentes · ${pending.filter(t=>!t.acknowledged_at).length} sem ciência</h3><p>A ciência confirma a leitura da tarefa; a conclusão confirma sua execução. Cada setor registra com seu usuário.</p><div class="event-ops-list">${operational.map(i=>`<article class="event-ops-row"><span><strong>${escapeHtml(i.name)}</strong><small>${escapeHtml(i.date||"Sem data")} · ${pending.filter(t=>t.opportunity_id===i.opportunityId).length} tarefas pendentes</small></span><button class="secondary" type="button" data-ops-work="${escapeHtml(i.opportunityId)}">Revisar operação</button></article>`).join("")||"<p>Nenhuma tarefa operacional pendente.</p>"}</div>`;
}
function getOpsIncoming(item) { const contact = getOpportunityForItem(item)?.ultimo_contato_em; return eventOps.messages.filter((m) => m.opportunity_id === item.opportunityId && m.direction === "inbound" && m.source !== "public" && (!contact || new Date(m.occurred_at) > new Date(contact))).sort((a,b) => new Date(b.occurred_at)-new Date(a.occurred_at))[0] || null; }
function getOpsCoverage() {
  const items=getOpsWorkItems(), samples=state.opportunities.filter((o)=> !/teste/i.test(o.motivo_perda||"")).map((o)=>(new Date(o.metadata?.first_reply_sent_at)-new Date(o.created_at))/36e5).filter((n)=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b);
  const p=(n)=>samples.length?samples[Math.max(0,Math.ceil(samples.length*n)-1)]:null;
  return { total:items.length, unassigned:items.filter((i)=>!getTaskPlan(i).owner).length, unplanned:items.filter((i)=>!getOpportunityForItem(i)?.proxima_acao||!getTaskPlan(i).due).length, overdue:items.filter((i)=>getTaskPlan(i).overdue).length, samples:samples.length,median:p(.5),p90:p(.9) };
}
async function loadEventOperations() {
  if (!state.session || !state.supabase) return;
  if (eventOps.loading) return eventOps.loading;
  const user = state.session.user.id;
  eventOps.loading=(async()=>{
    try {
      if(!QA_MODE) {
        await refreshCommercialDashboard();
        if(state.session?.user?.id!==user)return;
        if(commercialRefreshError)throw new Error(commercialRefreshError);
      }
      eventOps.loadedFor=user;eventOps.error="";renderCommercialApprovalPanel();renderOperationalChecklist();
    } catch(e){eventOps.error=e.message;}
  })();
  try { await eventOps.loading; } finally { eventOps.loading=null;renderPipeline(); }
}
async function eventOpsRpc(name, body) {
  const check=await ensureTeamSessionForWrite("atualizar a operação comercial");if(!check.ok)throw new Error(check.message);
  if(!QA_MODE){const {data,error}=await state.supabase.rpc(name,body);if(error)throw new Error(error.message);invalidateCommercialDashboard();return data;}
  const at=new Date().toISOString();
  if(name==="plan_event_opportunities"){let count=0;state.opportunities.forEach((o)=>{if(body.opportunity_ids.includes(o.id)){Object.assign(o,{responsavel_email:body.owner_email,proxima_acao:body.action_text,proxima_acao_em:body.due_at});count++;}});return count;}
  if(name==="record_event_message"){
    const old=eventOps.messages.find((m)=>m.id===body.request_id);if(old)return old;
    const m={id:body.request_id,opportunity_id:body.target_opportunity,channel:body.message_channel,direction:body.message_direction,source:"manual",body:body.message_body,occurred_at:body.message_at,read_at:body.message_direction==="inbound"?null:at,delivery_status:body.message_direction==="outbound"?"manual_sent":null};eventOps.messages.push(m);
    const o=state.opportunities.find((o)=>o.id===m.opportunity_id);
    if(o&&m.direction==="outbound"){o.ultimo_contato_em=m.occurred_at;o.metadata={...o.metadata,first_reply_sent_at:o.metadata?.first_reply_sent_at||m.occurred_at};}
    if(o&&m.direction==="inbound"&&(!o.ultimo_contato_em||m.occurred_at>o.ultimo_contato_em)){o.ultima_resposta_cliente_em=m.occurred_at;o.proxima_acao="Responder mensagem do cliente";o.proxima_acao_em=at;}
    return m;
  }
  if(name==="mark_event_messages_read"){eventOps.messages.forEach((m)=>{if(body.message_ids.includes(m.id))m.read_at=at;});return;}
  if(name==="save_event_response_policy" || name==="save_event_commercial_policy"){eventOps.policy={response_policy:{open:body.opening,close:body.closing,warningMinutes:body.warning,replyMinutes:body.deadline},capacity:body.target_capacity,default_owner:body.owner_email};return eventOps.policy;}
  if(name==="resolve_event_inbound"){
    const e=eventOps.providerEvents.find(e=>e.id===body.target_event&&e.state==="triage");if(!e)throw new Error("Mensagem já tratada");
    if(body.ignore_message){e.state="ignored";return;}
    const o=state.opportunities.find(o=>o.id===body.target_opportunity);if(!o)throw new Error("Escolha o evento correto");
    e.state="applied";e.opportunity_id=o.id;eventOps.messages.push({id:e.id,opportunity_id:o.id,channel:e.channel,direction:"inbound",source:"provider",body:e.body,occurred_at:e.occurred_at});o.ultima_resposta_cliente_em=e.occurred_at;return;
  }
  if(name==="approve_event_discount"){if(!isSuperAdminSession())throw new Error("A aprovação exige login do gestor");const p=state.proposals.find(p=>p.id===body.target_proposal);if(!p||readinessRevision(p)!==Number(body.expected_revision))throw new Error("A proposta mudou. Revise novamente a alçada desta versão.");const a={proposal_id:body.target_proposal,approved_email:state.session.user.email,approved_at:at,valid:true};eventOps.approvals=eventOps.approvals.filter((v)=>v.proposal_id!==a.proposal_id).concat(a);return a;}
  if(name==="hold_event_proposal"){const p=state.proposals.find((p)=>p.id===body.target_proposal);if(!eventOps.policy.capacity)throw new Error("Configure a capacidade autorizada antes de reservar.");if(p.convidados>eventOps.policy.capacity)throw new Error("Capacidade excedida.");if(new Date(body.hold_until)<=new Date()||new Date(body.hold_until)>new Date(Date.now()+30*864e5))throw new Error("Informe validade futura de até 30 dias");const r={opportunity_id:p.oportunidade_id,proposal_id:p.id,status:"held",expires_at:body.hold_until};eventOps.reservations=eventOps.reservations.filter((v)=>v.opportunity_id!==r.opportunity_id).concat(r);return r;}
  if(name==="update_event_handoff_task"){
    const task=eventOps.handoffTasks.find((item)=>item.id===body.target_task);if(!task)throw new Error("Tarefa operacional não encontrada.");
    if(Number(task.source_version)!==Number(body.target_source_version))throw new Error("A tarefa mudou. Recarregue antes de registrar a ciência.");
    Object.assign(task,{status:body.task_status,owner_label:body.task_owner_label||task.owner_label,due_at:body.task_due_at||task.due_at,notes:body.task_notes??task.notes,acknowledged_at:task.acknowledged_at||at,acknowledged_by:task.acknowledged_by||state.session.user.id,completed_at:body.task_status==="done"?(task.completed_at||at):null,completed_by:body.task_status==="done"?(task.completed_by||state.session.user.id):null,updated_at:at});return task;
  }
  if(name==="acknowledge_event_handoff_changes"){
    const handoff=eventOps.handoffs.find((item)=>item.opportunity_id===body.target_opportunity);if(!handoff)throw new Error("Handoff operacional não encontrado.");if(Number(handoff.version)!==Number(body.target_version))throw new Error("O handoff mudou. Recarregue antes de registrar a ciência.");handoff.changes_pending=false;eventOps.handoffChanges.filter((item)=>item.opportunity_id===body.target_opportunity&&!item.acknowledged_at&&Number(item.handoff_version)<=Number(body.target_version)).forEach((item)=>Object.assign(item,{acknowledged_at:at,acknowledged_by:state.session.user.id}));return handoff;
  }
  throw new Error("Operação indisponível no modo QA");
}
window.runEventOperationsRpc = eventOpsRpc;
function opsMessageStatus(m) { const status=({accepted:"Aceito pelo canal · entrega não confirmada",delivered:m.channel==="email"?"Entrega confirmada pelo servidor de destino":"Entrega confirmada",read:"Leitura informada pelo canal",manual_sent:"Envio manual confirmado pela equipe",failed:"Falha informada pelo canal",paused:"Pausado antes da tentativa · exige revisão",uncertain:"Resultado incerto · conferir o canal",sending:"Envio em andamento · não repetir"})[m.delivery_status||m.status]||"";const engagement=({opened:"Abertura informada · pode ser automática",clicked:"Clique informado · pode ser automático",softbounce:"Devolução temporária informada",complaint:"Reclamação de spam informada"})[m.engagement]||"";return [status,engagement].filter(Boolean).join(" · "); }
function renderEventOperations() {
  let root=document.querySelector("#eventOperations");
  if(!root){root=document.createElement("section");root.id="eventOperations";root.className="event-operations";document.querySelector("#salesCommand")?.after(root);root.addEventListener("click",handleEventOpsClick);root.addEventListener("change",(e)=>{if(e.target.matches("[data-ops-selector]")){eventOps.opportunity=e.target.value;renderEventOperations();}if(e.target.matches("[data-ops-exception-filter]")){eventOps.exceptionFilters={...eventOps.exceptionFilters,[e.target.dataset.opsExceptionFilter]:e.target.value};renderEventOperations();}});}
  root.hidden=!state.session;
  if(!state.session){resetEventReadiness();if(typeof clearEventWorkspaces==='function')clearEventWorkspaces();eventOps.execution=null;Object.assign(eventOps,{messages:[],outbox:[],reservations:[],approvals:[],providerEvents:[],channelHealth:[],handoffs:[],handoffTasks:[],handoffChanges:[],loadedFor:"",opportunity:""});eventOfferDrafts.clear();return;}
  if(state.workspaceMode==='operations'){root.hidden=true;return;}
  if(!eventOps.loadedFor&&!eventOps.loading&&!eventOps.error)queueMicrotask(loadEventOperations);
  if(!QA_MODE)void loadOpsExecution();
  const items=getOpsItems(),open=getOpsWorkItems(),c=getOpsCoverage(),selected=items.find((i)=>i.opportunityId===eventOps.opportunity),expanded=root.querySelector("details")?.open||false;
  root.innerHTML=`<details ${expanded?"open":""}><summary><strong>Central comercial</strong><span>${c.unassigned} sem responsável · ${c.unplanned} sem próximo contato</span></summary><div class="event-ops-content"><nav aria-label="Central comercial">${[["execution","Executar agora"],["recovery","Recuperar carteira"],["control","Conferir reservas"],["pending","Pendências"],["journey","Jornada e piloto"],["closure","Desfechos e operação"],["metrics","Resultados"],["payments","Pagamentos"],["production","Produção"],["inbox","Conversas"],["sends","Envios"],["channels","Canais"],["reservations","Reservas"]].map(([id,label])=>`<button class="secondary" type="button" data-ops-tab="${id}" aria-pressed="${eventOps.tab===id}">${label}</button>`).join("")}<a class="secondary" href="./aditivos.html">Aditivos</a><button class="secondary" type="button" data-ops-refresh>Atualizar</button></nav><p role="status">${escapeHtml(eventOps.error||(eventOps.loading?"Atualizando…":"Dados compartilhados. Consulte Canais para verificar a integração e os retornos reais."))}</p>
  ${["recovery","control"].includes(eventOps.tab)?renderReviewQueue(items,eventOps.tab):""}
  ${eventOps.tab==="execution"?renderOpsExecution(items):""}
  ${eventOps.tab==="pending"?`<div class="event-ops-metrics"><span>${c.total} eventos ativos · comercial e operação</span><span>${c.overdue} prazos vencidos</span><span>Primeira resposta: ${c.samples?`${formatResponseTime(c.median)} mediana · ${formatResponseTime(c.p90)} P90 · ${c.samples} registros`:"sem registros"}</span></div><small>Tempo corrido desde a entrada, apenas contatos registrados; não limitado ao horário de atendimento.</small><button class="secondary" type="button" data-ops-all>Selecionar pendências</button><div class="event-ops-list">${open.filter((i)=>!getTaskPlan(i).owner||!getTaskPlan(i).due||getTaskPlan(i).overdue||getOpsIncoming(i)||Boolean(i.date&&i.date<=new Date(Date.now()+7*864e5).toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"}))).map((i)=>`<label class="event-ops-row"><input type="checkbox" data-ops-select value="${escapeHtml(i.opportunityId)}"/><span><strong>${escapeHtml(i.name)}</strong><small>${escapeHtml(i.date||"Data a definir")} · ${escapeHtml(getTaskPlan(i).owner||"Sem responsável")} · ${escapeHtml(getOpsIncoming(i)?"Resposta recebida":getTaskPlan(i).action)}</small></span><button class="secondary" type="button" data-ops-work="${escapeHtml(i.opportunityId)}">Revisar evento</button></label>`).join("")||"<p>Nenhuma pendência neste recorte.</p>"}</div><button class="primary" type="button" data-ops-bulk>Planejar selecionadas</button><p>Classifique os eventos passados no histórico com os resultados confirmados pela equipe.</p>`:""}
  ${eventOps.tab==="closure"?renderOpsClosureReview(items):""}
  ${["inbox","reservations","journey","payments","production"].includes(eventOps.tab)?`<label>Evento<select data-ops-selector><option value="">Escolha o evento</option>${items.map((i)=>`<option value="${escapeHtml(i.opportunityId)}" ${i===selected?"selected":""}>${escapeHtml(i.name)} · ${escapeHtml(i.date||"sem data")} · ${escapeHtml(getProposalStatusLabel(i.status))}</option>`).join("")}</select></label>`:""}
  ${eventOps.tab==="journey"?renderOpsJourneyEvidence(selected):""}
  ${eventOps.tab==="payments"&&typeof renderOpsPayments==='function'?renderOpsPayments(selected):""}
  ${eventOps.tab==="production"&&typeof renderOpsProduction==='function'?renderOpsProduction(selected):""}
  ${eventOps.tab==="channels"?renderOpsChannels():""}
  ${eventOps.tab==="metrics"&&typeof renderOpsMetrics==='function'?renderOpsMetrics():""}
  ${eventOps.tab==="inbox"?renderOpsTriage():""}
  ${eventOps.tab==="inbox"?(selected?renderOpsInbox(selected):"<p>Escolha um evento para preparar o atendimento.</p>"):""}
  ${eventOps.tab==="sends"?renderOpsCommunicationExceptions():""}
  ${eventOps.tab==="reservations"?`<p>Capacidade autorizada: ${eventOps.policy.capacity||"a configurar pelo gestor"}. Pré-reserva não confirma pagamento.</p>${isSuperAdminSession()?'<button class="secondary" type="button" data-ops-policy>Configurar capacidade e responsável padrão</button>':""}${selected?renderOpsReservation(selected):""}`:""}</div></details>`;
}
function getOpsConversationMessages(item) {
  let messages = eventOps.messages.filter(m => m.opportunity_id === item.opportunityId);
  const proposal = state.proposals.find(p => p.id === item.id);
  if (proposal?.cliente_resposta_em && !messages.some(m => m.proposal_id === proposal.id && m.source === "public")) {
    messages = messages.concat({id: "legacy-response", occurred_at: proposal.cliente_resposta_em, channel: "link", direction: "inbound", source: "public", body: `${getClientResponseLabel(proposal.cliente_resposta)}: ${proposal.cliente_mensagem || ""}`});
  }
  return messages;
}

function getConversationWait(messages, now = Date.now()) {
  const unknown = {waiting: "unknown", since: null, minutes: null, message: null};
  const relevant = messages.filter(m => ["inbound", "outbound"].includes(m.direction) &&
    ["provider", "manual", "public"].includes(m.source) && ["email", "whatsapp", "phone", "link"].includes(m.channel) && typeof m.body === "string" && m.body.trim());
  if (!Number.isFinite(now) || relevant.some(m => !m.occurred_at || !Number.isFinite(Date.parse(m.occurred_at)) || Date.parse(m.occurred_at) > now)) return unknown;
  const candidates = relevant.filter(m => m.direction === "inbound" ||
    ["accepted", "delivered", "read", "manual_sent", "uncertain", "sending"].includes(m.delivery_status || m.status));
  candidates.sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  const latest = candidates[0];
  if (!latest) return unknown;
  const at = Date.parse(latest.occurred_at);
  if (candidates.some(m => Date.parse(m.occurred_at) === at && m.direction !== latest.direction)) return unknown;
  const unresolvedLatest = candidates.find(m => Date.parse(m.occurred_at) === at && m.direction === "outbound" && ["uncertain", "sending"].includes(m.delivery_status || m.status));
  if (unresolvedLatest) return {...unknown, message: unresolvedLatest};
  let firstUnanswered = latest;
  const opposite = candidates.find(message => message.direction !== latest.direction);
  for (const message of candidates.slice(1)) {
    // Equal timestamps do not establish which party replied first.
    if ((opposite && Date.parse(message.occurred_at) <= Date.parse(opposite.occurred_at)) ||
      message.direction !== latest.direction || ["uncertain", "sending"].includes(message.delivery_status || message.status)) break;
    firstUnanswered = message;
  }
  return {waiting: latest.direction === "inbound" ? "team" : "client", since: firstUnanswered.occurred_at,
    minutes: Math.floor((now - Date.parse(firstUnanswered.occurred_at)) / 60000), message: latest};
}

function opsMessageReferenceInteger(value) {
  if(typeof value==='string'&&/^[1-9]\d*$/.test(value))value=Number(value);
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0?value:null;
}
function getOpsMessageReference(message,item,proposals) {
  const unresolved={kind:'unresolved',label:'Origem da proposta não comprovada'};
  const inconsistent={kind:'inconsistent',label:'Referência de proposta inconsistente'};
  const id=value=>typeof value==='string'&&value.length>0&&value===value.trim();
  if(!message||!item||!Array.isArray(proposals)||!id(item.opportunityId)||!id(message.proposal_id))return unresolved;
  if(message.opportunity_id!==item.opportunityId)return inconsistent;
  const origins=proposals.filter(p=>p.id===message.proposal_id);
  if(origins.length===0)return unresolved;
  if(origins.length!==1||origins[0].oportunidade_id!==item.opportunityId)return inconsistent;
  const origin=origins[0],version=opsMessageReferenceInteger(origin.versao);
  if(version===null)return unresolved;
  const selected=proposals.filter(p=>p.id===item.id);
  if(selected.length>1||selected[0]&&selected[0].oportunidade_id!==item.opportunityId)return inconsistent;
  const revision=opsMessageReferenceInteger(message.proposal_revision);
  let label='Proposta V'+version+' · '+(revision===null?'revisão não registrada':'revisão registrada '+revision);
  let kind=revision===null?'incomplete':'recorded';
  if(selected.length===0){label+=' · comparação com a seleção não comprovada';kind='incomplete';}
  if(selected[0]&&selected[0].id!==origin.id){
    const selectedVersion=opsMessageReferenceInteger(selected[0].versao);
    if(selectedVersion===version)return inconsistent;
    label+=selectedVersion===null?' · proposta diferente da seleção':' · outra versão da proposta';
    if(revision!==null)kind=selectedVersion===null?'other-proposal':'other-version';
  }
  return {kind,label};
}
function renderOpsMessageReference(message,item) {
  const current=Boolean(state.session?.user?.id)&&eventOps.loadedFor===state.session.user.id&&
    !eventOps.error&&!eventOps.loading&&(QA_MODE||(!commercialRefreshError&&commercialClient===state.supabase));
  const reference=current?getOpsMessageReference(message,item,state.proposals):
    {kind:'unavailable',label:'Atualize a conversa para conferir a origem'};
  return '<small data-ops-message-reference="'+reference.kind+'">'+escapeHtml(reference.label)+'</small>';
}

function renderOpsConversationWait(messages,item) {
  const current = Boolean(state.session?.user?.id) && eventOps.loadedFor === state.session.user.id &&
    !eventOps.error && !eventOps.loading && (QA_MODE || (!commercialRefreshError && commercialClient === state.supabase));
  const wait = getConversationWait(current ? messages : []);
  const title = !current ? "Atualize a conversa antes de decidir" : wait.waiting === "team" ? "Equipe precisa retornar ao cliente" :
    wait.waiting === "client" ? "Equipe aguarda retorno do cliente" : "Responsabilidade pelo retorno ainda não confirmada";
  const elapsed = wait.minutes === null ? "" : wait.minutes < 1 ? "há menos de 1 minuto" : wait.minutes < 60 ? `há ${wait.minutes} min` :
    wait.minutes < 1440 ? `há ${Math.floor(wait.minutes / 60)} h e ${wait.minutes % 60} min` : `há ${Math.floor(wait.minutes / 1440)} dias e ${Math.floor(wait.minutes % 1440 / 60)} h`;
  const evidence = wait.message ? `Último registro: ${wait.message.channel} · ${wait.message.source === "manual" ? "Registro manual da equipe" : wait.message.source === "public" ? "Resposta pelo link" : "Canal integrado"}` : "Sem interação confirmada com horário válido.";
  return `<section class="event-ops-message" aria-label="Acompanhamento da conversa"><strong>${escapeHtml(title)}</strong>
    ${wait.since ? `<p>Desde ${escapeHtml(formatSavedAt(wait.since))} · ${escapeHtml(elapsed)}</p>` : ""}
    <small>${escapeHtml(evidence)}</small>${wait.message ? `${renderOpsMessageReference(wait.message,item)}<p>${escapeHtml(opsMessageStatus(wait.message))}</p>` : ""}
    <small>Baseado nos registros carregados de todos os canais deste evento. Leitura e nota interna não contam como resposta. O tempo não representa prazo combinado.</small></section>`;
}

function renderOpsInbox(item) {
  const messages = getOpsConversationMessages(item);
  return `${renderOpsConversationWait(messages,item)}<div class="event-ops-toolbar"><button class="secondary" type="button" data-ops-record>Registrar mensagem / contato</button><button class="primary" type="button" data-ops-prepare>Preparar atendimento</button><button class="secondary" type="button" data-ops-read>Marcar recebidas como lidas</button></div><div class="event-ops-thread" aria-label="Conversa do evento">${messages.sort((a,b)=>new Date(a.occurred_at)-new Date(b.occurred_at)).map((m)=>`<article class="event-ops-message ${escapeHtml(m.direction)}"><strong>${m.direction==="inbound"?"Cliente":m.direction==="outbound"?"Equipe":"Registro interno"} · ${escapeHtml(m.channel)}</strong><small>${escapeHtml(formatSavedAt(m.occurred_at))} · ${m.source==="manual"?"Registro manual":m.source==="public"?"Link da proposta":m.source==="provider"?"Canal integrado":"Sistema"}${m.direction==="inbound"&&!m.read_at?" · não lida":""}</small>${renderOpsMessageReference(m,item)}<p>${escapeHtml(m.body)}</p><small>${escapeHtml(opsMessageStatus(m))}</small></article>`).join("")||"<p>Nenhuma mensagem registrada. Registre respostas externas manualmente.</p>"}</div>`;
}
function renderOpsTriage(){
  const pending=eventOps.providerEvents.filter(e=>e.kind==="inbound"&&e.state==="triage");
  if(!pending.length)return "";
  return `<section aria-label="Mensagens para vincular"><h3>${pending.length} mensagem(ns) para identificar o evento</h3><p>Quando há vários eventos ou nenhum vínculo seguro, escolha o evento correto antes de atender.</p>${pending.map(e=>`<article class="event-ops-message"><strong>${escapeHtml(e.destination)} · ${escapeHtml(e.channel)}</strong><small>${escapeHtml(formatSavedAt(e.occurred_at))}</small><p>${escapeHtml(e.body)}</p><button class="secondary" data-ops-link="${escapeHtml(e.id)}" type="button">Vincular ao evento</button><button class="secondary" data-ops-ignore="${escapeHtml(e.id)}" type="button">Arquivar sem vínculo</button></article>`).join("")}</section>`;
}
function renderOpsChannels(){
  const names={zapi:"WhatsApp",zepto:"Retornos de e-mail",mailbox:"Respostas de e-mail"};
  return `${renderOpsChannelDiagnostics()}<p>A central busca novos registros a cada 30 segundos enquanto está aberta. Receber mensagens não autoriza respostas automáticas.</p>${["zapi","zepto","mailbox"].map(provider=>{const h=eventOps.channelHealth.find(h=>h.provider===provider)||{};return `<article class="event-ops-message"><strong>${names[provider]}</strong><p>${!h.enabled?"Ativação pendente":!h.account_configured?"Conta de origem pendente":h.last_received_at?`Último retorno autenticado: ${escapeHtml(formatSavedAt(h.last_received_at))}`:"Configurado · aguardando primeiro retorno autenticado"}</p><small>${provider==="zepto"?`${h.enabled===true&&h.account_configured===true&&h.delivery_sync_ready===true?"Consulta automática a cada 5 minutos habilitada":h.delivery_sync_ready===true?"Consulta validada · ativação do canal pendente":"Consulta automática de entrega pendente"} · Resultado da última consulta: ${escapeHtml(h.delivery_sync_diagnostic||"nenhuma consulta registrada")} · `:""}${h.bridge_enabled?`Ponte do Bot: ${h.bridge_stale?"consulta atrasada ou ainda sem sucesso":"consulta recente"} · ${escapeHtml(h.bridge_diagnostic||"")} · `:""}${Number(h.triage_count)||0} para vincular · ${Number(h.pending_count)||0} retornos aguardando conciliação</small>${isSuperAdminSession()?`<button class="secondary" type="button" data-ops-channel="${provider}">Configurar ${names[provider]}</button>`:""}</article>`;}).join("")}${isSuperAdminSession()?'<button class="secondary" type="button" data-ops-email-scoped>Conciliar dois recibos</button>':""}<button class="secondary" type="button" data-ops-email-delivery>Consultar entregas de e-mail (geral)</button><p>Entrega de e-mail exige consulta ao provedor com permissão de leitura. Abertura e clique podem ser automáticos. Respostas de e-mail exigem conectar a caixa de entrada.</p>`;
}
// Scoped receipt operator: no tokens, destinations, message bodies or general sync.
function opsScopedEmailPreview(data, ids) {
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const text=v=>typeof v==='string'&&v.length>0&&v.length<=500&&v===v.trim()&&!/[\r\n\x00]/.test(v);
  if(!data?.ok||data.diagnostic?.automaticSyncOff!==true||!text(data.agent)||!Array.isArray(data.references)||data.references.length!==2)throw Error('Não foi possível conferir os dois recibos.');
  const refs=data.references.map(p=>{
    if(!p||!uuid.test(p.sendId)||!uuid.test(p.proposalId)||!ids.includes(p.sendId)||!Number.isSafeInteger(p.revision)||p.revision<1||p.attempt!==1||!text(p.providerId))throw Error('Referências não confirmadas.');
    return {sendId:p.sendId,proposalId:p.proposalId,revision:p.revision,providerId:p.providerId,attempt:1};
  });
  if(new Set(refs.map(p=>p.sendId)).size!==2||new Set(refs.map(p=>p.providerId)).size!==2)throw Error('Referências duplicadas.');
  return {agent:data.agent,references:refs};
}
function showOpsScopedEmailReceipts() {
  const previous=document.getElementById('opsScopedReceiptDialog');if(previous){previous.focus();return previous;}
  if(!isSuperAdminSession())throw Error('Esta consulta exige login Master.');
  const client=state.supabase,user=state.session?.user?.id,opener=document.activeElement;
  if(!client||!user)throw Error('Entre com seu usuário Master.');
  const d=document.createElement('dialog');d.id='opsScopedReceiptDialog';d.className='event-ops-dialog';d.setAttribute('aria-labelledby','opsScopedReceiptTitle');
  d.innerHTML='<form><h2>Conciliar dois recibos de e-mail</h2><p>Consulta somente dois envios existentes. Não envia mensagens nem liga a sincronização automática. Uma consulta incerta não será repetida.</p><label>Identificador do primeiro envio<input name="sendA" type="text" required maxlength="36" autocomplete="off" aria-describedby="opsReceiptHelp"/></label><label>Identificador do segundo envio<input name="sendB" type="text" required maxlength="36" autocomplete="off" aria-describedby="opsReceiptHelp"/></label><p id="opsReceiptHelp">Use os identificadores do histórico de envios, não o e-mail do cliente.</p><p data-receipt-diagnostic hidden></p><p data-receipt-preview></p><label class="event-ops-check"><input name="confirmed" type="checkbox" disabled/> Conferi os dois envios e suas revisões. Autorizo somente esta consulta de entrega.</label><p role="status" aria-live="polite" data-receipt-status>Confira os identificadores antes de consultar.</p><p role="alert" class="event-ops-error" hidden></p><div class="event-ops-toolbar"><button type="button" class="secondary" data-receipt-close>Fechar</button><button type="button" class="secondary" data-receipt-read>Consultar registro salvo</button><button type="button" class="secondary" data-receipt-prepare>Conferir referências</button><button type="submit" class="primary" disabled>Conciliar uma vez</button></div></form>';
  document.body.append(d);
  const f=d.querySelector('form'),a=f.elements.sendA,b=f.elements.sendB,check=f.elements.confirmed;
  const prepare=f.querySelector('[data-receipt-prepare]'),read=f.querySelector('[data-receipt-read]'),run=f.querySelector('[type=submit]'),status=f.querySelector('[role=status]'),alert=f.querySelector('[role=alert]'),summary=f.querySelector('[data-receipt-preview]'),diagnostic=f.querySelector('[data-receipt-diagnostic]');
  d.querySelector('h2').id='opsScopedReceiptTitle';
  let preview=null,busy=false,attempted=false,invalid=false,subscription;
  const current=()=>!invalid&&d.isConnected&&state.supabase===client&&state.session?.user?.id===user&&isSuperAdminSession();
  const ids=()=>[a.value.trim(),b.value.trim()];
  const valid=()=>{const v=ids();return v.every(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x))&&v[0]!==v[1];};
  function buttons(){const disabled=!current()||busy;a.disabled=b.disabled=disabled;prepare.disabled=disabled||attempted||!valid();read.disabled=disabled||!valid();check.disabled=disabled||attempted||!preview;run.disabled=disabled||attempted||!preview||!check.checked;}
  function invalidate(){invalid=true;preview=null;a.value=b.value='';check.checked=false;summary.textContent='';diagnostic.hidden=true;diagnostic.textContent='';alert.hidden=true;alert.textContent='';status.textContent='Sessão alterada. Feche e reabra com seu usuário Master.';buttons();}
  function message(error){alert.hidden=false;alert.textContent=error;}
  async function session(){if(QA_MODE)throw Error('Ações externas desativadas no ambiente QA.');let guard;try{guard=await ensureTeamSessionForWrite('consultar dois recibos de e-mail');}catch{throw Error('Sessão indisponível. Entre novamente antes de continuar.');}if(!guard.ok)throw Error('Sessão indisponível. Entre novamente antes de continuar.');if(!current())throw Error('Sessão alterada. Reabra a conferência.');}
  async function request(body){await session();let r;try{r=await client.functions.invoke('event-channel-admin',{body});}catch{throw Error('Resultado não confirmado. Consulte o registro salvo; não repita.');}let data=r.data;if(!data&&typeof r.error?.context?.json==='function'){try{data=await r.error.context.json();}catch{}}if(!current())throw Error('Sessão alterada. Reabra a conferência.');if(!data||typeof data.ok!=='boolean'||r.error&&data.ok)throw Error('Resultado não confirmado. Consulte o registro salvo; não repita.');return data;}
  async function readSaved(){
    await session();const wanted=ids();
    let r;try{r=await client.from('event_outbox').select('id,proposal_id,reviewed_revision,provider_id,channel,status,attempts,delivery_status,delivery_checked_at').in('id',wanted);}catch{throw Error('Não foi possível conferir os dois registros salvos. Não repita a consulta ao provedor.');}
    if(!current())throw Error('Sessão alterada. Reabra a conferência.');
    if(r.error||!Array.isArray(r.data)||r.data.length!==2||new Set(r.data.map(x=>x.id)).size!==2||r.data.some(x=>!wanted.includes(x.id)||x.channel!=='email'||x.attempts!==1||!Number.isSafeInteger(x.reviewed_revision)))throw Error('Não foi possível conferir os dois registros salvos. Não repita a consulta ao provedor.');
    if(preview&&r.data.some(row=>!preview.references.some(p=>p.sendId===row.id&&p.proposalId===row.proposal_id&&p.revision===row.reviewed_revision&&p.providerId===row.provider_id&&p.attempt===row.attempts)))throw Error('As referências mudaram. Não repita a consulta ao provedor.');
    const delivered=r.data.filter(x=>['delivered','read'].includes(x.delivery_status)).length;
    summary.textContent=r.data.map(x=>'Envio '+x.id.slice(0,8)+': '+(['delivered','read'].includes(x.delivery_status)?'entrega registrada':x.delivery_checked_at?'tentativa reservada; entrega não comprovada':'entrega ainda não registrada')).join(' • ');
    status.textContent=delivered===2?'Entrega registrada nos dois envios. Isso não comprova leitura humana ou resposta.':'Entrega ainda não comprovada nos dois registros. Não repita uma consulta incerta.';
    return delivered===2;
  }
  a.addEventListener('input',changed);b.addEventListener('input',changed);check.onchange=buttons;
  function changed(){preview=null;check.checked=false;summary.textContent='';diagnostic.hidden=true;alert.hidden=true;status.textContent=attempted?'Já houve uma tentativa nesta conferência. Use somente o registro salvo.':'Referências alteradas. Confira novamente.';buttons();}
  prepare.onclick=async()=>{
    if(busy||attempted||!valid()||!current())return;busy=true;alert.hidden=true;buttons();
    try{const selected=ids(),r=await request({action:'prepare-email-scoped',sendIds:selected});
      if(JSON.stringify(selected)!==JSON.stringify(ids()))throw Error('Referências alteradas. Confira novamente.');
      if(r.diagnostic){const p=r.diagnostic;diagnostic.hidden=false;diagnostic.textContent='Credenciais de leitura de entregas: '+(p.deliveryRead?.clientId&&p.deliveryRead?.clientSecret&&p.deliveryRead?.refreshToken?'presentes':'pendentes')+'; credenciais da caixa: '+(p.mailboxRead?.clientId&&p.mailboxRead?.clientSecret&&p.mailboxRead?.refreshToken?'presentes':'pendentes')+'; agente: '+(p.agentPinned?'definido':'pendente')+'; sincronização automática OFF: '+(p.automaticSyncOff?'confirmado':'não confirmado')+'. Presença não comprova autorização válida da API.';}
      if(!r.ok)throw Error(r.code==='setup_pending'?'Configuração de leitura pendente. Nenhuma consulta ao provedor foi feita.':'Referências ou controles não confirmados. Nenhuma consulta ao provedor foi feita.');
      preview=opsScopedEmailPreview(r,selected);check.checked=false;summary.textContent=preview.references.map(p=>'Envio '+p.sendId.slice(0,8)+' — proposta '+p.proposalId.slice(0,8)+', revisão '+p.revision+', tentativa 1').join(' • ');status.textContent='Referências conferidas. Marque a confirmação para consultar uma vez.';
    }catch(error){preview=null;check.checked=false;message(error.message);}finally{busy=false;buttons();}
  };
  read.onclick=async()=>{if(busy||!valid()||!current())return;busy=true;alert.hidden=true;buttons();try{await readSaved();}catch(error){message(error.message);}finally{busy=false;buttons();}};
  f.onsubmit=async e=>{
    e.preventDefault();if(busy||attempted||!preview||!check.checked||!current())return;
    attempted=true;busy=true;alert.hidden=true;buttons();status.textContent='Consultando os dois recibos. Não repita ou abra outra conferência.';
    try{const now=Date.now(),r=await request({action:'reconcile-email-scoped',...preview,startedAt:new Date(now).toISOString(),expiresAt:new Date(now+120000).toISOString()});
      if(!r.ok||!Array.isArray(r.results)||r.results.length!==2||new Set(r.results.map(x=>x.sendId)).size!==2||r.results.some(x=>x.state!=='confirmed'||!preview.references.some(p=>p.sendId===x.sendId)))throw Error('Resultado não confirmado. Conferindo somente o registro salvo.');
      status.textContent='Entrega registrada nos dois envios. Nenhuma mensagem foi reenviada. Isso não comprova resposta.';
    }catch(error){if(current()){message('Resultado incerto ou incompleto. Não repetir a consulta ao provedor.');try{if(await readSaved())alert.hidden=true;}catch{status.textContent='Registro salvo não confirmado. Preserve esta tentativa para conferência; não repita.';}}}
    finally{busy=false;buttons();}
  };
  f.querySelector('[data-receipt-close]').onclick=()=>d.close();
  d.addEventListener('close',()=>{invalid=true;subscription?.data?.subscription?.unsubscribe();d.remove();if(opener?.isConnected)opener.focus();},{once:true});
  if(typeof client.auth?.onAuthStateChange==='function')subscription=client.auth.onAuthStateChange((_event,s)=>{if(!s?.user?.id||s.user.id!==user)invalidate();});
  d.showModal();buttons();a.focus();return d;
}
// End scoped receipt operator.

async function callOpsChannelAdmin(action,approved=false,instanceId=null,scopeId=null){
  if(QA_MODE)throw new Error("Configuração externa desativada no modo QA.");
  const check=await ensureTeamSessionForWrite("configurar ou consultar canais");if(!check.ok)throw new Error(check.message);
  const r=await state.supabase.functions.invoke("event-channel-admin",{body:{action,approved,instanceId,scopeId}});
  if(r.error||!r.data?.ok)throw new Error(r.data?.message||await getFunctionErrorMessage(r.error)||"Confira o canal.");return r.data;
}
function applyInspectedChannelInstance(dialog,result){
  if(!result.instanceId)return;
  const account=dialog.querySelector('[name="account"]'),approved=dialog.querySelector('[name="approved"]');
  if(account.value!==result.instanceId||dialog.dataset.bridgeScope!==String(result.scopeId||""))approved.checked=false;
  dialog.dataset.bridgeScope=String(result.scopeId||"");
  account.value=result.instanceId;
}
async function showOpsChannelSetup(provider){
  if(QA_MODE){showToast("Configuração externa desativada no modo QA.");return;}
  const {data,error}=await state.supabase.rpc("get_event_channel_setup");if(error)throw new Error(error.message);
  const config=data.find(c=>c.provider===provider);if(!config)throw new Error("Canal indisponível");
  const endpoint=`${DEFAULT_SUPABASE_URL}/functions/v1/event-channel-webhook?provider=${provider}${provider==="zapi"?`&key=${encodeURIComponent(config.secret)}`:""}`;
  const names={zapi:"WhatsApp",zepto:"Retornos de e-mail",mailbox:"Respostas de e-mail"};
  const detail=provider==="zapi"?"O Bot mantém os callbacks. A ponte recebe somente respostas vinculadas e retornos dos envios autorizados de Eventos; não importa o histórico nem habilita envios.":provider==="zepto"?"Cadastre esta URL no agente ZeptoMail e use a chave para validar a assinatura dos retornos. Habilite devoluções, abertura e clique. Entrega requer permissão OAuth de leitura no servidor.":"Conecte a caixa de entrada por um adaptador autenticado. O ZeptoMail de envio não recebe respostas. O contrato do adaptador está documentado no projeto.";
  const d=opsDialog(names[provider],`<p>${detail}</p>${provider==="zapi"?"":`<label>URL de recebimento<input name="endpoint" value="${escapeHtml(endpoint)}" readonly type="password"/></label><label>Chave de autenticação<input name="secret" value="${escapeHtml(config.secret)}" readonly type="password"/></label><button type="button" class="secondary" data-copy-channel-url>Copiar URL</button><button type="button" class="secondary" data-copy-channel-key>Copiar chave</button>`}<label>Instância, agente ou caixa de origem<input name="account" required value="${escapeHtml(config.expected_account||"")}"/></label><label class="event-ops-check"><input name="enabled" type="checkbox" ${config.enabled?"checked":""}/> Receber retornos desta conta</label><label class="event-ops-check"><input name="approved" type="checkbox" required/> Conferi a conta e a configuração do provedor.</label>${provider==="zapi"?'<button class="secondary" type="button" data-inspect-zapi>Verificar instância</button><button class="secondary" type="button" data-inspect-bot-bridge>Verificar ponte do Bot</button><button class="secondary" type="button" data-activate-bot-bridge>Ativar ponte sem trocar callbacks</button><p data-channel-result role="status"></p>':""}`,"Salvar configuração",f=>{if(provider==="zapi"&&f.elements.enabled.checked)throw new Error("Use a ativação verificada da ponte restrita do Bot. Não altere callbacks.");return eventOpsRpc("configure_event_channel",{target_provider:provider,account_id:f.elements.account.value.trim(),enable_channel:f.elements.enabled.checked});});
  const bindCopy=(selector,name)=>d.querySelector(selector).onclick=async()=>{try{await navigator.clipboard.writeText(d.querySelector(`[name="${name}"]`).value);showToast("Copiado para configurar o provedor. Mantenha a chave protegida.");}catch{showToast("Não foi possível copiar.");}};
  if(provider!=="zapi"){bindCopy("[data-copy-channel-url]","endpoint");bindCopy("[data-copy-channel-key]","secret");}
  d.querySelector('[name="account"]').oninput=()=>{d.querySelector('[name="approved"]').checked=false;};
  for(const [selector,action] of [["[data-inspect-zapi]","inspect-zapi"],["[data-inspect-bot-bridge]","inspect-bot-bridge"],["[data-activate-bot-bridge]","activate-bot-bridge"]]){const b=d.querySelector(selector);if(b)b.onclick=async()=>{b.disabled=true;try{const approved=d.querySelector('[name="approved"]').checked;if(action.startsWith("activate-")&&!approved)throw new Error("Confira e aprove a ativação.");const result=await callOpsChannelAdmin(action,approved,d.querySelector('[name="account"]').value.trim(),d.dataset.bridgeScope||null);d.querySelector("[data-channel-result]").textContent=result.message;applyInspectedChannelInstance(d,result);if(result.activated)d.querySelector('[name="enabled"]').checked=true;await loadEventOperations();}catch(e){d.querySelector("[data-channel-result]").textContent=e.message;}finally{b.disabled=false;}};}
}
function renderOpsReservation(item) {
  const p=state.proposals.find((p)=>p.id===item.id),r=eventOps.reservations.find((r)=>r.opportunity_id===item.opportunityId);
  const label=r?.status==="held"?(new Date(r.expires_at)<=new Date()?"Pré-reserva expirada":`Pré-reserva até ${formatSavedAt(r.expires_at)}`):r?.status==="confirmed"?"Reserva confirmada":"Sem pré-reserva ativa";
  return `<p><strong>${escapeHtml(label)}</strong></p>${p?`<div class="event-ops-toolbar"><button class="primary" type="button" data-ops-hold>Definir pré-reserva</button>${isSuperAdminSession()?'<button class="secondary" type="button" data-ops-discount>Aprovar alçada desta versão</button>':"<span>Desconto fora da alçada exige login do gestor.</span>"}</div>`:"<p>Salve uma proposta antes de reservar.</p>"}`;
}
function opsDialog(title, content, submitLabel, onSubmit) {
  const d=document.createElement("dialog");d.className="event-ops-dialog";d.innerHTML=`<form><h2>${escapeHtml(title)}</h2>${content}<p class="event-ops-error" role="alert" hidden></p><div class="event-ops-toolbar"><button class="secondary" type="button" data-ops-close>Voltar</button><button class="primary" type="submit">${escapeHtml(submitLabel)}</button></div></form>`;document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.querySelector("[data-ops-close]").onclick=()=>d.close();
  d.querySelector("form").onsubmit=async(e)=>{e.preventDefault();const f=e.currentTarget;if(!f.reportValidity())return;const button=f.querySelector('[type="submit"]');button.disabled=true;try{await onSubmit(f);d.close();await loadCommercialInsights();await loadEventOperations();renderPipeline();}catch(err){const n=f.querySelector("[role=alert]");n.hidden=false;n.textContent=err.message;}finally{button.disabled=false;}};d.showModal();return d;
}
function opsLocalTime(value=new Date()){const p=getLocalInputDateTime(value);return `${p.date}T${p.time}`;}
function opsOwnerOptions(selected=""){return '<option value="">Escolha</option>'+["eventos@embaixadacarioca.com.br","leorangel@gmail.com"].map((e)=>`<option ${e===selected?"selected":""}>${e}</option>`).join("");}
function showOpsPlan(ids) {
  const items=getOpsWorkItems().filter((i)=>ids.includes(i.opportunityId));if(!items.length){showToast("Selecione oportunidades em aberto.");return;}
  opsDialog("Planejar oportunidades",`<p>Confira as ${items.length} oportunidades: ${escapeHtml(items.map((i)=>i.name).join(", "))}.</p><label>Responsável<select name="owner" required>${opsOwnerOptions()}</select></label><label>Próxima ação<input name="action" maxlength="120" required/></label><label>Prazo<input name="due" type="datetime-local" required/></label>`,"Salvar plano revisado",(f)=>{
    const due=new Date(f.elements.due.value);
    if(items.some(item=>!operationStatuses.has(normalizeProposalStatus(item.status))&&due.getTime()>=CommercialPriority.eventStart(item))) throw new Error("O retorno comercial deve ocorrer antes do início dos eventos selecionados.");
    return eventOpsRpc("plan_event_opportunities",{opportunity_ids:items.map((i)=>i.opportunityId),owner_email:f.elements.owner.value,action_text:f.elements.action.value.trim(),due_at:due.toISOString()});
  });
}
// Manual interactions use the existing audited RPC. The optional plan is a
// separate compare-and-set: an arriving reply or concurrent update wins.
function manualContactReturnAt(item, at, now=Date.now()) {
  const contacted=Date.parse(at), start=CommercialPriority.eventStart(item);
  if (!Number.isFinite(contacted)||contacted>now) return null;
  const expires=CommercialPriority.validity(item,now);
  if (expires?.expired) return null;
  const due=Math.min(contacted+864e5,Number.isFinite(start)?start-30*60000:Infinity,
    expires?.expiresAt?Date.parse(expires.expiresAt)-30*60000:Infinity);
  return due>now?new Date(due).toISOString():null;
}
async function recordCommercialOutbound(item,{channel,body,at,requestId}) {
  const client=state.supabase,user=state.session?.user?.id;
  const current=()=>user && client===state.supabase && user===state.session?.user?.id;
  if(!current()||!item.opportunityId||!["whatsapp","email","phone"].includes(channel)||!body?.trim()||
     !Number.isFinite(Date.parse(at))||Date.parse(at)>Date.now()||!requestId) throw Error("Confira o contato e a sessão antes de registrar.");
  const active=getPipelineItems().find(i=>i.id===item.id&&i.kind===item.kind&&i.opportunityId===item.opportunityId);
  if(!active||!["lead_recebido","proposta_pronta","proposta_enviada","negociacao"].includes(active.status)||active.stage==="desfecho_pendente")throw Error("A oportunidade mudou. Atualize o funil antes de registrar.");
  const payload={target_opportunity:item.opportunityId,message_body:body.trim(),message_channel:channel,message_direction:"outbound",message_at:at,request_id:requestId};
  let message;
  if(QA_MODE)message=await eventOpsRpc("record_event_message",payload);
  else {
    const auth=await ensureTeamSessionForWrite("registrar o contato comercial");
    if(!auth.ok||!current())throw Error(auth.message||"A sessão mudou. Atualize o funil.");
    const recorded=await client.rpc("record_event_message",payload);
    if(recorded.error)throw Error(recorded.error.message||"Não foi possível confirmar o contato.");
    message=Array.isArray(recorded.data)?recorded.data.length===1?recorded.data[0]:null:recorded.data;invalidateCommercialDashboard();
  }
  if(!message||message.id!==requestId||message.opportunity_id!==item.opportunityId)throw Error("Registro não confirmado. Confira a conversa antes de repetir.");
  let planned=false;
  // Ready/negotiating proposals may have just been sent externally. Only waiting
  // sales move to a next return, not an approved or closed event.
  const due=manualContactReturnAt(active,at);
  if(current()&&due&&["proposta_enviada","negociacao"].includes(active.status)&&!active.clientResponse) {
    try {
      const row=QA_MODE ? state.opportunities.find(o=>o.id===item.opportunityId) :
        (await client.from("oportunidades").select("id,updated_at,status,ultimo_contato_em,ultima_resposta_cliente_em,proxima_acao,proxima_acao_em,metadata").eq("id",item.opportunityId).single()).data;
      const contact=Date.parse(row?.ultimo_contato_em||""), response=Date.parse(row?.ultima_resposta_cliente_em||"");
      if(current()&&row&&["proposta_enviada","negociacao"].includes(row.status)&&contact===Date.parse(at)&&
          (!Number.isFinite(response)||response<contact)) {
        const prior=Date.parse(row.proxima_acao_em||"");
        // Keep a specific future plan chosen by the seller, never postpone it.
        if(row.metadata?.next_action_source==="manual"&&prior>Date.now()&&prior<=Date.parse(due)) planned=true;
        else {
          const changes={proxima_acao:"Aguardar retorno do cliente",proxima_acao_em:due,
            metadata:{...(row.metadata||{}),next_action_source:"manual",plan_changed_at:new Date().toISOString(),plan_changed_by:user}};
          if(QA_MODE){Object.assign(row,changes);planned=true;}
          else if(row.updated_at){
            const result=await client.from("oportunidades").update(changes).eq("id",row.id).eq("updated_at",row.updated_at).select("id").single();
            planned=!result.error&&result.data?.id===row.id;
          }
        }
      }
    }catch{/* The contact remains committed. A failed plan must never invite another contact. */}
  }
  if(current()) {
    try {await loadCommercialInsights();await loadEventOperations();renderPipeline();}catch{/* Refresh separately; the recorded message is authoritative. */}
  }
  return {planned,message};
}
function showOpsRecord(item,{outbound=false}={}) {
  const id=crypto.randomUUID();const d=opsDialog(outbound?"Registrar contato realizado":"Registrar interação",`<p>${escapeHtml(item.name)}. Este registro não envia mensagens.</p><label>Tipo<select name="direction"><option value="inbound" ${outbound?"":"selected"}>Mensagem recebida</option><option value="outbound" ${outbound?"selected":""}>Contato já enviado pela equipe</option><option value="internal">Nota interna</option></select></label><label>Canal<select name="channel"><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option><option value="phone">Telefone</option><option value="note">Nota</option></select></label><label>Data e horário<input name="at" type="datetime-local" value="${rioManualContactTime().date+"T"+rioManualContactTime().time}" required/></label><label>Mensagem / resumo<textarea name="body" rows="5" maxlength="6000" required></textarea></label><label class="event-ops-check" data-manual-confirm ${outbound?"":"hidden"}><input name="sent" type="checkbox"/> Confirmo que este contato foi efetivamente realizado fora do sistema.</label>`,"Salvar registro",async(f)=>{if(f.elements.direction.value==="outbound"&&!f.elements.sent.checked)throw new Error("Confirme que o contato já foi realizado.");const at=new Date(f.elements.at.value+":00-03:00").toISOString();if(f.elements.direction.value==="outbound"&&["lead_recebido","proposta_pronta","proposta_enviada","negociacao"].includes(item.status)){const result=await recordCommercialOutbound(item,{channel:f.elements.channel.value,body:f.elements.body.value,at,requestId:id});showToast(result.planned?"Contato registrado. Próximo retorno agendado.":"Contato registrado. Confira o próximo passo.");}else await eventOpsRpc("record_event_message",{target_opportunity:item.opportunityId,message_body:f.elements.body.value.trim(),message_channel:f.elements.channel.value,message_direction:f.elements.direction.value,message_at:at,request_id:id});});
  d.querySelector('[name="direction"]').onchange=(e)=>{d.querySelector("[data-manual-confirm]").hidden=e.target.value!=="outbound";d.querySelector('[name="sent"]').checked=false;};
}
function getOpsContextSignature(item){const p=state.proposals.find((p)=>p.id===item.id);return JSON.stringify([item.id,p?.revision,item.status,item.date,item.time,item.guests,item.total,p?.snapshot?.event,p?.snapshot?.selectedItems,p?.snapshot?.totals,p?.snapshot?.generalTerms,p?.snapshot?.publicOfferOptions,getOpsIncoming(item)?.id,getOpportunityForItem(item)?.ultima_resposta_cliente_em,item.clientResponse,item.clientMessage]);}
function buildOpsDraft(item) {
  const incoming=getOpsIncoming(item),p=state.proposals.find((p)=>p.id===item.id),request=state.quoteRequests.find((r)=>r.id===item.id),en=(p?.snapshot?.event?.clientLanguage||request?.snapshot?.cliente?.idioma)==="en",tr=(pt,enText)=>en?enText:pt,name=(item.name||"cliente").split(/\s+/)[0];
  const message=item.clientResponse==="confirmar"&&!incoming?tr(`Olá, ${name}! Recebemos sua aprovação. O próximo passo é o sinal indicado na proposta. A reserva depende de validação da disponibilidade e do pagamento.`,`Hello, ${name}! We received your approval. The next step is the deposit indicated in your proposal. Booking requires our team's availability and payment checks.`):incoming||item.clientResponse==="alteracao"?tr(`Olá, ${name}! Recebi sua mensagem e vou revisar os detalhes do seu evento para retornar com uma opção adequada.`,`Hello, ${name}! I received your message and will review the event details before returning with a suitable option.`):request?buildFirstReplyDraft(request):tr(`Olá, ${name}! Você conseguiu avaliar sua proposta de evento? Podemos revisar o formato e esclarecer as condições.`,`Hello, ${name}! Have you had a chance to review your event proposal? We can review the format and clarify the terms.`);
  const url=p?getPublicProposalUrl(p):"";return {proposal:p,blocked:!getOpsOpenItems().some((i)=>i.opportunityId===item.opportunityId),scheduled:Boolean(getScheduledReturnInfo(item)&&!incoming),reason:incoming?"Há mensagem recebida após o último contato.":item.clientResponse==="confirmar"?"Cliente aprovou; orientar sinal sem prometer reserva.":request?"Acolher o lead e confirmar dados.":"Retomar a proposta com contexto, sem presumir decisão.",message:message+(url?`\n\n${url}`:"")};
}
async function showOpsDraft(item) {
  const client=state.supabase,userId=state.session?.user?.id;
  if(item.kind==="proposal"&&!await ensureFullProposal(item.id))return;
  const remoteEnabled=await remoteProposalApprovalEnabled();
  if(state.supabase!==client||state.session?.user?.id!==userId)return;
  item=getOpsItems().find(i=>i.opportunityId===item.opportunityId);if(!item)return;
  const draft=buildOpsDraft(item);if(draft.blocked){showToast("Evento fora da negociação. Consulte o histórico.");return;}if(draft.scheduled){showToast("Retorno já agendado. Ajuste o plano se precisar antecipar.");return;}
  const signature=getOpsContextSignature(item),id=crypto.randomUUID();
  const d=opsDialog("Revisar atendimento preparado",`<p>${escapeHtml(draft.reason)}</p><small>Confira fatos, canal e destinatário. O rascunho não altera preços nem promete reserva.</small><label>Canal<select name="channel"><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option></select></label><label>Destinatário<input name="destination" value="${escapeHtml(item.phone||item.email||"")}" required/></label><label>Mensagem<textarea name="body" rows="7" maxlength="6000" required>${escapeHtml(draft.message)}</textarea></label><label>Modo<select name="mode"><option value="copy">Copiar para envio manual</option><option value="manual">Registrar mensagem já enviada manualmente</option>${draft.proposal&&remoteEnabled===true?'<option value="approval">Solicitar aprovação do gestor</option>':""}</select></label><label class="event-ops-check"><input name="approved" type="checkbox" required/> Revisei mensagem, destinatário e canal e autorizo esta ação.</label><label class="event-ops-check" data-draft-sent hidden><input name="sent" type="checkbox"/> Confirmo que esta mensagem já foi enviada manualmente.</label>`,"Executar ação revisada",async(f)=>{
    if(state.supabase!==client||state.session?.user?.id!==userId)throw new Error("A sessão mudou. Feche e prepare novamente.");
    if(!QA_MODE){await refreshCommercialDashboard({force:true});if(commercialRefreshError)throw new Error(commercialRefreshError);}
    if(state.supabase!==client||state.session?.user?.id!==userId)throw new Error("A sessão mudou. Feche e prepare novamente.");
    const current=getOpsItems().find((i)=>i.opportunityId===item.opportunityId);if(!current||signature!==getOpsContextSignature(current))throw new Error("O evento ou a resposta mudou. Feche e prepare novamente antes de aprovar.");
    const body=f.elements.body.value.trim(),channel=f.elements.channel.value,mode=f.elements.mode.value;
    if(mode==="copy"){await navigator.clipboard.writeText(body);showToast("Copiado. Contato só será registrado após envio confirmado.");return;}
    if(mode==="manual"){if(!f.elements.sent.checked)throw new Error("Confirme o envio manual.");await eventOpsRpc("record_event_message",{target_opportunity:item.opportunityId,message_body:body,message_channel:channel,message_direction:"outbound",message_at:new Date().toISOString(),request_id:id});return;}
    if(mode!=="approval"||!draft.proposal)throw new Error("Escolha uma ação disponível.");
    await requestOpsDraftApproval(current,draft.proposal,channel,f.elements.destination.value.trim(),body);
  });
  d.querySelector('[name="channel"]').onchange=(e)=>{const target=d.querySelector('[name="destination"]');target.value=e.target.value==="email"?item.email||"":item.phone||"";target.type=e.target.value==="email"?"email":"text";d.querySelector('[name="approved"]').checked=false;};
  d.querySelector('[name="mode"]').onchange=(e)=>{d.querySelector("[data-draft-sent]").hidden=e.target.value!=="manual";d.querySelector('[name="approved"]').checked=false;d.querySelector('[name="sent"]').checked=false;};
  d.querySelector("form").addEventListener("input",(e)=>{if(["body","destination"].includes(e.target.name))d.querySelector('[name="approved"]').checked=false;});
}
async function showOpsDiscountApproval(proposalId){
 const client=state.supabase,user=state.session?.user?.id;
 if(!isSuperAdminSession())throw Error('A aprovação exige login do gestor.');
 const p=await readinessAwait(ensureFullProposal(proposalId));
 if(client!==state.supabase||user!==state.session?.user?.id)throw Error('A sessão mudou. Revise novamente.');
 const revision=readinessRevision(p);if(!p||!Number.isFinite(revision))throw Error('Atualize a proposta antes de revisar a alçada.');
 const discount=Math.max(0,-Number(p.snapshot?.totals?.adjustment||0));
 return opsDialog('Aprovar alçada comercial',`<p>Versão V${Number(p.versao)||1} · revisão ${revision} de ${escapeHtml(p.cliente_nome)}, total ${formatMoney(p.total)}.</p><p>Desconto comercial: ${formatMoney(discount)}. A negociação da privatização tem alçada própria e não exige esta aprovação por si só. Abra o acordo salvo para conferir o conteúdo completo antes de decidir.</p><p>Esta decisão vale somente para a revisão exibida. Qualquer alteração concorrente exige nova conferência.</p><label class="event-ops-check"><input type="checkbox" required/> Conferi o conteúdo e os valores desta revisão e aprovo com meu usuário de gestor.</label>`,'Aprovar esta versão',async()=>{
  if(client!==state.supabase||user!==state.session?.user?.id||!isSuperAdminSession())throw Error('A sessão mudou. Reabra a revisão.');
  return eventOpsRpc('approve_event_discount',{target_proposal:proposalId,expected_revision:revision});
 });
}
async function handleEventOpsClick(e) {
  const reviewFilter=e.target.closest('[data-review-filter]');
  if(reviewFilter){eventOps.reviewFilter=reviewFilter.dataset.reviewFilter;eventOps.tab='recovery';renderEventOperations();return;}
  const inspectReview=e.target.closest('[data-review-open]');
  if(inspectReview){eventOps.opportunity=inspectReview.dataset.reviewOpen;eventOps.tab='journey';renderEventOperations();return;}
  const journeySignal=e.target.closest('[data-ops-journey-signal]');if(journeySignal){journeySignal.disabled=true;try{await validateOpsSignal(journeySignal.dataset.opsJourneySignal,{revalidateLegacy:true});await loadOpsJourneyEvidence(journeySignal.dataset.opsJourneySignal,{force:true});}catch(error){showToast(error.message);}finally{journeySignal.disabled=false;}return;}
  const journeyReservation=e.target.closest('[data-ops-journey-reserve]');if(journeyReservation){try{await showOpsReservationConfirmation(journeyReservation.dataset.opsJourneyReserve);}catch(error){showToast(error.message);}return;}
  if(e.target.closest("[data-ops-diagnose]")){void loadOpsChannelDiagnostics({request:true});renderEventOperations();return;}
  if(e.target.closest("[data-ops-journey-refresh]")){const item=getOpsItems().find(i=>i.opportunityId===eventOps.opportunity);if(item?.kind==="proposal"){void loadOpsJourneyEvidence(item.id,{force:true});renderEventOperations();}return;}
  const filter=e.target.closest('[data-ops-execution-filter]');if(filter){eventOps.executionFilter=filter.dataset.opsExecutionFilter;eventOps.executionLimit=20;renderEventOperations();return;}
  if(e.target.closest('[data-ops-execution-more]')){eventOps.executionLimit=(eventOps.executionLimit||20)+20;renderEventOperations();return;}
  const validate=e.target.closest('[data-ops-validate-signal]');if(validate){validate.disabled=true;try{await validateOpsSignal(validate.dataset.opsValidateSignal);}catch(error){showToast(error.message);}finally{validate.disabled=false;}return;}
  const outcome=e.target.closest("[data-ops-outcome]");if(outcome){await classifyPastEvent(outcome.dataset.kind,outcome.dataset.opsOutcome);await loadEventOperations();return;}
  const reconcile=e.target.closest('[data-ops-reconcile]');
  if(reconcile){
    const i=getOpsItems().find(i=>i.id===reconcile.dataset.opsReconcile);
    if(!i||!opsPreviousSendToReconcile(i,state.proposals)){showToast('A versão mudou. Atualize a carteira antes de conferir o envio.');return;}
    await safeOpenSavedProposal(i.id,'Conferir versão enviada','review');return;
  }
  const work=e.target.closest("[data-ops-work]");if(work){const i=getOpsItems().find(i=>i.opportunityId===work.dataset.opsWork);if(!i)return;if(i.kind==="proposal"){await safeOpenSavedProposal(i.id,"Revisão diária");if(operationStatuses.has(i.status))nodes.operationalChecklist?.scrollIntoView({behavior:"smooth",block:"start"});}else await safeApplyQuoteRequest(i.id,"Revisão diária");return;}
  const link=e.target.closest("[data-ops-link], [data-ops-ignore]");
  if(link){const id=link.dataset.opsLink||link.dataset.opsIgnore,ignore=Boolean(link.dataset.opsIgnore);opsDialog(ignore?"Arquivar mensagem":"Identificar evento",ignore?'<p>A mensagem ficará arquivada sem alterar nenhum evento.</p><label class="event-ops-check"><input type="checkbox" required/> Conferi e desejo arquivar.</label>':`<label>Evento correto<select name="event" required><option value="">Escolha</option>${getOpsItems().map(i=>`<option value="${escapeHtml(i.opportunityId)}">${escapeHtml(i.name)} · ${escapeHtml(i.date||"sem data")}</option>`).join("")}</select></label><label class="event-ops-check"><input type="checkbox" required/> Conferi o vínculo desta mensagem.</label>`,ignore?"Arquivar":"Vincular",f=>eventOpsRpc("resolve_event_inbound",{target_event:id,target_opportunity:ignore?null:f.elements.event.value,ignore_message:ignore}));return;}
  if(e.target.closest("[data-ops-email-scoped]")){try{showOpsScopedEmailReceipts();}catch(error){showToast(error.message);}return;}
  const channel=e.target.closest("[data-ops-channel]");if(channel){try{await showOpsChannelSetup(channel.dataset.opsChannel);}catch(err){showToast(err.message);}return;}
  if(e.target.closest("[data-ops-email-delivery]")){const b=e.target.closest("button");b.disabled=true;try{const r=await callOpsChannelAdmin("sync-email");showToast(r.message);await loadEventOperations();}catch(err){showToast(err.message);}finally{b.disabled=false;}return;}
  const tab=e.target.closest("[data-ops-tab]");if(tab){eventOps.tab=tab.dataset.opsTab;renderEventOperations();return;}
  if(e.target.closest("[data-ops-refresh]")){await loadOpsExecution({force:true});if(QA_MODE){await loadEventOperations();}else await refreshCommercialDashboard({force:true,source:'manual'});return;}
  if(e.target.closest("[data-ops-all]")){const boxes=[...document.querySelectorAll("[data-ops-select]")],checked=!boxes.every((b)=>b.checked);boxes.forEach((b)=>b.checked=checked);return;}
  const open=e.target.closest("[data-ops-open]");if(open){eventOps.opportunity=open.dataset.opsOpen;eventOps.tab="inbox";renderEventOperations();return;}
  if(e.target.closest("[data-ops-bulk]")){showOpsPlan([...document.querySelectorAll("[data-ops-select]:checked")].map((i)=>i.value));return;}
  const item=getOpsItems().find((i)=>i.opportunityId===eventOps.opportunity);
  if(e.target.closest("[data-ops-record]")&&item)showOpsRecord(item);if(e.target.closest("[data-ops-prepare]")&&item){try{await showOpsDraft(item);}catch(error){showToast(error.message);}}
  if(e.target.closest("[data-ops-read]")&&item){try{await eventOpsRpc("mark_event_messages_read",{target_opportunity:item.opportunityId,message_ids:eventOps.messages.filter((m)=>m.opportunity_id===item.opportunityId&&m.direction==="inbound").map((m)=>m.id)});await loadEventOperations();}catch(err){showToast(err.message);}}
  if(e.target.closest("[data-ops-policy]") && isSuperAdminSession()) {
    const policy=eventOps.policy.response_policy||{};
    opsDialog("Regras da operação",`<p>Valores autorizados pela gestão. A distribuição vale apenas para novos pedidos.</p><label>Capacidade simultânea autorizada<input name="capacity" type="number" min="1" max="500" value="${eventOps.policy.capacity||""}" required/></label><label>Responsável padrão<select name="owner"><option value="">Triagem manual</option>${opsOwnerOptions(eventOps.policy.default_owner).replace('<option value="">Escolha</option>',"")}</select></label>
      <p>Atendimento de segunda a sexta, horário de Brasília</p>
      <label>Hora de início<input type="number" name="opening" min="0" max="23" required value="${Number(policy.open??9)}"></label>
      <label>Hora de término<input type="number" name="closing" min="1" max="24" required value="${Number(policy.close??18)}"></label>
      <label>Alerta em minutos úteis<input type="number" name="warning" min="1" required value="${Number(policy.warningMinutes??60)}"></label>
      <label>Prazo de resposta em minutos úteis<input type="number" name="deadline" min="2" max="1440" required value="${Number(policy.replyMinutes??120)}"></label>`,
      "Salvar regras",(f)=>eventOpsRpc("save_event_response_policy",{target_capacity:Number(f.elements.capacity.value),owner_email:f.elements.owner.value||null,
        opening:Number(f.elements.opening.value),closing:Number(f.elements.closing.value),warning:Number(f.elements.warning.value),deadline:Number(f.elements.deadline.value)}));
  }
  if(e.target.closest("[data-ops-hold]")&&item?.kind==="proposal")opsDialog("Pré-reserva com validade",`<p>${escapeHtml(item.name)}. Agenda e capacidade serão verificadas no servidor. Não confirma pagamento.</p><label>Validade<input name="until" type="datetime-local" required/></label>`,"Verificar e pré-reservar",async(f)=>{const result=await eventOpsRpc("hold_event_proposal",{target_proposal:item.id,hold_until:new Date(f.elements.until.value).toISOString()});captureEventAnalytics("reservation_held",item,{result:"held"},{entityId:item.opportunityId,dedupeKey:`reservation-held:${item.opportunityId}`});return result;});
  if(e.target.closest("[data-ops-discount]")&&item?.kind==="proposal"){const button=e.target.closest("button");button.disabled=true;try{await showOpsDiscountApproval(item.id);}catch(error){showToast(error.message);}finally{button.disabled=false;}}
}
function getEventOfferContext(){const commercial=getActiveCommercialContext();return JSON.stringify([fields.eventDate.value,fields.eventTime.value,getGuestCount(),getDuration(),getQuoteTotals(),{clientType:commercial.clientType,budgetRange:commercial.budgetRange,occasion:commercial.occasion,moment:commercial.moment,extras:commercial.extras},getSelectedItems().map((i)=>[i.id,i.nome,i.descricao,i.calc])]);}
function getAssistedSaleBudgetCeiling(){const value=normalizarTextoSeguro(getActiveCommercialContext().budgetRange||"");if(/ate r\$ 15 mil/.test(value))return 15000;if(/15 mil a r\$ 30 mil/.test(value))return 30000;if(/30 mil a r\$ 60 mil/.test(value))return 60000;if(/acima de r\$ 60 mil/.test(value))return Infinity;return null;}
function getAssistedSaleMissingInputs(){return [
  [!getCurrentEventType(),"formato do evento"],
  [!fields.eventDate.value,"data"],
  [!fields.eventTime.value,"horário"],
  [getGuestCount()<1,"número de convidados"],
  [getDuration()<=0,"duração"],
  [!getActiveCommercialContext().clientType,"perfil do cliente"],
  [!getActiveCommercialContext().budgetRange||/nao definido|ainda nao/.test(normalizarTextoSeguro(getActiveCommercialContext().budgetRange)),"faixa de investimento"],
].filter(([missing])=>missing).map(([,label])=>label);}
function getEventOfferCandidates(){const categories=getAllowedCategoriesForEvent(getCurrentEventType());return state.prices.filter((i)=>{const calc=calculateItem(i);return i.active!==false&&!state.selectedIds.has(i.id)&&categories.includes(i.tipoEvento)&&Number.isFinite(calc.total)&&calc.total>0;});}
function getEventOfferCandidateReason(item){
  const category=getEventCategoryFromRequest(getCurrentEventType()),context=getActiveCommercialContext(),guests=getGuestCount(),selectedCategories=new Set(getSelectedItems().map((row)=>row.tipoEvento));
  if(category==="Coquetel"&&item.tipoEvento==="Comidas"&&!selectedCategories.has("Comidas"))return "Completa bebidas com comida e reduz atrito em eventos mais longos.";
  if(item.tipoEvento==="Welcome Drink")return guests>=40?"Organiza a chegada de grupos maiores e eleva a percepção de cuidado.":"Cria uma recepção mais fluida sem complicar a operação.";
  if(item.tipoEvento==="Workshop de Caipirinha")return /agencia|dmc/.test(normalizarTextoSeguro(context.clientType))?"Experiência memorável e pertinente para agência, DMC e relacionamento.":"Adiciona uma experiência participativa ao encontro.";
  if(item.tipoEvento==="Snacks")return "Complemento leve para acompanhar a recepção do grupo.";
  if(/completo|livre|premium|espumante|brasileiro ii/.test(normalizarTextoSeguro(item.nome)))return "Upgrade coerente para mais conforto, variedade e previsibilidade.";
  return item.commercialSummary||item.descricao||"Complemento compatível com o formato escolhido.";
}
function getEventOfferCandidateScore(item){
  const category=getEventCategoryFromRequest(getCurrentEventType()),context=getActiveCommercialContext(),guests=getGuestCount(),duration=getDuration(),selectedCategories=new Set(getSelectedItems().map((row)=>row.tipoEvento)),text=normalizarTextoSeguro([context.clientType,context.occasion,context.moment,context.extras].join(" "));
  let score=10;
  if(category==="Coquetel"&&item.tipoEvento==="Comidas"&&!selectedCategories.has("Comidas"))score+=55;
  if(item.tipoEvento==="Welcome Drink"&&!selectedCategories.has("Welcome Drink"))score+=guests>=40?48:28;
  if(item.tipoEvento==="Workshop de Caipirinha"&&!selectedCategories.has("Workshop de Caipirinha"))score+=/agencia|dmc|turismo|internacional|english|ingles/.test(text)?44:18;
  if(item.tipoEvento==="Snacks"&&!selectedCategories.has("Snacks"))score+=22;
  if(duration>=3&&item.tipoEvento==="Comidas")score+=18;
  if(/completo|livre|premium|espumante|brasileiro ii/.test(normalizarTextoSeguro(item.nome)))score+=20;
  if(Number(item.minimo||0)>guests&&guests>0)score-=12;
  const ceiling=getAssistedSaleBudgetCeiling(),candidateTotal=getEventOfferCandidateProjectedTotal(item);
  if(Number.isFinite(ceiling)&&candidateTotal>ceiling)score-=60;
  return score;
}
function getEventOfferCandidateLane(item){const groups=[coquetelBeverageIds,coquetelFoodIds,workshopIds,welcomeDrinkIds,["cafe-classico","cafe-completo","coffee-praia-vermelha","coffee-morro-urca"],["almoco-carioca-bebida-livre","almoco-carioca-duas-bebidas"]];const index=groups.findIndex((group)=>group.includes(item?.id));return index>=0?`exclusive-${index}`:`additive-${item?.tipoEvento||item?.id||"item"}`;}
function applyEventOfferCandidate(selection,item){const next=new Set(selection),groups=[coquetelBeverageIds,coquetelFoodIds,workshopIds,welcomeDrinkIds,["cafe-classico","cafe-completo","coffee-praia-vermelha","coffee-morro-urca"],["almoco-carioca-bebida-livre","almoco-carioca-duas-bebidas"]],group=groups.find((ids)=>ids.includes(item.id));if(group)group.forEach((id)=>next.delete(id));next.add(item.id);return next;}
function getEventOfferCandidateProjectedTotal(item){const selected=state.selectedIds;try{state.selectedIds=applyEventOfferCandidate(selected,item);return getQuoteTotals().total;}finally{state.selectedIds=selected;}}
function getRankedEventOfferCandidates(){const current=getQuoteTotals().total;return getEventOfferCandidates().map((item)=>({...item,assistedScore:getEventOfferCandidateScore(item),assistedReason:getEventOfferCandidateReason(item),assistedProjectedTotal:getEventOfferCandidateProjectedTotal(item)})).filter((item)=>item.assistedScore>0&&Number.isFinite(item.assistedProjectedTotal)&&item.assistedProjectedTotal>current).sort((a,b)=>b.assistedScore-a.assistedScore||a.assistedProjectedTotal-b.assistedProjectedTotal||String(a.nome).localeCompare(String(b.nome))).slice(0,6);}
function getSuggestedEventOfferIds(){const ranked=getRankedEventOfferCandidates();if(!ranked.length)return[];const first=ranked[0],different=ranked.find((item)=>item.id!==first.id&&getEventOfferCandidateLane(item)!==getEventOfferCandidateLane(first)),sameLaneUpgrade=ranked.filter((item)=>item.id!==first.id&&getEventOfferCandidateLane(item)===getEventOfferCandidateLane(first)).sort((a,b)=>calculateItem(a).total-calculateItem(b).total).find((item)=>calculateItem(item).total!==calculateItem(first).total);return[first.id,(different||sameLaneUpgrade)?.id].filter(Boolean);}
function buildEventOfferOptions(ids) {
  const selected=new Set(state.selectedIds),total=getQuoteTotals().total,candidates=getEventOfferCandidates(),clean=[...new Set((ids||[]).filter((id)=>!selected.has(id)))].map((id)=>candidates.find((item)=>item.id===id)).filter(Boolean).slice(0,2);
  if(!clean.length)return [];
  const options=[{id:"essential",tier:"essential",name:"Essencial",description:"A experiência montada nesta proposta, sem complementos adicionais.",reason:"Mantém o escopo atual e o menor investimento.",total,delta:0,base:true,itemIds:[]}];
  const firstSelection=applyEventOfferCandidate(selected,clean[0]),sameLane=clean[1]&&getEventOfferCandidateLane(clean[0])===getEventOfferCandidateLane(clean[1]),secondSelection=clean[1]?(sameLane?applyEventOfferCandidate(selected,clean[1]):applyEventOfferCandidate(firstSelection,clean[1])):null,alternatives=[{items:[clean[0]],selection:firstSelection}];
  if(secondSelection)alternatives.push({items:sameLane?[clean[1]]:clean.slice(0,2),selection:secondSelection});
  try{
    const calculated=alternatives.map((alternative)=>{state.selectedIds=alternative.selection;return{...alternative,total:getQuoteTotals().total};}).filter((alternative)=>Number.isFinite(alternative.total)&&alternative.total>=total).sort((a,b)=>a.total-b.total);
    calculated.forEach((alternative,index)=>{const tier=index===0?{id:"recommended",tier:"recommended",name:"Recomendada",recommended:true}:{id:"premium",tier:"premium",name:"Premium",recommended:false};if(options.some((option)=>roundCurrency(option.total)===roundCurrency(alternative.total)))return;options.push({...tier,base:false,itemIds:alternative.items.map((item)=>item.id),includedItems:alternative.items.map((item)=>item.nome),description:alternative.items.map((item)=>item.nome).join(" + "),reason:alternative.items.map((item)=>getEventOfferCandidateReason(item)).join(" "),total:alternative.total,delta:roundCurrency(alternative.total-total)});});
  } finally {state.selectedIds=selected;}
  return options.length>1?options:[];
}
const baseGetProposalSnapshot=getProposalSnapshot;
getProposalSnapshot=function(){
  const s=baseGetProposalSnapshot(),proposal=getActiveProposal();
  if(!canEditEventOffer(proposal)){
    for(const field of ["publicOfferOptions","offerConfiguration"]){
      if(Object.hasOwn(proposal?.snapshot||{},field))s[field]=JSON.parse(JSON.stringify(proposal.snapshot[field]));
    }
    return s;
  }
  const key=getActiveOpportunityId()||getSourceOverrideKey(),c=eventOfferDrafts.get(key)||proposal?.snapshot?.offerConfiguration;
  if(c?.context===getEventOfferContext()){s.publicOfferOptions=buildEventOfferOptions(c.itemIds||[]);s.offerConfiguration=c;}
  return s;
};
function getEventOfferReviewSignature(){const key=getActiveOpportunityId()||getSourceOverrideKey();return JSON.stringify(eventOfferDrafts.get(key)||getActiveProposal()?.snapshot?.offerConfiguration||null);}
function getServerDiscountApproval(){if(!getActiveProposal()||hasUnsavedEditorChanges())return null;return eventOps.approvals.find((a)=>a.proposal_id===state.activeProposalId&&a.valid)||null;}
function canEditEventOffer(proposal=getActiveProposal()){
  if(!proposal)return true;
  const status=normalizeProposalStatus(proposal.status);
  return ["lead","proposta_pronta","proposta_enviada","negociacao"].includes(status) && !proposal.snapshot?.pagamentoSinal;
}
function renderEventOfferBuilder(){
  let root=document.querySelector("#eventOfferBuilder");if(!root){root=document.createElement("section");root.id="eventOfferBuilder";root.className="event-offer-builder";document.querySelector("#smartDraftPanel")?.after(root);}root.hidden=!state.session||!getSelectedItems().length||!canEditEventOffer();if(root.hidden)return;
  const key=getActiveOpportunityId()||getSourceOverrideKey(),context=getEventOfferContext(),saved=eventOfferDrafts.get(key)||getActiveProposal()?.snapshot?.offerConfiguration,active=saved?.context===context?saved:null,ranked=getRankedEventOfferCandidates(),suggestedIds=getSuggestedEventOfferIds(),previewIds=active?.itemIds||suggestedIds,options=buildEventOfferOptions(previewIds),expanded=root.querySelector("details")?.open,missing=getAssistedSaleMissingInputs(),criticalMissing=missing.some((label)=>["formato do evento","data","horário","número de convidados","duração"].includes(label)),capacity=Number(eventOps.policy.capacity||0),capacityBlocked=capacity>0&&getGuestCount()>capacity,approved=Boolean(active?.approvedAt);
  let optionCards='<p class="assisted-offer-empty">Inclua o pacote-base para o sistema calcular alternativas compatíveis.</p>';
  if(options.length){const cards=options.map((option)=>{const deltaCopy=option.delta>0?`<small>+ ${formatMoney(option.delta)} sobre a proposta atual</small>`:'<small>Escopo atual da proposta</small>';return `<article class="assisted-offer-card is-${escapeHtml(option.tier)}${option.recommended?' is-recommended':''}"><span>${option.recommended?'Melhor equilíbrio':'Nível da experiência'}</span><h3>${escapeHtml(option.name)}</h3><strong>${formatMoney(option.total)}</strong>${deltaCopy}<p>${escapeHtml(option.description)}</p><em>${escapeHtml(option.reason||'')}</em></article>`;}).join('');optionCards=`<div class="assisted-offer-grid">${cards}</div>`;}
  root.innerHTML=`<details ${expanded?"open":""}><summary><span>Venda assistida</span><strong>${approved?"3 níveis preparados e aprovados":"Upselling inteligente para revisão"}</strong></summary><div class="assisted-offer-intro"><div><h2>Essencial · Recomendada · Premium</h2><p>O sistema cruza formato, pax, duração, perfil e orçamento. Nada altera a proposta nem é enviado sem aprovação humana.</p></div><span class="assisted-offer-state ${approved?"is-approved":""}">${approved?`Aprovado por ${escapeHtml(active.approvedBy||"vendedor")}`:"Aguardando vendedor"}</span></div>${missing.length?`<div class="assisted-offer-warning"><strong>Complete para recomendar com precisão</strong><p>${escapeHtml(missing.join(" · "))}</p></div>`:""}${capacityBlocked?`<div class="assisted-offer-warning is-danger"><strong>Capacidade excedida</strong><p>${escapeHtml(String(getGuestCount()))} convidados para capacidade simultânea autorizada de ${escapeHtml(String(capacity))}. A recomendação fica bloqueada.</p></div>`:""}${optionCards}<div class="assisted-offer-actions"><button class="primary" type="button" data-offer-auto ${capacityBlocked||criticalMissing?"disabled":""}>${approved?"Recalcular recomendação":"Preparar 3 níveis"}</button><label>Complemento manual<select data-offer-item><option value="">Escolha no catálogo compatível</option>${ranked.map((item)=>`<option value="${escapeHtml(item.id)}">${escapeHtml(item.nome)} · ${escapeHtml(item.assistedReason)}</option>`).join("")}</select></label><button class="secondary" type="button" data-offer-add ${capacityBlocked||criticalMissing?"disabled":""}>Usar complemento</button><button class="secondary" type="button" data-offer-clear>Remover comparação</button></div>${approved?`<small class="assisted-offer-footnote">Totais usam preços, taxas e condições desta versão. Qualquer alteração invalida a recomendação e exige nova revisão.</small>`:""}</details>`;
  const change=(ids,source)=>{if(!canEditEventOffer()){showToast("A venda assistida está encerrada para esta proposta.");return;}const clean=[...new Set(ids)].slice(0,2),nextOptions=buildEventOfferOptions(clean);if(!clean.length){eventOfferDrafts.set(key,{context,itemIds:[]});}else{const top=nextOptions[nextOptions.length-1];eventOfferDrafts.set(key,{context,itemIds:clean,approvedAt:new Date().toISOString(),approvedBy:getCurrentTeamEmail(),strategyVersion:"assisted-sales-v1",source,reasons:clean.map((id)=>getEventOfferCandidateReason(state.prices.find((item)=>item.id===id)||{}))});captureEventAnalytics("assisted_offer_prepared",getActiveProposal()||getActiveQuoteRequest()||{},{offer_type:nextOptions.length>=3?"three_tier":"two_tier",upsell_value_bucket:window.EventAnalytics?.bucketCurrency(Number(top?.total||0)-Number(nextOptions[0]?.total||0)),result:"seller_approved"},{dedupeKey:`assisted-offer:${key}:${clean.join("-")}:${getGuestCount()}:${roundCurrency(getQuoteTotals().total)}`});}state.forceNewVersionDraft=Boolean(getActiveProposal()&&getActiveProposal().publication_status!=="draft");state.sendReviewApprovedSignature="";state.sendReviewApproval=null;renderAll();};
  root.querySelector("[data-offer-auto]").onclick=()=>{const ids=getSuggestedEventOfferIds();if(!ids.length){showToast("Não há complemento coerente para este contexto.");return;}change(ids,"automatic_recommendation");showToast("Recomendação aprovada. Revise e salve a nova versão.");};
  root.querySelector("[data-offer-add]").onclick=()=>{const id=root.querySelector("[data-offer-item]").value;if(!id){showToast("Escolha um complemento compatível.");return;}change([...new Set([...(active?.itemIds||[]),id])].slice(-2),"seller_selection");showToast("Complemento aprovado para comparação.");};
  root.querySelector("[data-offer-clear]").onclick=()=>{change([],"removed");showToast("Comparação removida.");};
}
document.addEventListener("click",(e)=>{const b=e.target.closest("[data-open-conversation]");if(!b)return;e.preventDefault();e.stopPropagation();eventOps.opportunity=b.dataset.openConversation;eventOps.tab="inbox";renderEventOperations();const root=document.querySelector("#eventOperations");root.querySelector("details").open=true;root.scrollIntoView({behavior:"smooth",block:"start"});},true);
renderEventOperations();renderEventOfferBuilder();
let eventOpsRefreshing=false;
async function refreshEventChannelInbox(){
  if(eventOpsRefreshing||QA_MODE||!state.session||document.hidden||document.querySelector("dialog[open]"))return;
  eventOpsRefreshing=true;try{await refreshCommercialDashboard({force:true,source:'background'});}finally{eventOpsRefreshing=false;}
}
setInterval(refreshEventChannelInbox,30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshEventChannelInbox();});

// Read-only projection of the authorized dashboard snapshot; never sends or retries.
// Never substitute an opportunity's current contact for the original send destination.
function opsHistoricalDestination(row) {
 const value=typeof row.destination==='string'?row.destination.trim():'';
 if(!value)return 'Não registrado';
 const valid=row.channel==='email'?value.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value):
   row.channel==='whatsapp'&&/^\+?[\d ()-]+$/.test(value)&&/^\d{8,15}$/.test(value.replace(/\D/g,''));
 return valid?value:'Registro inválido ou não exibível';
}
// Render an allowlisted explanation, not raw provider errors (which may contain private data).
function opsHistoricalDiagnostic(row) {
 const detail=typeof row.detail==='string'?row.detail.trim():'';
 if(!detail)return 'Motivo específico não registrado';
 const http=/^ZeptoMail recusou o envio \(HTTP ([45]\d\d)\)\./.exec(detail);
 if(http)return 'Provedor recusou a tentativa (HTTP '+http[1]+').'+(http[1]==='429'?' Conferir limite ou cota do agente de envio; confirmar contatos manuais antes de decidir nova tentativa.':'');
 const safe={
  'Timeout. Conferir provedor antes de repetir.':'Tempo de resposta excedido; resultado incerto.',
  'Resposta do provedor sem confirmação válida. Conferir antes de repetir.':'Resposta do provedor sem confirmação válida.',
  'O provedor recusou a tentativa registrada pelo Bot.':'Provedor recusou a tentativa registrada pelo Bot.',
  'Resultado incerto no Bot. Conferir o registro antes de repetir.':'Resultado incerto no Bot.',
  'Vínculo de resposta não confirmado; transporte não iniciado.':'Vínculo de resposta não confirmado; transporte não iniciado.',
  'Janela ou escopo de resposta mudou; transporte não iniciado.':'Janela ou escopo de resposta mudou; transporte não iniciado.',
  'A proposta mudou após a revisão. Nenhuma mensagem foi tentada.':'A proposta mudou após a revisão; transporte não iniciado.',
  'Envio pelo Bot ainda não habilitado. Nenhuma mensagem foi tentada.':'Envio pelo Bot ainda não habilitado; transporte não iniciado.',
  'O contexto autorizado mudou ou expirou. Revise antes de tentar novamente.':'Contexto autorizado mudou ou expirou.',
  'Envio não tentado pelo Bot: autorização, prazo ou política precisam de revisão.':'Autorização, prazo ou política precisam de revisão.'
 };
 return Object.prototype.hasOwnProperty.call(safe,detail)?safe[detail]:'Motivo específico não disponível em formato sanitizado';
}
function opsCommunicationExceptions(outbox, proposals, opportunities, now=Date.now()) {
 return outbox.map(row=>{
  const proposal=proposals.find(p=>p.id===row.proposal_id);
  const opportunity=opportunities.find(o=>o.id===row.opportunity_id);
  const revision=Number.isSafeInteger(row.reviewed_revision)&&row.reviewed_revision>0?row.reviewed_revision:null;
  const linked=Boolean(proposal&&opportunity&&proposal.oportunidade_id===opportunity.id);
   const version=!linked||revision===null?'unknown':proposal.is_current===true&&Number(proposal.revision)===revision?'current':'other';
  const delivery=row.delivery_status||row.status;
  const confirmed=['delivered','read'].includes(delivery);
  const paused=row.status==='paused'&&!row.delivery_status&&!row.provider_id&&!row.provider_reference;
   const category=paused?'paused':delivery==='failed'||row.status==='failed'?'failed':delivery==='uncertain'||row.status==='uncertain'?'uncertain':row.status==='sending'?'sending':version==='unknown'?'unlinked':version==='other'?'revision':!confirmed?'receipt':'confirmed';
  const age=Number.isFinite(Date.parse(row.created_at))?Math.max(0,Math.floor((now-Date.parse(row.created_at))/3600000)):null;
  return {row,revision,version,category,age,destination:opsHistoricalDestination(row),diagnostic:opsHistoricalDiagnostic(row),owner:linked?(opportunity.responsavel_email||proposal.responsavel_email||''):'',name:linked?(proposal.cliente_nome||'Proposta'):'Vínculo a conferir',canOpen:linked};
 });
}
function renderOpsCommunicationExceptions(){
 const labels={paused:'Pausado sem tentativa de transporte',uncertain:'Resultado incerto',sending:'Em andamento',failed:'Falha registrada',unlinked:'Vínculo incompleto',revision:'Outra revisão',receipt:'Sem recibo de entrega',confirmed:'Entrega registrada'};
 const actions={paused:'Revisar autorização e contexto; não existe recibo a consultar nesta pausa.',uncertain:'Conferir o identificador no provedor; não repetir o envio.',sending:'Consultar o registro existente; não iniciar outra tentativa.',failed:'Revisar a falha e o destinatário antes de decidir novo contato.',unlinked:'Conferir proposta, revisão e referência original. Não vincular por telefone ou horário.',revision:'Conferir a revisão de origem. Este recibo não comprova a entrega da revisão atual.',receipt:'Consultar o recibo da tentativa original. Ausência de recibo não comprova falha.',confirmed:'Entrega registrada para esta tentativa. Não comprova resposta ou aceite comercial.'};
 const all=opsCommunicationExceptions(eventOps.outbox,state.proposals,state.opportunities),f=eventOps.exceptionFilters||{};
 const select=(key,label,options)=>`<label>${label}<select aria-label="${escapeHtml(label)}" data-ops-exception-filter="${key}">${options.map(([v,t])=>`<option value="${escapeHtml(v)}" ${(f[key]||'all')===v?'selected':''}>${escapeHtml(t)}</option>`).join('')}</select></label>`;
 const rows=all.filter(x=>(!f.channel||f.channel==='all'||x.row.channel===f.channel)&&(!f.category||f.category==='all'||x.category===f.category)&&(!f.version||f.version==='all'||x.version===f.version)&&(!f.age||f.age==='all'||x.age!==null&&x.age>=Number(f.age))&&(!f.owner||f.owner==='all'||(x.owner||'unassigned')===f.owner));
 return `<section aria-label="Central de exceções de comunicação"><h3>Central de exceções de comunicação</h3><p>Leitura dos ${all.length} envios carregados no painel; pode não cobrir todo o histórico. Aceito não significa entregue. Nenhuma ação desta central reenvia mensagens.</p><div class="event-ops-toolbar">${select('channel','Canal',[['all','Todos'],['email','E-mail'],['whatsapp','WhatsApp']])}${select('category','Situação',[['all','Todas'],...Object.entries(labels)])}${select('version','Revisão',[['all','Todas'],['current','Atual'],['other','Outra revisão'],['unknown','Vínculo incompleto']])}${select('age','Idade',[['all','Qualquer idade'],['24','24 horas ou mais'],['168','7 dias ou mais']])}${select('owner','Responsável',[['all','Todos'],['unassigned','Sem responsável'],...[...new Set(all.map(x=>x.owner).filter(Boolean))].sort().map(x=>[x,x])])}</div><p role="status">${rows.length} no filtro · ${all.filter(x=>x.category!=='confirmed').length} exceções no recorte. Atualize o painel para consultar registros novos.</p><div class="event-ops-list">${rows.map(x=>`<article class="event-ops-row" data-communication-state="${x.category}"><span><strong>${escapeHtml(x.name)} · ${escapeHtml(x.row.channel)}</strong><small>${escapeHtml(labels[x.category])} · ${escapeHtml(opsMessageStatus(x.row))}</small><small>Revisão ${x.revision??'não identificada'} · ${x.version==='unknown'?'Vínculo incompleto':x.version==='other'?'Outra revisão':'Revisão atual'} · ${x.age===null?'idade desconhecida':x.age+' h'} · ${escapeHtml(x.owner||'Sem responsável')}</small><small>Envio: ${escapeHtml(x.row.id)} · Referência: ${escapeHtml(x.row.provider_id||'ausente')}</small>${['paused','failed','uncertain'].includes(x.category)?`<small>Destino histórico: ${escapeHtml(x.destination)}</small><small>Diagnóstico: ${escapeHtml(x.diagnostic)}</small>`:''}<small>Última consulta de entrega: ${x.row.delivery_checked_at?escapeHtml(formatSavedAt(x.row.delivery_checked_at)):'não registrada'}</small><p>${escapeHtml(actions[x.category])}</p>${x.canOpen?`<button type="button" class="secondary" data-ops-work="${escapeHtml(x.row.opportunity_id)}">Conferir evento</button>`:''}</span></article>`).join('')||'<p>Nenhum envio neste filtro. Isso não comprova ausência de exceções fora do recorte.</p>'}</div></section>`;
}

// A conferência usa apenas a carteira já carregada. Nenhum contato ou gravação.
function buildReviewQueue(items,ops,proposals,views,planFor,now=new Date()){
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now);
 const tomorrow=new Date(Date.parse(day+'T00:00:00Z')+864e5).toISOString().slice(0,10);
 const rows=[],seen=new Set();
 for(const i of items){
  const id=i.opportunityId;
  if(!id||seen.has(id)||i.isCurrentVersion===false||['cancelado','perdido','realizado','pos_venda','sem_retorno'].includes(i.status))continue;
  seen.add(id);
  const p=i.kind==='proposal'?proposals.find(p=>p.id===i.id&&p.oportunidade_id===id):null;
  const plan=planFor(i),past=!!i.date&&i.date<day,today=i.date===day,critical=today||i.date===tomorrow;
  const paid=i.snapshot?.pagamentoSinal,proof=!!(paid||i.hasSignalProof||i.hasRemainingPayment||i.hasRemainingProof);
  const operation=proof||['confirmado','pagamento_final','planejamento','evento_proximo'].includes(i.status);
  const sentAt=Date.parse(i.sentAt),sent=Number.isFinite(sentAt)&&sentAt<=+now&&!i.isDraft;
  const expired=!!p?.public_token_revoked_at||Date.parse(i.linkExpiresAt)<=+now;
  const viewed=!!p&&sent&&(views||[]).some(v=>v.proposta_id===i.id&&
   [v.created_at,v.last_view_at,v.first_view_at,v.first_viewed_at].some(at=>Date.parse(at)>=sentAt&&Date.parse(at)<=+now));
  const revision=Number(p?.revision);
  const sentRows=p&&Number.isSafeInteger(revision)&&revision>0?ops.outbox.filter(r=>r.proposal_id===i.id&&r.opportunity_id===id&&Number(r.reviewed_revision)===revision):[];
  const delivered=sentRows.some(r=>['delivered','read'].includes(r.delivery_status));
  const evidence=viewed?'Visualização registrada':delivered?'Entrega registrada, sem visualização':sent?'Envio registrado, entrega não comprovada':'Sem envio confirmado';
  const reservation=p&&ops.reservations.find(r=>r.opportunity_id===id&&r.proposal_id===i.id&&r.status==='confirmed');
  const hand=p&&ops.handoffs.find(h=>h.opportunity_id===id&&h.proposal_id===i.id&&h.status==='active');
  const tasks=hand?ops.handoffTasks.filter(t=>t.opportunity_id===id&&Number(t.source_version)===Number(hand.version)):[];
  const pending=tasks.filter(t=>t.status!=='done'||!t.acknowledged_at).length;
  const unassigned=tasks.filter(t=>t.status!=='done'&&!String(t.responsible_name||'').trim()).length;
  const reconcile=!past&&!operation?opsPreviousSendToReconcile(i,proposals,now):null;
  const flags=[];
  if(reconcile)flags.push('V'+reconcile.prior+' consta enviada; V'+reconcile.version+' sem envio registrado');
  if(!i.date)flags.push('Sem data');
  if(plan.overdue)flags.push('Ação vencida');
  if(!plan.due)flags.push('Sem prazo');
  if(!plan.owner)flags.push('Sem responsável comercial');
  if(expired)flags.push('Link vencido ou revogado');
  if(critical)flags.push('Data crítica · hoje ou amanhã');
  if(operation||hand||critical){
   if(!reservation)flags.push('Reserva desta versão não confirmada nos dados carregados');
   if(!hand||!tasks.length)flags.push('Sem checklist ativo desta versão');
   if(hand?.changes_pending)flags.push('Revisão operacional pendente');
   if(pending)flags.push(pending+' tarefas pendentes ou sem ciência');
   if(unassigned)flags.push(unassigned+' tarefas sem responsável nominal');
   if(proof)flags.push(i.auditedSignal?'Sinal auditado no sistema':'Conferir registro financeiro antes de qualquer cobrança');
  }
  const reply=!!i.clientResponse||ops.messages.some(m=>m.opportunity_id===id&&m.direction==='inbound'&&(!i.sentAt||Date.parse(m.occurred_at)>=Date.parse(i.sentAt)));
  const blocked=reply||i.pendingDraftId||i.isDraft||i.dashboardEvidencePending||i.expired||i.possibleDuplicate;
  const action=past?'Conferir desfecho com a equipe, sem encerrar automaticamente':!i.date?'Validar data com a equipe':operation?'Conferir pagamento, reserva, capacidade e responsáveis':critical?'Conferir aceite, sinal, reserva e desfecho com a equipe antes de qualquer contato':reply?'Revisar resposta, versão e histórico':reconcile?'Conferir qual versão foi enviada; registrar somente a versão confirmada':blocked?'Revisar resposta, versão e histórico':expired?'Revisar validade antes de oferecer novo acesso':!sent?'Verificar atendimento inicial':viewed?'Revisar retorno do cliente':'Conferir recebimento pelo canal original';
  const priority=past?4:today?0:critical||operation&&!reservation?1:!i.date?3:plan.overdue?2:3;
  const deadline=past||!i.date?'Na revisão da carteira':today?'Agora':critical||plan.overdue||operation&&!reservation?'Hoje, antes do evento':plan.due?'Até '+new Date(plan.due).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Hoje';
  const draft=!operation&&!critical&&!blocked&&!reconcile&&sent&&!expired&&i.date>day&&plan.overdue&&['proposta_enviada','negociacao'].includes(i.status)?
   (viewed?'Olá! Ficou alguma dúvida sobre a proposta do evento? Posso ajudar a ajustar o formato ou o cardápio.':'Olá! Você conseguiu receber a proposta do evento? Posso ajudar se precisar de alguma informação.'):'';
  rows.push({i,plan,flags,evidence,draft,action,priority,deadline,past,critical,operation:operation||!!hand,expired,viewed,reserved:!!reservation,reconcile:!!reconcile});
 }
 return rows.sort((a,b)=>a.priority-b.priority||String(a.i.date||'').localeCompare(String(b.i.date||'')));
}
function renderReviewQueue(items,mode){
 if(eventOps.loading||eventOps.error||!eventOps.loadedFor||eventOps.loadedFor!==state.session?.user?.id)return '<p role="status">Aguardando dados atualizados desta conta. Use Atualizar se necessário.</p>';
 const all=buildReviewQueue(items,eventOps,state.proposals,state.proposalViews,getTaskPlan);
 const filters={late:['Ações vencidas',x=>x.plan.overdue&&!x.past],reconcile:['Conciliar envio',x=>x.reconcile],operations:['Reservas e operação',x=>(x.operation||x.critical)&&!x.past],links:['Links vencidos',x=>x.expired&&!x.past],missing:['Sem data',x=>!x.i.date],history:['Datas passadas',x=>x.past],active:['Carteira atual',x=>!x.past]};
 const key=mode==='control'?'operations':eventOps.reviewFilter||'late';
 const rows=all.filter(filters[key][1]);
 const esc=v=>escapeHtml(String(v??''));
 return '<section class="review-panel" style="min-width:0;overflow-wrap:anywhere"><h3>Conferência da carteira</h3><p>Somente leitura. Uma oportunidade pode aparecer em mais de um filtro. Nenhum rascunho é enviado.</p><div style="display:flex;gap:8px;flex-wrap:wrap">'+Object.entries(filters).map(([k,[label,f]])=>'<button type="button" style="min-height:44px;white-space:normal" aria-pressed="'+(k===key)+'" class="'+(k===key?'primary':'secondary')+'" data-review-filter="'+k+'">'+label+' · '+all.filter(f).length+'</button>').join('')+'</div><h4>'+filters[key][0]+' · '+rows.length+'</h4>'+
 (rows.length?rows.map(({i,plan,action,flags,deadline,evidence,draft,reserved})=>'<details style="border-top:1px solid #b9c9c8;padding:12px 0"><summary style="display:block;white-space:normal;cursor:pointer"><strong>'+esc(i.date?i.date.split('-').reverse().join('/'):'Sem data')+' · '+esc(i.name)+'</strong><br>'+esc(i.type)+' · '+esc(action)+'</summary><p>'+esc(evidence)+' · '+(reserved?'Reserva confirmada para esta versão':'Verificar agenda')+'</p><p>'+esc(flags.join(' · ')||'Sem alertas adicionais')+'</p><p>Responsável comercial · '+esc(plan.owner||'A definir')+'<br>Prazo sugerido · '+esc(deadline)+'</p>'+
 (draft?'<p><b>Rascunho para revisão</b><br>'+esc(draft)+'</p>':'')+
 '<button type="button" class="secondary" style="min-height:44px;white-space:normal" data-review-open="'+esc(i.opportunityId)+'">Conferir jornada</button></details>').join(''):'<p>Nenhum caso neste filtro.</p>')+'</section>';
}
