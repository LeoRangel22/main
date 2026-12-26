/* Pure priority helpers can also be exercised outside the browser. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CommercialPriority=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const rioDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
  function today(now=new Date()) { const parts=rioDate.formatToParts(now);const get=type=>parts.find(p=>p.type===type).value;return `${get('year')}-${get('month')}-${get('day')}`; }
  function validity(item,now=Date.now()) {
    if(item.kind!=='proposal'||item.isDraft||item.publicationStatus==='draft'||item.isCurrentVersion===false||item.auditedSignal||item.approvedException||item.clientResponse||!['proposta_enviada','negociacao'].includes(item.rawStatus||item.status)||(item.date&&item.date<today(new Date(now))))return null;
    const days=Number(String(item.snapshot?.event?.validity||'').match(/^\s*(\d+)\s*(?:dia|day)/i)?.[1]);
    const issued=Date.parse(item.sentAt||item.createdAt||'');
    const commercial=days>0&&Number.isFinite(issued)?issued+days*864e5:Infinity;
    const link=Date.parse(item.linkExpiresAt||'');
    const access=Number.isFinite(link)?link:Infinity;
    const expires=Math.min(commercial,access);
    const left=expires-now;
    if(!Number.isFinite(expires)||left>2*864e5)return null;
    return {commercialExpired:commercial<=now,linkExpired:access<=now,linkOnly:access<commercial && commercial>now,expired:left<=0,expiresAt:new Date(expires).toISOString(),reason:left<=0?'validity_expired':'validity_48h'};
  }
  // Checks the saved version, not the editor's validity text or an unrelated token.
  function renewal(proposal, now=Date.now()) {
    const status=proposal?.status, event=proposal?.snapshot?.event || {};
    if (!proposal || proposal.is_current!==true || !['ready','sent'].includes(proposal.publication_status) ||
      !['proposta_pronta','proposta_enviada','negociacao'].includes(status) || proposal.journey_booked_locked ||
      proposal.snapshot?.amendmentOf || proposal.snapshot?.pagamentoSinal || proposal.snapshot?.pagamentoRestante ||
      ['confirmar','cancelar'].includes(proposal.cliente_resposta || proposal.snapshot?.clienteResposta?.acao) ||
      (proposal.data_evento && proposal.data_evento < today(new Date(now)))) return null;
    const days=Number(String(event.validity||'').match(/^\s*(\d+)\s*(?:dia|day)/i)?.[1]);
    const issued=Date.parse(proposal.sent_at||proposal.created_at||'');
    const commercial=days>0 && Number.isFinite(issued) && issued<=now && issued+days*864e5<=now;
    const link=Boolean(proposal.public_token_revoked_at) || Date.parse(proposal.public_token_expires_at)<=now;
    return {commercial,link,needed:commercial||link};
  }
  function newVersionForSave(proposal,hasChanges,forceDraft,options={},now=Date.now()) {
    return Boolean(hasChanges || forceDraft || (renewal(proposal,now)?.needed && (options.renewValidity||options.markReady||options.forSharing)));
  }
  // A completed touch with a future return is still awaiting the client; do not
  // hide overdue, expired, unknown, or newly received cases.
  function waitingContact(item, opportunity, due, now=Date.now()) {
    if (!item || item.kind!=='proposal' || item.isDraft || item.publicationStatus!=='sent' ||
       item.clientResponse || item.isCurrentVersion===false || item.dashboardEvidencePending ||
       item.channelRecorded===false || !opportunity) return false;
    const sent=Date.parse(item.sentAt||''), contact=Date.parse(opportunity.ultimo_contato_em||''),
      response=Date.parse(opportunity.ultima_resposta_cliente_em||''), next=Date.parse(due||'');
    return Number.isFinite(sent) && Number.isFinite(contact) && contact>=sent && contact<=now &&
      (!Number.isFinite(response)||response<contact) && next>now && (!Number.isFinite(eventStart(item))||next<eventStart(item)) &&
      !validity(item,now)?.expired;
  }
  function eventStart(item) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date || '')) return NaN;
    const time = /^([01]\d|2[0-3]):[0-5]\d/.test(item.time || '') ? item.time.slice(0,5) : '23:59';
    return Date.parse(item.date+'T'+time+':00-03:00');
  }
  function businessMinutes(start, end, {open=9,close=18}={}) {
    if (!Number.isFinite(start) || start >= end) return 0;
    const day=86400000;
    let elapsed=0;
    for(let d=Math.floor((start-10800000)/day)*day+10800000;d<end;d+=day) {
      if ([0,6].includes(new Date(d).getUTCDay())) continue;
      elapsed+=Math.max(0,Math.min(end,d+close*36e5)-Math.max(start,d+open*36e5));
    }
    return elapsed/60000;
  }
  function rank(tasks,{planFor,scheduledFor,trackFor,profile={},salesOnly=false,policy={},now=Date.now()}={}) {
    let result=tasks.map(task=>{
      const plan=planFor(task.item),track=trackFor(task);
      const scheduled=track==='Comercial'?scheduledFor(task.item):null;
      const boost=profile.canManageFinance&&track==='Financeiro'?12:profile.canManageCommercial&&['Comercial','Venda'].includes(track)?6:0;
      const reasons=[task.note];const reasonCodes=[task.reasonCode||(['Comercial','Venda'].includes(track)?'commercial_action':'operation_action')];
      if(plan.overdue){reasons.push('Prazo combinado vencido.');reasonCodes.push('overdue');}
      if(!plan.owner){reasons.push('Ainda sem responsável.');reasonCodes.push('unassigned');}
      if(!plan.due){reasons.push('Próximo contato sem prazo.');reasonCodes.push('unplanned');}
      const {item}=task, start=eventStart(item), due=Date.parse(plan.due);
      const days=(start-now)/864e5;
      const commercial=['Comercial','Venda'].includes(track);
      const conflict=track==='Agenda' && task.priority>=96;
      const invalid= commercial && due>=start;
      const startedToday=commercial&&Number.isFinite(start)&&item.date===today(new Date(now))&&start<=now;
      const pending=item.snapshot?.pagamentoSinal?.validacaoPendente===true || item.hasSignalProof;
      const response=task.incoming || ['alteracao','cancelar'].includes(item.clientResponse);
      const lateLead=item.kind==='request' && !item.firstReplySentAt &&
        businessMinutes(Date.parse(item.createdAt),now,policy)>=(policy.replyMinutes??120);
      const cadence= commercial && Number.isFinite(due) && today(new Date(due))===today(new Date(now));
      const layer=startedToday || invalid || conflict || (commercial && days>=0 && days<=2) ? 1 :
        response ? 2 : lateLead ? 3 :
        pending || (item.clientResponse==='confirmar' && Date.parse(item.snapshot?.event?.signalDeadlineAt)<=now+864e5) ? 4 :
        commercial && days>=0 && days<=15 && ['proposta_enviada','negociacao'].includes(item.status) ? 5 :
        cadence ? 6 : 7;
      const expected=item.contribution!=null && item.probability!=null ? item.contribution*item.probability : Number(item.total)||0;
      const override=(startedToday || invalid && start<=now) ? {title:'Apurar evento iniciado',note:'Confira realização, reserva e sinal antes de qualquer contato.'} :
        invalid ? {title:'Corrigir prazo de retorno',note:'O retorno está marcado no início ou depois do início do evento.'} :
        scheduled&&!task.reasonCode&&!response ? {title:scheduled.label,note:scheduled.note} : {};
      if(invalid||startedToday) reasonCodes.push('after_start');
      return {...task,...override,plan,layer,expected,due:Number.isFinite(due)?due:Infinity,
        opened:layer===6 && item.views24h>=2 ? 1 : 0,reasonCodes,reasons:reasons.filter(Boolean),
        priority:layer===1?110:(scheduled&&!task.reasonCode?10:task.priority+boost)+(plan.overdue?24:0)+(!plan.owner?14:0)};
    });
    if(salesOnly)result=result.filter(task=>['Comercial','Venda'].includes(trackFor(task)));
    result.sort((a,b)=>a.layer-b.layer||b.opened-a.opened||b.expected-a.expected||a.due-b.due||b.priority-a.priority);
    const unique=new Map();
    for(const task of result) {
      const key=task.item.opportunityId || task.item.kind+':'+task.item.id;
      if(!unique.has(key)) unique.set(key,{...task,otherReasons:[]});
      else unique.get(key).otherReasons.push(task.title+' · '+task.note);
    }
    return [...unique.values()];
  }
  return Object.freeze({today,validity,renewal,newVersionForSave,waitingContact,rank,eventStart,businessMinutes});
});

/* Regras comerciais: composição do funil, versões e próximas ações. */
function normalizeRequestStatus(status) {
  const legacy = {
    novo: "lead_recebido",
    rascunho_cliente: "lead_recebido",
    em_cotacao: "lead_recebido",
    analisado: "lead_recebido",
    qualificado: "lead_recebido",
    proposta_gerada: "proposta_enviada",
  };
  return legacy[status] || status || "lead_recebido";
}

