/* Internal commercial tools. No delivery or mutation side effects. */
const EventDeal = (() => {
  function cadence(item,row,stage,now=Date.now()) {
    if (!['waiting','negotiating'].includes(stage?.id)) return '';
    if (item.clientResponse || stage.flags.includes('resposta_pendente') ||
        Date.parse(row?.ultima_resposta_cliente_em)>=Date.parse(item.sentAt))
      return 'Cadência pausada. Confira a resposta e o combinado com o cliente.';
    if (stage.flags.some(f=>['a_conferir','sinal_em_conferencia'].includes(f))) return 'Confira as evidências antes de retomar.';
    if (row?.metadata?.next_action_source==='manual') return 'Preserve o prazo combinado ou documente a alteração.';
    const sent=Date.parse(item.sentAt);
    if (!Number.isFinite(sent)) return 'Confira a data do envio antes de planejar.';
    const start=Date.parse(item.date+'T'+(item.time||'23:59').slice(0,5)+':00-03:00');
    const last=Math.max(sent,Date.parse(row?.ultimo_contato_em)||0);
    for (const n of [1,3,7,14]) {
      let due=sent+n*864e5;
      while ([0,6].includes(new Date(due-10800000).getUTCDay())) due+=864e5;
      if (due<=last) continue;
      if (Math.max(now,due)>=start) return 'Escalar agora. O retorno ultrapassa o início do evento.';
      if (now>=sent+14*864e5) break;
      const label=['Confirmar recebimento','Checar dúvidas','Rever alternativas','Revisar validade'][[1,3,7,14].indexOf(n)];
      return 'D+'+n+' · '+label+' · '+(due<=now?'pendente':new Date(due).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}));
    }
    return 'Revisar validade e histórico antes de propor encerramento.';
  }
  function complete(deal) {
    return ['seller','decisor','role','decision','channel','objection'].every(key=>typeof deal?.[key]==='string' && deal[key].trim());
  }
  function record(form,prior,contact,now=new Date()) {
    const read=name=>form.elements[name].value.trim();
    const data={role:read('role'),channel:read('channel'),decisor:read('decisor'),decision:read('decision'),objection:read('objection'),agreement:read('agreement'),seller:read('seller')};
    if (!complete(data) || !read('action')) throw Error('Preencha a ficha de negociação e o próximo passo.');
    if (contact && !data.agreement) throw Error('Registre o resultado do contato.');
    const history=Array.isArray(prior?.history)?prior.history:[];
    return {...prior,...data,history:contact?[...history,{at:now.toISOString(),seller:data.seller,channel:data.channel,note:data.agreement}]:history};
  }
  function margin(data) {
    const keys=['revenue','tax','guests','food','crew','extras','hourly','hours','share','hall','floor','target'];
    if(keys.some(k=>typeof data[k]!=='number'||!Number.isFinite(data[k])||data[k]<0) ||
       ['tax','share','hall','target'].some(k=>data[k]>100)||data.floor>data.target||!data.revenue||!Number.isInteger(data.guests)||!data.guests) return null;
    const round=n=>Math.round((n+Number.EPSILON)*100)/100;
    const deductions=round(data.revenue*data.tax/100);
    const variable=round(data.food*data.guests+data.crew+data.extras);
    const contribution=round(data.revenue-variable-deductions);
    const displaced=round(data.hourly*data.hours*data.share*data.hall/10000);
    const incremental=round(contribution-displaced);
    const percent=100*contribution/data.revenue;
    const band=incremental<0||percent<data.floor?'Exige revisão do gestor':percent<data.target?'Abaixo da meta':'Dentro da meta';
    return {deductions,variable,contribution,displaced,incremental,percent,band};
  }
  // Weeks begin Monday in Rio. Only complete observation windows get a rate.
  function cohorts(rows,now=Date.now()) {
    const day=864e5,groups=new Map(),seen=new Set();
    for(const row of rows) {
      if (!row.id || seen.has(row.id) || /\b(teste[s]?|duplicad[ao]s?)\b/i.test(row.reason||'')) continue;
      const t=Date.parse(row.created);
      if(!Number.isFinite(t)||t>now)continue;
      seen.add(row.id);
      const local=new Date(t-10800000);
      const monday=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()-(local.getUTCDay()+6)%7);
      const key=new Date(monday).toISOString().slice(0,10);
      const group=groups.get(key)||{week:key,ids:[],wins:[],pending:[],mature:now>=monday+37*day+10800000};
      group.ids.push(row.id);
      const won=Date.parse(row.won);
      if(row.stage==='ganha' && won>=t && won<=Math.min(now,t+30*day)) group.wins.push(row.id);
      if(row.stage==='desfecho_a_apurar'||(row.stage==='ganha'&&!(won>=t&&won<=now)))group.pending.push(row.id);
      groups.set(key,group);
    }
    return [...groups.values()].sort((a,b)=>b.week.localeCompare(a.week));
  }
  function handoff(tasks,version,now=Date.now()) {
    const severity=t=>{
      if(!version || Number(t.source_version)!==Number(version)) return 'Revisar versão';
      if(!t.responsible_name?.trim()) return 'Sem responsável';
      if(t.status==='blocked') return 'Impedimento';
      if(t.status==='done' && t.acknowledged_at && t.acknowledged_by && t.completed_at && t.completed_by) return '';
      if(Date.parse(t.due_at)<now) return 'Prazo vencido';
      if(!t.acknowledged_at||!t.acknowledged_by)return 'Aguardando ciência';
      return 'Conclusão pendente';
    };
    return tasks.map(t=>({sector:t.sector,reason:severity(t)})).filter(r=>r.reason);
  }
  function forecast(rows,now=Date.now()) {
    const stages=['enviada','negociacao','aprovada'];
    const samples=new Map(stages.map(key=>[key,{wins:0,total:0}]));
    const months=new Map(),seen=new Set();
    const today=new Date(now-10800000).toISOString().slice(0,10);
    const unique=rows.filter(r=>r.id && !seen.has(r.id) && seen.add(r.id) && !/\b(teste[s]?|duplicad[ao]s?)\b/i.test(r.reason||''));
    for(const r of unique) {
      if(!['ganha','perdida','sem_retorno'].includes(r.stage))continue;
      const end=Date.parse(r.stage==='ganha'?r.won:r.lost);
      if(!Number.isFinite(end)||end>now)continue;
      for(const key of stages){
        const t=Date.parse(r.entered?.[key]);
        if(!Number.isFinite(t)||t>end||t>now-30*864e5)continue;
        const s=samples.get(key);s.total++;if(r.stage==='ganha'&&end<=t+30*864e5)s.wins++;
      }
    }
    for(const r of unique) {
      if(!samples.has(r.stage)||r.date && r.date<today || r.started) continue;
      const key=r.date?.slice(0,7)||'Sem data';
      const m=months.get(key)||{key,amount:0,expected:0,unrated:0,ids:[]};
      const s=samples.get(r.stage);
      m.ids.push(r.id);
      m.amount+=Number(r.total)||0;
      if(s.total<10 || !(r.total>0))m.unrated++;
      else m.expected+=Number(r.total)*s.wins/s.total;
      months.set(key,m);
    }
    return {months:[...months.values()].sort((a,b)=>a.key.localeCompare(b.key)),samples};
  }
  return {complete,cadence,record,margin,cohorts,handoff,forecast};
})();
if(typeof module==='object') module.exports=EventDeal;

