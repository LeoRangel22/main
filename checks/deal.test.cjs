const test=require('node:test'),assert=require('node:assert/strict'),d=require('../event-deal');
test('negotiation pauses for reply, respects weekend, event and manual commitments',()=>{
 const i={sentAt:'2026-12-11T15:00Z',date:'2026-12-20'},s={id:'waiting',flags:[]},now=Date.parse(i.sentAt);
 assert.match(d.cadence(i,{},s,now),/14.12.2026/);
 assert.match(d.cadence({...i,date:'2026-12-12'}, {},s,now),/Escalar/);
 assert.match(d.cadence(i,{ultima_resposta_cliente_em:'2026-12-12T12:00Z'},s,now),/pausada/);
 assert.match(d.cadence(i,{metadata:{next_action_source:'manual'}},s,now),/Preserve/);
 const f={elements:Object.fromEntries(['role','channel','seller','action','decisor','decision','objection','agreement'].map(k=>[k,{value:k}]))};
 const a=d.record(f,{},true);assert.equal(d.record(f,a,false).history.length,1);
 for(const key of ['role','channel','objection']) {
   assert.equal(d.complete({...a,[key]:' '}),false);
 }
 f.elements.decisor.value=' ';assert.throws(()=>d.record(f,a,true));
});
test('finance · section 7.7 with and without exclusivity charge, missing and invalid costs',()=>{
 const a={revenue:11000,tax:10,guests:40,food:38,crew:200,extras:0,hourly:3000,hours:3,share:100,hall:60,floor:30,target:50};
 const x=d.margin(a);assert.deepEqual([x.deductions,x.variable,x.contribution,x.percent.toFixed(1),x.displaced,x.incremental],[1100,1720,8180,'74.4',5400,2780]);
 const y=d.margin({...a,revenue:5000});assert.deepEqual([y.contribution,y.incremental,y.band],[2780,-2620,'Exige revisão do gestor']);
 for(const bad of [{food:null},{tax:110},{floor:60},{crew:NaN}])assert.equal(d.margin({...a,...bad}),null);
});
test('editor compares quantities, dates and escaped item names without editing the saved version',()=>{
 const vm=require('node:vm'),src=require('node:fs').readFileSync('event-deal.js','utf8');
 const c={fields:{eventDate:{value:'2027-01-01'},eventTime:{value:'10:00'}},formatMoney:String,getGuestCount:()=>40,getSelectedItems:()=>[{nome:'<novo>'}],escapeHtml:s=>s.replaceAll('<','&lt;')};
 vm.runInNewContext(src,c);
 const previous=Object.freeze({total:500,convidados:25,snapshot:{selectedItems:[{nome:'antigo'}]}});
 const html=c.renderDealComparison(previous,{total:800});
 for(const t of ['25 → 40','500 → 800','antigo','&lt;novo','2027-01-01']) assert.ok(html.includes(t));
 assert.equal(c.renderDealComparison(null,{total:0}),'');
});
test('weekly cohorts deduplicate, exclude tests, require dated win, keep unknown outcomes',()=>{
 const r={id:'a',created:'2026-10-06T15:00Z',won:'2026-11-05T15:00Z',stage:'ganha'};
 const [current,old]=d.cohorts([r,r,{...r,id:'b',reason:'Teste'},{...r,id:'c',stage:'desfecho_a_apurar'},{...r,id:'d',created:'2026-12-13T14:00Z',stage:'enviada'},{...r,id:'e',won:'2026-11-05T15:01Z'}],Date.parse('2026-12-13T22:00Z'));
 assert.equal(current.mature,false);assert.equal(old.mature,true);assert.deepEqual(old.wins,['a']);assert.deepEqual(old.pending,['c']);assert.equal(old.ids.length,3);
});
test('sector review checks version, proof, owner, due and blocks separately',()=>{
 const t={sector:'bar',source_version:2,status:'done',responsible_name:'QA',acknowledged_at:1,acknowledged_by:'a',completed_at:1,completed_by:'a'};
 assert.deepEqual(d.handoff([t],2),[]);
 assert.deepEqual(d.handoff([{...t,source_version:1},{...t,completed_by:null},{...t,responsible_name:''},{...t,status:'blocked'},{...t,status:'open',due_at:'2020-01-01'}],2).map(r=>r.reason),['Revisar versão','Conclusão pendente','Sem responsável','Impedimento','Prazo vencido']);
});
test('forecast excludes past events and avoids estimating without ten dated outcomes',()=>{
 const history=Array.from({length:10},(_,i)=>({id:'q'+i,stage:i<3?'ganha':'perdida',entered:{enviada:'2026-01-05'},won:'2026-01-20',lost:'2026-01-25'}));
 const open={id:'open',stage:'enviada',total:1000,date:'2027-01-01'};
 const now=Date.parse('2026-12-13');
 assert.equal(d.forecast([...history.slice(0,9),open],now).months[0].unrated,1);
 const f=d.forecast([...history,open,open,{...open,id:'old',date:'2025-01-01'}],now);
 assert.equal(f.months.length,1);assert.equal(f.months[0].expected,300);
});