function normalizeProposalStatus(status) {
  const legacy = {
    rascunho: "proposta_pronta",
    qualificado: "proposta_pronta",
    aguardando_sinal: "negociacao",
    pronto: "planejamento",
    pre_evento: "evento_proximo",
    evento_hoje_amanha: "evento_proximo",
    realizado: "pos_venda",
  };
  return legacy[status] || status || "proposta_enviada";
}

function getWorkingProposals() {
  const grouped = new Map();
  state.proposals.forEach((proposal) => {
    const key = proposal.oportunidade_id || proposal.id;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(proposal);
  });
  return [...grouped.values()].map((versions) => {
    const byRecentUpdate = (a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0);
    const draft = versions.filter((row) => row.publication_status === "draft").sort(byRecentUpdate)[0];
    const published = versions.filter((row) => row.publication_status !== "draft")
      .sort((a, b) => Number(b.is_current === true) - Number(a.is_current === true) || byRecentUpdate(a, b))[0];
    if (!draft) {
      // A prepared revision is not a first contact if a preceding version was
      // recorded as sent. Preserve the current stage and expose the historical
      // context without claiming any delivery or changing the current revision.
      const currentVersion = Number(published?.versao);
      if (published?.publication_status === "ready" && published.is_current === true &&
          published.oportunidade_id && Number.isSafeInteger(currentVersion) && currentVersion > 1) {
        const previous = versions.filter(row =>
          row.id !== published.id && row.oportunidade_id === published.oportunidade_id &&
          row.publication_status === "sent" && Number.isFinite(Date.parse(row.sent_at)) &&
          Number.isSafeInteger(Number(row.versao)) && Number(row.versao) > 0 && Number(row.versao) < currentVersion
        ).sort((a,b)=>Number(b.versao)-Number(a.versao))[0];
        if (previous) return {...published, previousSentVersion: Number(previous.versao)};
      }
      return published;
    }
    // A working amendment is not the booked agreement. Keep it reachable without
    // moving the confirmed event, agenda, financial totals or operational queue.
    const booked = published && (published.journey_booked_locked ||
      ["confirmado", "pagamento_final", "planejamento", "evento_proximo", "pos_venda"].includes(normalizeProposalStatus(published.status)));
    if (published && (booked || draft.snapshot?.amendmentOf)) {
      return {...published, pendingDraftId: draft.id, pendingDraftVersion: draft.versao};
    }
    const response = published?.cliente_resposta || published?.snapshot?.clienteResposta?.acao;
    const responseAt = published?.cliente_resposta_em || published?.snapshot?.clienteResposta?.registradoEm;
    const responseNeedsAttention = published && ["proposta_enviada", "negociacao"].includes(normalizeProposalStatus(published.status)) && response && (
      ["confirmar", "cancelar"].includes(response) ||
      !responseAt || new Date(responseAt) > new Date(draft.created_at || draft.updated_at || 0)
    );
    // A response to the live version must remain visible while a draft is being prepared.
    return responseNeedsAttention ? { ...published, pendingDraftId: draft.id, pendingDraftVersion: draft.versao } : draft;
  });
}