function openMarginStudy(saved=null) {
  if(!isFinanceSession())return;
  const dialog=document.createElement('dialog');
  dialog.className='action-plan-dialog';
  const totals=getQuoteTotals();
  const revenue=Math.round((saved?Number(saved.total)-Number(saved.taxa_servico):totals.total-totals.serviceFee)*100)/100;
  const guests=saved?Number(saved.convidados):getGuestCount();
  const client=state.supabase,actor=state.session?.user?.id;
  const current=()=>dialog.open && state.supabase===client && state.session?.user?.id===actor && isFinanceSession();
  const labels={tax:'Deduções (%)',food:'Insumos por pessoa (R$)',crew:'Equipe total (R$)',extras:'Outros custos (R$)',hourly:'Salão por hora (R$)',hours:'Horas ocupadas',share:'Fração ocupada (%)',hall:'Margem do salão (%)',floor:'Piso (%)',target:'Meta (%)'};
  dialog.innerHTML=`<form method="dialog" class="action-plan-form">
    <h2>Margem do evento</h2><p>${guests} pessoas · ${escapeHtml(formatMoney(revenue))} sem serviço. ${saved?'Proposta salva · revisão '+Number(saved.revision)+'. Alterações ainda no editor não entram.':'Simulação privada e temporária.'} A alçada de envio permanece vigente.</p>
    <div class="deal-grid">${Object.entries(labels).map(([name,label])=>`<label>${label}<input name="${name}" type="number" min="0" step="0.01" required ${label.includes('%')?'max="100"':''}></label>`).join('')}</div>
    <output aria-live="polite"></output>
    ${saved?'<button type="button" disabled class="primary" data-save-study>Registrar parecer definitivo desta revisão</button><small role="status"></small>':''}<button class="secondary" formnovalidate>Fechar</button></form>`;
  const form=dialog.querySelector('form');
  const update=()=>{
    const inputs=Object.fromEntries(Object.keys(labels).map(k=>[k,form.elements[k].valueAsNumber]));
    const result=EventDeal.margin({...inputs,revenue,guests});
    form.querySelector('output').textContent=result ?
      `${result.band} · Contribuição ${formatMoney(result.contribution)} (${result.percent.toFixed(1)}%) · Margem deslocada ${formatMoney(result.displaced)} · Resultado incremental ${formatMoney(result.incremental)}`
      : 'Confira valores, piso e meta. Use zero apenas quando o custo for conhecido.';
  };
  dialog.addEventListener('input',update);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);update();dialog.showModal();
  if(!saved)return;
  const button=form.querySelector('[data-save-study]'),status=form.querySelector('[role=status]');
  const request=async assumptions=>{
    button.disabled=true;
    status.textContent='Consultando a versão salva…';
    try {
      const {data,error}=await client.rpc('event_quote_margin',{target_proposal:saved.id,expected_revision:saved.revision,assumptions});
      if(!current()){dialog.close();return;}
      if(error || !data)throw Error();
      if(data.assumptions){
        for(const key of Object.keys(labels)){
          form.elements[key].value=data.assumptions[key];
          form.elements[key].readOnly=true;
        }
        update();
        button.hidden=true;
        status.textContent='Parecer registrado · '+formatSavedAt(data.reviewed_at)+' · '+data.band;
      } else {
        status.textContent='Preencha todos os custos e revise antes de registrar. O parecer desta revisão não poderá ser substituído.';
        button.disabled=false;
      }
    }catch{
      if(current())status.textContent='Parecer indisponível ou gravação incerta. Feche e consulte novamente antes de registrar.';
    }
  };
  button.onclick=()=>{
    if(!current()||!form.reportValidity())return;
    const inputs=Object.fromEntries(Object.keys(labels).map(k=>[k,form.elements[k].valueAsNumber]));
    if(!EventDeal.margin({...inputs,revenue,guests}))return;
    request(inputs);
  };
  request(null);
}
if(typeof document!=='undefined') document.addEventListener('click',e=>{
  if(e.target.closest('[data-margin-study]')) openMarginStudy();
  const trigger=e.target.closest('[data-saved-study]');
  if(!trigger)return;
  const saved=getActiveProposal();
  if(!saved || saved.id!==trigger.dataset.savedStudy || !saved.revision || QA_MODE)return;
  if(isFinanceSession())return openMarginStudy(saved);
  const client=state.supabase, actor=state.session?.user?.id;
  trigger.disabled=true;
  Promise.resolve(client.rpc('event_quote_margin',{target_proposal:saved.id,expected_revision:saved.revision,assumptions:null}))
    .then(({data,error})=>{
      if(!trigger.isConnected || state.supabase!==client || state.session?.user?.id!==actor)return;
      trigger.textContent=error||!data?'Parecer indisponível':'Revisão '+Number(saved.revision)+' · '+data.band;
    }).catch(()=>{trigger.textContent='Consulte novamente';}).finally(()=>{trigger.disabled=false;});
});
function renderDealComparison(previous,totals) {
  if (!previous || !getSelectedItems().length) return "";
  const rows=[
    ["Data",previous.data_evento,fields.eventDate.value],
    ["Horário",String(previous.horario_evento||"").slice(0,5),fields.eventTime.value],
    ["Pessoas",previous.convidados,getGuestCount()],
    ["Total",formatMoney(previous.total),formatMoney(totals.total)]
  ].filter(([,a,b])=>String(a||"")!==String(b||""));
  const oldItems=new Set((previous.snapshot?.selectedItems||[]).map(i=>i.nome||i.name).filter(Boolean));
  const newItems=new Set(getSelectedItems().map(i=>i.nome||i.name).filter(Boolean));
  for(const name of oldItems) if(!newItems.has(name)) rows.push(["Removido",name,"—"]);
  for(const name of newItems) if(!oldItems.has(name)) rows.push(["Adicionado","—",name]);
  if(!rows.length)return "";
  return `<details class="ec-panel"><summary>Comparar com a versão carregada · ${rows.length} mudanças</summary>
    <ul>${rows.map(([key,a,b])=>`<li><b>${escapeHtml(key)}</b> ${escapeHtml(String(a||"—"))} → ${escapeHtml(String(b||"—"))}</li>`).join("")}</ul></details>`;
}

