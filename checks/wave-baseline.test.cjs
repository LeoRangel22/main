const test=require('node:test'),assert=require('node:assert/strict');
const perf=require('../event-performance.js');
test('Medições locais sem textos de busca ou identidades',()=>{
  for(const key of ['opening','opening','search','return','private']) perf.measure(key,1,46,390,12);
  assert.deepEqual(perf.samples().map(s=>s.name),['opening','search','return']);
  assert.deepEqual(perf.samples()[0],{name:'opening',durationMs:11,size:46,device:'mobile'});
});