let commercialOpportunityIndex = null;
let commercialOpportunityRows = null;
function getOpportunityForItem(item) {
  if (commercialOpportunityRows !== state.opportunities || commercialOpportunityIndex?.size !== state.opportunities.length) {
    commercialOpportunityRows = state.opportunities;
    commercialOpportunityIndex = new Map(state.opportunities.map(row => [row.id,row]));
  }
  return commercialOpportunityIndex.get(item?.opportunityId) || null;
}

function isPastEventNeedingOutcome({ status, date, snapshot } = {}) {
  const normalized = status === "lead_recebido" ? "lead_recebido" : normalizeProposalStatus(status);
  if (["cancelado", "pos_venda", "desfecho_pendente"].includes(normalized)) return false;
  if (snapshot?.eventOutcome?.closedAt && snapshot?.eventOutcome?.outcome !== "remarcado") return false;
  return Boolean(/^\d{4}-\d{2}-\d{2}$/.test(String(date || "").slice(0,10)) && String(date).slice(0,10) < CommercialPriority.today());
}

function getPipelineStageForItem(status, date, snapshot = {}) {
  return isPastEventNeedingOutcome({ status, date, snapshot }) ? "desfecho_pendente" : getPipelineStage(status);
}

function getPipelineItems() {
  const receivedAtById = FunnelView.receiptDates({ requests: state.quoteRequests, opportunities: state.opportunities, proposals: state.proposals });
  const workingProposals = getWorkingProposals();
  const linkedRequests = new Set(workingProposals.map((proposal) => proposal.solicitacao_id).filter(Boolean));
  const requestItems = state.quoteRequests
    .filter((request) => !request.proposta_id && !linkedRequests.has(request.id))
    .map((request) => {
      const eventSnapshot = request.snapshot?.evento || {};
      const qualification = request.snapshot?.qualificacao || {};
      const status = normalizeRequestStatus(request.status);
      return {
        kind: "request",
        id: request.id,
        status,
        stage: getPipelineStageForItem(status, request.data_evento || eventSnapshot.data || "", request.snapshot || {}),
        name: request.cliente_nome || "Cliente",
        email: request.cliente_email || request.snapshot?.cliente?.email || "",
        phone: request.cliente_whatsapp || request.snapshot?.cliente?.whatsapp || "",
        company: request.empresa || request.cliente_empresa || request.snapshot?.cliente?.empresa || "",
        type: request.tipo_evento || eventSnapshot.tipo || "Evento",
        date: request.data_evento || eventSnapshot.data || "",
        time: request.horario_evento || eventSnapshot.horario || "",
        guests: request.convidados || eventSnapshot.convidados || 1,
        duration: Number(request.duracao || eventSnapshot.duracao || 1),
        briefingDuration: Object.prototype.hasOwnProperty.call(request, "duracao") ? request.duracao : eventSnapshot.duracao ?? null,
        briefingGuests: Object.prototype.hasOwnProperty.call(request, "convidados") ? request.convidados : eventSnapshot.convidados ?? null,
        total: null,
        createdAt: request.created_at,
        receivedAt: receivedAtById.get(`request:${request.id}`) || "",
        updatedAt: request.updated_at || request.created_at,
        reference: request.snapshot?.referencia || "",
        snapshot: request.snapshot || {},
        finalClient: getFinalClientFromSnapshot(request.snapshot || {}),
        groupName: getGroupNameFromSnapshot(request.snapshot || {}),
        clientType: getLeadSegment(request),
        meta: [getLeadSegment(request), qualification.faixaInvestimento, qualification.origem].filter(Boolean),
        cancelReason: request.snapshot?.cancelamento?.motivo || "",
        captureStatus: request.capture_status || "complete",
        lastFormStep: request.last_form_step || "",
        opportunityId: request.oportunidade_id || "",
        ownerEmail: getOpportunityForItem({ opportunityId: request.oportunidade_id })?.responsavel_email || "",
        firstReplySentAt: getOpportunityForItem({ opportunityId: request.oportunidade_id })?.metadata?.first_reply_sent_at || "",
        eventDate: parseLocalIsoDate(request.data_evento || eventSnapshot.data || ""),
      };
    });

  const proposalItems = workingProposals.map((proposal) => {
    const status = normalizeProposalStatus(proposal.status);
    const snapshot = proposal.snapshot || {};
    const paymentCoverage = getPaymentCoverage(proposal.total || snapshot.totals?.total || 0, snapshot.pagamentoSinal, snapshot.pagamentoRestante);
    const publicResponseProof = proposal.cliente_solicitacao?.comprovante || snapshot.clienteResposta?.comprovante || null;
    return {
      kind: "proposal",
      id: proposal.id,
      rawStatus: proposal.status,
      auditedSignal: proposal.signal_audited === true,
      dashboardEvidencePending: proposal.dashboardEvidencePending === true,
      channelRecorded: proposal.channel_recorded ?? (Array.isArray(snapshot.commercialHistory) && snapshot.commercialHistory.some(e=>
        ["email_envio","whatsapp_envio"].includes(e?.type) || (e?.type==="envio" && /whatsapp|e-?mail|telefone|outro/i.test([e.channel,e.title,e.detail].join(" ")))) ? true : undefined),
      approvedException: proposal.manager_exception === true,
      status,
      stage: getPipelineStageForItem(status, proposal.data_evento || "", snapshot),
      name: proposal.cliente_nome || "Cliente",
      email: proposal.cliente_email || snapshot.client?.email || snapshot.cliente?.email || "",
      phone: proposal.cliente_whatsapp || snapshot.client?.phone || snapshot.cliente?.whatsapp || "",
      company:
        proposal.empresa ||
        proposal.cliente_empresa ||
        snapshot.client?.company ||
        snapshot.cliente?.empresa ||
        "",
      type: proposal.tipo_evento || "Evento",
      date: proposal.data_evento || "",
      time: proposal.horario_evento || "",
      guests: proposal.convidados || 1,
      duration: Number(proposal.duracao || snapshot.event?.duration || 1),
      briefingDuration: Object.prototype.hasOwnProperty.call(proposal, "duracao") ? proposal.duracao : snapshot.event?.duration ?? null,
      briefingGuests: Object.prototype.hasOwnProperty.call(proposal, "convidados") ? proposal.convidados : snapshot.client?.guests ?? null,
      briefingTotal: proposal.total ?? null,
      total: proposal.total || 0,
      privatizationAmount: proposal.privatizacao ?? snapshot.totals?.privatizationAmount ?? snapshot.totals?.privatization?.amount ?? 0,
      createdAt: proposal.created_at,
      receivedAt: receivedAtById.get(`proposal:${proposal.id}`) || "",
      updatedAt: proposal.updated_at || proposal.created_at,
      views24h: proposal.views_24h ?? (state.proposalViews || []).filter(v=>v.proposta_id===proposal.id && Date.parse(v.first_view_at || v.created_at)>=Date.now()-864e5).reduce((n,v)=>n+Number(v.view_count||1),0),
      sentAt: proposal.sent_at || "",
      linkExpiresAt: proposal.public_token_expires_at || "",
      reference: snapshot.referencia || "",
      snapshot,
      opportunityId: proposal.oportunidade_id || "",
      ownerEmail: getOpportunityForItem({ opportunityId: proposal.oportunidade_id })?.responsavel_email || proposal.responsavel_email || "",
      firstReplySentAt: getOpportunityForItem({ opportunityId: proposal.oportunidade_id })?.metadata?.first_reply_sent_at || "",
      version: Number(proposal.versao || 1),
      publicationStatus: proposal.publication_status || "sent",
      isDraft: proposal.publication_status === "draft",
      isCurrentVersion: proposal.is_current !== false,
      pendingDraftId: proposal.pendingDraftId || "",
      pendingDraftVersion: proposal.pendingDraftVersion || null,
      previousSentVersion: proposal.previousSentVersion || null,
      finalClient: getFinalClientFromSnapshot(snapshot),
      groupName: getGroupNameFromSnapshot(snapshot),
      clientType: snapshot.qualificacao?.tipoCliente || "Cliente direto",
      hasSignalProof: Boolean(snapshot.pagamentoSinal?.comprovante?.nome || publicResponseProof?.nome),
      signalProof: snapshot.pagamentoSinal?.comprovante || publicResponseProof,
      hasRemainingPayment: Boolean(snapshot.pagamentoRestante),
      hasRemainingProof: Boolean(snapshot.pagamentoRestante?.comprovante?.nome),
      remainingProof: snapshot.pagamentoRestante?.comprovante || null,
      hasPaymentComplete: paymentCoverage.isFullyPaid,
      isSignalIntegral: paymentCoverage.isSignalIntegral,
      paymentPaidTotal: paymentCoverage.paidTotal,
      paymentRemainingDue: paymentCoverage.remainingDue,
      clientResponse: proposal.cliente_resposta || snapshot.clienteResposta?.acao || "",
      clientMessage: proposal.cliente_mensagem || snapshot.clienteResposta?.mensagem || "",
      clientRequest: proposal.cliente_solicitacao || snapshot.clienteResposta || null,
      clientResponseAt: proposal.cliente_resposta_em || snapshot.clienteResposta?.registradoEm || "",
      meta: [snapshot.qualificacao?.tipoCliente, snapshot.qualificacao?.faixaInvestimento].filter(Boolean),
      cancelReason: snapshot.cancelamento?.motivo || "",
      eventDate: parseLocalIsoDate(proposal.data_evento || ""),
    };
  });

  return [...requestItems, ...proposalItems].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
}