function renderEventCohorts(items) {
  const opportunities=new Map(state.opportunities.map(row=>[row.id,row]));
  const cohorts=EventDeal.cohorts(getSalesFunnelItems(items).map(item=>{
    const row=opportunities.get(item.opportunityId);
    return {id:row?.id,created:row?.created_at,won:row?.ganho_em,reason:row?.motivo_perda,stage:CommercialStage.of(item).stage};
  }));
  return `<details class="ec-panel"><summary>Conversão em 30 dias por semana de entrada</summary>
    <p>Somente oportunidades vinculadas e carregadas. Exclui testes e duplicidades identificados no motivo da perda. Sem conclusão enquanto houver desfechos a apurar.</p>
    ${cohorts.map(c=>`<details><summary>${escapeHtml(formatDateFromIso(c.week))} · ${c.ids.length} entradas · ${!c.mature?'Em maturação':c.pending.length?c.pending.length+' a apurar':Math.round(100*c.wins.length/c.ids.length)+'% de ganho em 30 dias'}</summary>
    <ul>${c.ids.map(id=>`<li>${escapeHtml(id)} · ${c.wins.includes(id)?'Ganho em 30 dias':c.pending.includes(id)?'A apurar':'Sem ganho comprovado na janela'}</li>`).join('')}</ul></details>`).join('')||'Sem entradas vinculadas.'}</details>`;
}

