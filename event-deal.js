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
  function record(form,prior,contact,now=new Date()) {
    const read=name=>form.elements[name].value.trim();
    const data={decisor:read('decisor'),decision:read('decision'),objection:read('objection'),agreement:read('agreement'),seller:read('seller')};
    if (!data.decisor || !data.seller || !data.decision || !read('action')) throw Error('Informe vendedor, decisor, data de decisão e próximo passo.');
    if (contact && !data.agreement) throw Error('Registre o resultado do contato.');
    const history=Array.isArray(prior?.history)?prior.history:[];
    return {...data,history:contact?[...history,{at:now.toISOString(),seller:data.seller,note:data.agreement}]:history};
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
  return {cadence,record,margin,cohorts,handoff};
})();
if(typeof module==='object') module.exports=EventDeal;

function openMarginStudy() {
  if(!isFinanceSession())return;
  const dialog=document.createElement('dialog');
  dialog.className='action-plan-dialog';
  const totals=getQuoteTotals();
  const revenue=Math.round((totals.total-totals.serviceFee)*100)/100;
  const labels={tax:'Deduções (%)',food:'Insumos por pessoa (R$)',crew:'Equipe total (R$)',extras:'Outros custos (R$)',hourly:'Salão por hora (R$)',hours:'Horas ocupadas',share:'Fração ocupada (%)',hall:'Margem do salão (%)',floor:'Piso (%)',target:'Meta (%)'};
  dialog.innerHTML=`<form method="dialog" class="action-plan-form">
    <h2>Margem do evento</h2><p>${getGuestCount()} pessoas · ${escapeHtml(formatMoney(revenue))} sem serviço. Simulação privada e temporária. A alçada de envio permanece vigente.</p>
    <div class="deal-grid">${Object.entries(labels).map(([name,label])=>`<label>${label}<input name="${name}" type="number" min="0" step="0.01" required ${label.includes('%')?'max="100"':''}></label>`).join('')}</div>
    <output aria-live="polite"></output><button class="secondary" formnovalidate>Fechar</button></form>`;
  const form=dialog.querySelector('form');
  const update=()=>{
    const inputs=Object.fromEntries(Object.keys(labels).map(k=>[k,form.elements[k].valueAsNumber]));
    const result=EventDeal.margin({...inputs,revenue,guests:getGuestCount()});
    form.querySelector('output').textContent=result ?
      `${result.band} · Contribuição ${formatMoney(result.contribution)} (${result.percent.toFixed(1)}%) · Margem deslocada ${formatMoney(result.displaced)} · Resultado incremental ${formatMoney(result.incremental)}`
      : 'Confira valores, piso e meta. Use zero apenas quando o custo for conhecido.';
  };
  dialog.addEventListener('input',update);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);update();dialog.showModal();
}
if(typeof document!=='undefined') document.addEventListener('click',e=>{
  if(e.target.closest('[data-margin-study]')) openMarginStudy();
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
