const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const s=fs.readFileSync(__dirname+'/../event-operations.js','utf8');
const renderer=s.slice(s.indexOf('function renderOpsChannels(){'),s.indexOf('// Scoped receipt operator:'));
function render(flags){const c=vm.createContext({eventOps:{channelHealth:[{provider:'zepto',...flags}]},renderOpsChannelDiagnostics:()=>'',isSuperAdminSession:()=>false,escapeHtml:String,formatSavedAt:String});vm.runInContext(renderer,c);return c.renderOpsChannels();}
test('delivery diagnostic is explicitly scoped to the latest query, not a cumulative total',()=>{
 const flags={enabled:true,account_configured:true,delivery_sync_ready:true};
 const html=render({...flags,delivery_sync_diagnostic:'0 entrega(s) confirmada(s) pelo servidor de destino.'});
 assert.match(html,/Resultado da última consulta: 0 entrega\(s\) confirmada\(s\)/);
 assert.match(render(flags),/Resultado da última consulta: nenhuma consulta registrada/);
});
test('validated OAuth query does not claim scheduling while the channel is disabled',()=>{
 const html=render({enabled:false,account_configured:true,delivery_sync_ready:true});assert.match(html,/Consulta validada · ativação do canal pendente/);assert.doesNotMatch(html,/a cada 5 minutos habilitada/);
});
test('automatic delivery requires every actual gate to be explicitly true',()=>{
 const flags={enabled:true,account_configured:true,delivery_sync_ready:true};assert.match(render(flags),/a cada 5 minutos habilitada/);
 for(const key of Object.keys(flags))for(const bad of [false,undefined,null,'true'])assert.doesNotMatch(render({...flags,[key]:bad}),/a cada 5 minutos habilitada/);
});