function renderSectorReview(data) {
  const issues=EventDeal.handoff(data.tasks,data.handoff?.version);
  if(!issues.length)return '';
  return `<details class="ec-panel" open><summary>${issues.length} tarefas para revisar por setor</summary><ul>${issues.map(i=>`<li>${escapeHtml(operationalSectorLabel(i.sector))} · ${escapeHtml(i.reason)}</li>`).join('')}</ul><small>A revisão não libera a execução.</small></details>`;
}

function renderEventForecast(items) {
  const opportunities=new Map(state.opportunities.map(row=>[row.id,row]));
  const data=EventDeal.forecast(getSalesFunnelItems(items).map(i=>{
    const row=opportunities.get(i.opportunityId);
    const moves=Array.isArray(i.snapshot?.commercialHistory)?i.snapshot.commercialHistory:[];
    const negotiation=moves.filter(e=>e?.type==='etapa' && e.toStatus==='negociacao' && Date.parse(e.at)>=Date.parse(i.sentAt)).map(e=>e.at).sort()[0];
    return {id:row?.id,reason:row?.motivo_perda,stage:getSalesFunnelStateForItem(i)?.stage||CommercialStage.of(i).stage,
      won:row?.ganho_em,lost:row?.perdido_em,date:i.date,total:i.total,started:CommercialPriority.eventStart(i)<=Date.now(),
      entered:{enviada:i.sentAt,negociacao:negotiation,aprovada:i.clientResponse==='confirmar'?i.clientResponseAt:null}};
  }));
  return `<details class="ec-panel"><summary>Projeção por mês do evento</summary>
   <p>Propostas enviadas, em negociação e aprovadas. Estimativa baseada em ganhos em até 30 dias entre casos encerrados com datas verificáveis. Mínimo de 10 exemplos por etapa. Amostra sujeita a viés de encerramento.</p>
   <p>${[...data.samples].map(([key,s])=>escapeHtml(key)+' · '+s.wins+'/'+s.total).join(' | ')}</p>
   ${data.months.map(m=>`<details><summary>${escapeHtml(m.key)} · ${formatMoney(m.amount)} em aberto · ${m.unrated?m.unrated+' sem base para projeção':'estimativa '+formatMoney(m.expected)}</summary><ul>${m.ids.map(id=>`<li>${escapeHtml(id)}</li>`).join('')}</ul></details>`).join('')||'Sem propostas abertas neste recorte.'}</details>`;
}