function getActionTasks(items = getPipelineItems()) {
  const today = startOfDay(new Date());
  const next48h = addDays(today, 2);
  const tasks = [];
  items.forEach((item) => {
    const status = getReportStatus(item);
    if (["cancelado","perdido"].includes(status)) return;
    const hours = getHoursSince(item.sentAt || item.updatedAt || item.createdAt);
    const eventDate = parseLocalIsoDate(item.date);
    const base = {
      item,
      meta: `${item.date ? formatDateFromIso(item.date) : "Data a definir"} · ${item.time ? String(item.time).slice(0, 5) : "Horário a definir"} · ${item.guests || 0} pax`,
      sla: getSlaMeta(item),
    };

    if (item.stage === "desfecho_pendente") {
      tasks.push({
        ...base,
        title: "Classificar desfecho do evento",
        note: "A data passou. Confirme o resultado para limpar o funil e alimentar o aprendizado comercial.",
        priority: 64,
        track: "Gestão",
      });
      return;
    }

    if (item.kind==="proposal" && operationStatuses.has(item.status) && !item.auditedSignal && !item.approvedException &&
        !item.snapshot?.pagamentoSinal?.validacaoPendente && item.status!=="pos_venda") {
      tasks.push({...base,title:"Conferir venda",note:"Etapa avançada sem sinal validado. Verifique o extrato e o histórico.",track:"Financeiro",priority:98});
      return;
    }
    const response = getResponseReminder(item);
    if (response) {
      tasks.push({ ...base, ...response, incoming: !item.clientResponse || item.clientResponse !== "confirmar" });
      return;
    }

    if (item.kind === "request" && status === "lead_recebido") {
      const age = getLeadAgeInfo(item);
      tasks.push({
        ...base,
        title: item.firstReplySentAt ? "Montar proposta" : item.captureStatus === "partial" ? "Retomar lead incompleto" : "Responder lead",
        note: item.firstReplySentAt ? "Contato inicial registrado. Prepare a proposta com o briefing." : item.captureStatus === "partial" ? "Cliente deixou contato antes de concluir o formulário." : age?.label || "Novo pedido recebido",
        priority: item.firstReplySentAt ? 30 : age?.level === "critical" ? 100 : age?.level === "danger" ? 86 : age?.level === "warning" ? 68 : 42,
        track: "Comercial",
      });
    }

    if (item.kind === "proposal" && item.isDraft) {
      tasks.push({
        ...base,
        title: "Finalizar nova versão",
        note: "V" + (item.version || "") + " está em rascunho. A versão anterior continua disponível para o cliente até o novo envio.",
        priority: 84,
        track: "Comercial",
      });
    } else if (item.kind === "proposal" && status === "proposta_pronta") {
      tasks.push({
        ...base,
        title: "Enviar proposta pronta",
        note: "O link existe, mas nenhum canal confirmou o envio. Abra a proposta e envie ou registre o envio manual.",
        priority: 88,
        track: "Comercial",
      });
    } else if (item.kind === "proposal" && status === "proposta_enviada") {
      const followUp = getProposalFollowUpInfo(item);
      tasks.push({
        ...base,
        title: followUp ? "Retomar proposta" : "Aguardar retorno do cliente",
        note: followUp?.note || "Contato recente. Acompanhe o prazo combinado antes de retomar.",
        priority: followUp?.level === "critical" ? 90 : followUp?.level === "danger" ? 82 : followUp ? 66 : 20,
        track: item.clientResponse === "confirmar" ? "Venda" : "Comercial",
      });
    }

    if (item.kind === "proposal" && status === "negociacao") {
      const changeDetails = item.clientResponse === "alteracao" ? getClientChangeDetails(item) : null;
      tasks.push({
        ...base,
        title: "Avançar negociação",
        note: changeDetails ? `Cliente pediu alteração: ${changeDetails.summary}` : "Ajuste comercial em andamento.",
        priority: item.clientResponse === "alteracao" ? 74 : 50,
        track: "Comercial",
      });
    }

    if (item.kind === "proposal" && item.snapshot?.pagamentoSinal?.validacaoPendente === true) {
      tasks.push({...base, title: "Validar comprovante do sinal", note: "Comprovante pendente não é recebimento validado. Conferir antes da liberação operacional.", priority: 98, track: "Financeiro"});
    } else if (item.kind === "proposal" && status === "confirmado") {
      if (item.hasPaymentComplete) {
        tasks.push({
          ...base,
          title: "Enviar para planejamento",
          note: "Pagamento completo. Liberar a operação do evento.",
          priority: 62,
          track: "Operação",
        });
      } else {
        tasks.push({
          ...base,
          title: "Cobrar pagamento restante",
          note: `Sinal recebido. Falta registrar ${formatMoney(item.paymentRemainingDue || 0)}.`,
          priority: 72,
          track: "Financeiro",
        });
      }
      if (!item.hasSignalProof) {
        tasks.push({
          ...base,
          title: "Anexar comprovante do sinal",
          note: "Venda confirmada sem comprovante no histórico.",
          priority: 76,
          track: "Financeiro",
        });
      }
    }

    if (item.kind === "proposal" && status === "pagamento_final") {
      if (!item.hasPaymentComplete) {
        tasks.push({
          ...base,
          title: "Registrar pagamento restante",
          note: "Saldo final ainda não registrado.",
          priority: 78,
          track: "Financeiro",
        });
      } else if (!item.hasRemainingProof) {
        tasks.push({
          ...base,
          title: "Anexar comprovante do saldo",
          note: "Pagamento restante registrado sem comprovante.",
          priority: 60,
          track: "Financeiro",
        });
      }
    }

    if (item.kind === "proposal" && ["pagamento_final", "planejamento"].includes(status)) {
      const progress = getChecklistProgress(item.snapshot || {});
      if (progress.done < progress.total) {
        tasks.push({
          ...base,
          title: "Concluir checklist operacional",
          note: `${progress.done}/${progress.total} itens concluídos.`,
          priority: status === "planejamento" ? 58 : 44,
          track: "Operação",
        });
      }
    }

    if (item.kind === "proposal" && isSoldReportItem(item) && eventDate && eventDate >= today && eventDate <= next48h) {
      tasks.push({
        ...base,
        title: "Revisar evento 48h",
        note: "Confirmar detalhes finais antes da execução.",
        priority: 88,
        track: "Operação",
      });
    }
  });

  const scheduleItems = items.filter((item) => {
    if (item.stage === "desfecho_pendente" || !item.date || !item.time || !isAvailabilityRelevantStatus(item.status)) return false;
    return item.kind === "proposal" || item.kind === "request";
  });
  for (let index = 0; index < scheduleItems.length; index += 1) {
    for (let nextIndex = index + 1; nextIndex < scheduleItems.length; nextIndex += 1) {
      const first = scheduleItems[index];
      const second = scheduleItems[nextIndex];
      if (first.opportunityId && first.opportunityId === second.opportunityId) continue;
      if (first.date !== second.date) continue;
      const firstStart = timeToMinutes(String(first.time).slice(0, 5));
      const secondStart = timeToMinutes(String(second.time).slice(0, 5));
      if (firstStart === null || secondStart === null) continue;
      const firstEnd = firstStart + (Number(first.duration) || 2) * 60;
      const secondEnd = secondStart + (Number(second.duration) || 2) * 60;
      if (!rangesOverlap(firstStart, firstEnd, secondStart, secondEnd)) continue;
      const hasSoldConflict = operationStatuses.has(normalizeProposalStatus(first.status)) || operationStatuses.has(normalizeProposalStatus(second.status));
      tasks.push({
        item: first.kind === "proposal" ? first : second,
        title: hasSoldConflict ? "Conflito de agenda" : "Checar disputa de agenda",
        meta: `${formatDateFromIso(first.date)} · ${String(first.time).slice(0, 5)} · ${first.guests || 0} pax`,
        note: `${first.name || "Cliente"} e ${second.name || "Cliente"} no mesmo horário.`,
        priority: hasSoldConflict ? 96 : 64,
        track: "Agenda",
      });
    }
  }

  // Validity is an actionable risk even when a return was scheduled after expiry.
  items.forEach(item=>{
    const risk=CommercialPriority.validity(item);
    if(!risk || item.hasSignalProof || item.snapshot?.pagamentoSinal?.validacaoPendente || item.stage==='desfecho_pendente')return;
    const replacement={item,title:risk.expired?"Revisar validade antes de retomar":"Retomar antes de vencer a validade",note:risk.expired?"A validade terminou. Confira preço, agenda e condições antes de reenviar; não prometa reserva automaticamente.":"A validade termina nas próximas 48 horas. Confira o retorno combinado e priorize uma decisão com o cliente.",priority:risk.expired?86:80,track:"Comercial",reasonCode:risk.reason,meta:`${item.date?formatDateFromIso(item.date):"Data a definir"} · ${item.guests||0} pax`};
    if(risk.linkOnly) {
      replacement.title=risk.expired?"Conferir link expirado":"Conferir acesso à proposta";
      replacement.note="O prazo de acesso ao link é diferente da validade comercial. Confira a versão antes de renovar o acesso.";
    }
    if(tasks.some(t=>t.item.id===item.id && t.incoming))return;
    const index=tasks.findIndex(t=>t.item.id===item.id&&t.track==="Comercial");
    if(index>=0)tasks[index]=replacement;else tasks.push(replacement);
  });
  return CommercialPriority.rank(tasks,{policy:typeof eventOps==="undefined"?{}:eventOps.policy?.response_policy||{},planFor:getTaskPlan,scheduledFor:getScheduledReturnInfo,trackFor:getActionTrack,profile:getTeamProfile(),salesOnly:state.workspaceMode==="sales"});
}

