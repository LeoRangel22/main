const test=require('node:test'),assert=require('node:assert/strict');
const {rank,businessMinutes}=require('../commercial-rules.js');
const now=Date.parse('2026-12-11T13:00Z');
const options={now,planFor:i=>({due:i.due}),scheduledFor:()=>null,trackFor:()=> 'Comercial'};
test('Fila completa, prazo impossível, duplicatas e estabilidade',()=>{
 const tasks=Array.from({length:12},(_,i)=>({item:{id:12-i,opportunityId:String(i)},priority:50}));
 Object.assign(tasks[9].item,{date:'2026-12-30',time:'12:00',due:'2026-12-30T15:01Z'});
 const result=rank([...tasks,tasks[0]],options);
 assert.equal(result.length,12);assert.equal(result[0].layer,1);
 assert.equal(result[1].item.id,12);assert.equal(result[1].otherReasons.length,1);
 assert.equal(businessMinutes(Date.parse('2026-12-11T20:00Z'),Date.parse('2026-12-14T13:00Z')),120);
});