function getTaskPlan(item) {
  const opportunity = getOpportunityForItem(item);
  const owner = opportunity ? opportunity.responsavel_email || "" : item.ownerEmail || "";
  const due = opportunity?.proxima_acao_em || "";
  const dueDate = due ? new Date(due) : null;
  return {
    owner,
    action: opportunity?.proxima_acao || "Definir próximo passo",
    due,
    overdue: Boolean(dueDate && !Number.isNaN(dueDate.getTime()) && dueDate.getTime() < Date.now()),
  };
}


/* Read-only funnel views. Sorting never changes a record's business stage. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = Object.freeze({ ...module.exports, FunnelView: api });
  else root.FunnelView = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
  const sortKeys = ["received", "event", "name"];
  function normalize(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  }
  function validDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    const [, y, m, d] = match;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    return date.toISOString().slice(0, 10) === value ? value : "";
  }
  const receivedDate=new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
  function receivedDay(value) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "";
    const parts = receivedDate.formatToParts(timestamp);
    const part = type => parts.find(p => p.type === type).value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  }
  function dateMatches(date, query) {
    if (!date) return false;
    const [year, month, day] = date.split("-");
    if (/^\d{4}-\d{2}-\d{2}$/.test(query)) return Boolean(validDate(query)) && date === query;
    const match = query.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?$/);
    if (!match) return false;
    const [, d, m, y] = match;
    if (y && !validDate(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`)) return false;
    return Number(d) === Number(day) && Number(m) === Number(month) && (!y || y === year);
  }
  function matches(item, query) {
    const term = normalize(query);
    if (!term) return true;
    const text = normalize([
      item.name, item.company, item.finalClient, item.groupName, item.email, item.phone,
      item.reference, item.type, item.clientType, ...(item.meta || [])
    ].filter(Boolean).join(" "));
    const phone = String(item.phone || "").replace(/\D/g, "");
    const dates = [validDate(item.date), receivedDay(item.receivedAt)].filter(Boolean);
    // Treat an entire formatted phone as one term, rather than separate punctuation fragments.
    if (/^[+()\d\s.-]+$/.test(term) && term.replace(/\D/g, "").length >= 8 && !/^\d{4}-\d{2}-\d{2}$/.test(term) && !/^\d{1,2}-\d{1,2}-\d{4}$/.test(term)) {
      return phone.includes(term.replace(/\D/g, ""));
    }
    return term.split(" ").every(token => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(token) || /^\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{4})?$/.test(token)) {
        return dates.some(date => dateMatches(date, token));
      }
      return text.includes(token) || (/^\d{4,}$/.test(token) && phone.includes(token));
    });
  }
  function receiptDates({ requests = [], opportunities = [], proposals = [] } = {}) {
    const requestDates = new Map();
    const opportunityDates = new Map();
    const result = new Map();
    const time = value => { const n = Date.parse(value || ""); return Number.isFinite(n) ? n : Infinity; };
    const setEarliest = (map, id, value) => { if (id && Number.isFinite(value)) map.set(id, Math.min(map.get(id) ?? Infinity, value)); };
    requests.forEach(row => {
      setEarliest(requestDates, row.id, time(row.created_at));
      setEarliest(opportunityDates, row.oportunidade_id, time(row.created_at));
    });
    opportunities.forEach(row => setEarliest(opportunityDates, row.id, Math.min(time(row.created_at), requestDates.get(row.solicitacao_id) ?? Infinity)));
    proposals.forEach(row => setEarliest(opportunityDates, row.oportunidade_id, Math.min(time(row.created_at), requestDates.get(row.solicitacao_id) ?? Infinity)));
    const add = (kind, row) => {
      const value = Math.min(time(row.created_at), opportunityDates.get(row.oportunidade_id) ?? Infinity,
        requestDates.get(kind === "request" ? row.id : row.solicitacao_id) ?? Infinity);
      if (Number.isFinite(value)) result.set(`${kind}:${row.id}`, new Date(value).toISOString());
    };
    requests.forEach(row => add("request", row));
    proposals.forEach(row => add("proposal", row));
    return result;
  }
  function sort(items, key = "received") {
    const mode = sortKeys.includes(key) ? key : "received";
    const value = item => mode === "event" ? validDate(item.date) : mode === "received" ? Date.parse(item.receivedAt || "") : normalize(item.name);
    return [...items].sort((a, b) => {
      const av = value(a), bv = value(b);
      const missing = v => v === "" || v == null || (typeof v === "number" && !Number.isFinite(v));
      if (missing(av) !== missing(bv)) return missing(av) ? 1 : -1;
      const order = missing(av) ? 0 : mode === "received" ? bv - av : collator.compare(String(av), String(bv));
      return order || collator.compare(normalize(a.name), normalize(b.name)) || String(a.id).localeCompare(String(b.id));
    });
  }
  return Object.freeze({ normalize, matches, receiptDates, sort, sortKeys });
});


// Status is a storage detail. Only server-verified evidence can release a sale.
(function(root, factory) {
  const api=factory();
  if (typeof module==='object' && module.exports)
    module.exports=Object.freeze({...module.exports,CommercialStage:api,normalizeProposalStatus});
  else root.CommercialStage=api;
})(globalThis,function(){
  const ids={entrada:'lead',preparacao:'preparation',enviada:'waiting',negociacao:'negotiating',aprovada:'approved',ganha:'won'};
  const labels={pronta_para_envio:'Pronta para envio',resposta_pendente:'Responder cliente',
    alteracao_pedida:'Alteração pedida',sinal_em_conferencia:'Sinal em conferência',
    a_conferir:'Situação a conferir',link_expirado:'Link expirado',validade_vencida:'Validade comercial vencida',possivel_duplicado:'Possível duplicado'};
  function of(item,conversation=null,now=Date.now()){
    const flags=[];
    const result=(stage,evidence)=>({stage,id:ids[stage],flags,evidence});
    const status=item.rawStatus||item.status;
    if(item.dashboardEvidencePending===true) flags.push('a_conferir');
    if(['cancelado','perdido'].includes(status)) return result('perdida','Encerrada');
    if(status==='sem_retorno') return result(status,'Encerramento confirmado');
    const draft=item.isDraft || item.publicationStatus==='draft';
    if(!draft && item.isCurrentVersion!==false && (item.auditedSignal===true || item.approvedException===true))
      return result('ganha',item.auditedSignal?'Sinal validado pelo Financeiro.':'Exceção aprovada pelo gestor.');
    const today=new Date(now-10800000).toISOString().slice(0,10);
    if(item.stage==='desfecho_pendente'||(item.date && item.date<today)) return result('desfecho_a_apurar','Data passada. Conferir desfecho.');
    if(item.kind==='request') return result('entrada','Atendimento inicial ou preparação da proposta.');
    const sent=Date.parse(item.sentAt), sentOk=sent<=now && item.isCurrentVersion!==false && item.channelRecorded!==false;
    const accepted=Date.parse(item.clientResponseAt);
    const response=item.clientResponse;
    const payment=item.snapshot?.pagamentoSinal;
    const review=['confirmado','pagamento_final','planejamento','evento_proximo','pos_venda','realizado'].includes(status);
    if(review || (conversation?.waiting==='unknown' && response!=='confirmar') || (payment && payment.validacaoPendente!==true)) flags.push('a_conferir');
    if(item.possibleDuplicate) flags.push('possivel_duplicado');
    const priority=typeof module==='object' && module.exports ? module.exports : globalThis.CommercialPriority;
    if(Date.parse(item.linkExpiresAt)<=now) flags.push('link_expirado');
    if(item.expired || priority?.validity?.(item,now)?.commercialExpired) flags.push('validade_vencida');
    if(draft) return result(item.version>1?'negociacao':'preparacao','Rascunho sem aceite desta versão.');
    if(payment?.validacaoPendente===true || item.hasSignalProof) flags.push('sinal_em_conferencia');
    if(response==='confirmar' && accepted<=now && (!Number.isFinite(sent)||accepted>=sent) && item.isCurrentVersion!==false)
      return result('aprovada','Aceite datado desta versão. Aprovação ainda não é sinal recebido nem reserva confirmada.');
    if(!flags.includes('a_conferir') && (response==='confirmar'||flags.includes('sinal_em_conferencia'))) flags.push('a_conferir');
    if(response==='alteracao') flags.push('alteracao_pedida');
    if((response && !['alteracao','confirmar'].includes(response)) ||
      (conversation?.waiting==='team' && (!sentOk || Date.parse(conversation.message?.occurred_at)>=sent))) flags.push('resposta_pendente');
    const history=item.snapshot?.commercialHistory;
    const last=Array.isArray(history) && history.find(e=>['etapa','envio','email_envio','whatsapp_envio'].includes(e?.type));
    const moved=status==='negociacao' && last?.type==='etapa' && (last.toStatus?last.toStatus==='negociacao':/→\s*Em negociação\.?$/i.test(last.detail||'')) &&
      Date.parse(last.at)<=now && (!sentOk || Date.parse(last.at)>=sent);
    if(moved || flags.includes('alteracao_pedida') || flags.includes('resposta_pendente') || item.pendingDraftId&&!review)
      return result('negociacao','Negociação em curso. Registre o próximo contato.');
    if(sentOk) return result('enviada','Envio registrado. Entrega e leitura não comprovadas pelo envio.');
    if(!['rascunho','qualificado'].includes(status) && (status==='proposta_pronta'||item.publicationStatus==='ready'))
      flags.push('pronta_para_envio');
    else if(!flags.includes('a_conferir')) flags.push('a_conferir');
    return result('preparacao','Sem envio comprovado da versão vigente.');
  }
  return Object.freeze({of,labels});
});
