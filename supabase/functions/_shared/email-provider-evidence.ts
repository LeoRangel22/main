// Provider metadata only. Request IDs, log references and RFC Message-IDs stay distinct.
const EMAIL_RECEIPT_UUID=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const emailOpaqueId=(v:any)=>typeof v==='string'&&v.length>0&&v.length<=500&&v===v.trim()&&!/[\x00-\x20\x7f]/.test(v);
export async function emailProviderJson(response:Response,maxBytes=1048576):Promise<any>{
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>1048576)throw Error('provider_payload_invalid');
 const length=Number(response.headers?.get('content-length'));
 if(Number.isFinite(length)&&length>maxBytes){try{await response.body?.cancel();}catch{}throw Error('provider_payload_large');}
 if(!response.body||typeof response.body.getReader!=='function')throw Error('provider_payload_invalid');
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let text='',size=0;
 try{
  for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;
   if(size>maxBytes)throw Error('provider_payload_large');text+=decoder.decode(part.value,{stream:true});
  }
  text+=decoder.decode();return JSON.parse(text);
 }catch(error){try{await reader.cancel();}catch{}throw Error(error instanceof Error&&error.message==='provider_payload_large'?'provider_payload_large':'provider_payload_invalid');}
 finally{reader.releaseLock();}
}
export function zeptoAcceptedRequestId(value:any):string|null{
 if(!value||typeof value!=='object'||Array.isArray(value)||value.message!=='OK'||
  Object.hasOwn(value,'error')||Object.hasOwn(value,'error_code')||
  value.status!=null&&value.status!=='success'||value.object!=null&&value.object!=='email'||
  !Array.isArray(value.data)||value.data.length!==1||!emailOpaqueId(value.request_id))return null;
 const result=value.data[0];
 if(!result||typeof result!=='object'||Array.isArray(result)||Object.hasOwn(result,'error')||Object.hasOwn(result,'error_code')||
  !['EM_101','EM_104'].includes(result.code))return null;
 return value.request_id;
}
export function emailDeliveryPin(row:any){
 if(!row||!EMAIL_RECEIPT_UUID.test(row.id)||!EMAIL_RECEIPT_UUID.test(row.proposal_id)||
  !Number.isSafeInteger(row.reviewed_revision)||row.reviewed_revision<1||
  !Number.isSafeInteger(row.attempts)||row.attempts<1||row.attempts>2147483647||
  row.channel!=='email'||row.status!=='accepted'||!emailOpaqueId(row.provider_id)||
  typeof row.destination!=='string'||row.destination.length>254||row.destination!==row.destination.toLowerCase()||
  !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(row.destination))throw Error('delivery_pin_invalid');
 return{id:row.id,proposal_id:row.proposal_id,reviewed_revision:row.reviewed_revision,attempts:row.attempts,provider_id:row.provider_id,destination:row.destination};
}
export function emailLogEvidence(payload:any,pin:ReturnType<typeof emailDeliveryPin>,agent:string){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.status!=='success'||
  Object.hasOwn(payload,'error')||Object.hasOwn(payload,'error_code'))throw Error('delivery_payload_invalid');
 if(payload.data&&!Array.isArray(payload.data)&&Array.isArray(payload.data.logs)){
  if(payload.data.logs.length>25||Object.hasOwn(payload.data,'error')||Object.hasOwn(payload.data,'error_code'))throw Error('delivery_payload_invalid');
  const exact=payload.data.logs.filter((r:any)=>emailNestedMatch(r,pin,agent));
  if(exact.length>1)throw Error('delivery_evidence_ambiguous');
  if(!exact.length)return null;
  const row=exact[0];emailNestedCorrelation(row,pin);
  if(!emailOpaqueId(row.email_info.email_reference))throw Error('delivery_payload_invalid');
  // List results omit recipient delivery details. Never infer delivery from processed/opened.
  return{delivered:false,reference:row.email_info.email_reference,needsDetail:true};
 }
 if(!Array.isArray(payload.data)||payload.data.length>100)throw Error('delivery_payload_invalid');
 const exact=payload.data.filter((r:any)=>r&&typeof r==='object'&&r.request_id===pin.provider_id&&r.mailagent_key===agent&&
  typeof r.to==='string'&&r.to.trim().toLowerCase()===pin.destination);
 if(exact.length>1)throw Error('delivery_evidence_ambiguous');
 if(exact.length===0)return null;
 const log=exact[0];
 if(Object.hasOwn(log,'client_reference')&&log.client_reference!=='EV:'+pin.id+':'+pin.attempts)throw Error('delivery_correlation_invalid');
 if(typeof log.status!=='string'||!log.status||log.status.length>100||Object.hasOwn(log,'error')||Object.hasOwn(log,'error_code')||
  log.email_reference!=null&&!emailOpaqueId(log.email_reference))throw Error('delivery_payload_invalid');
 return{delivered:log.status==='delivered',reference:log.email_reference||null};
}
function emailNestedMatch(row:any,pin:ReturnType<typeof emailDeliveryPin>,agent:string){
 const info=row?.email_info;
 // CPaaS returns a qualified key. Bind its account prefix to this exact request,
 // in addition to the configured agent's short key; never accept an arbitrary suffix.
 const prefix=/^([a-z0-9]+\.[a-z0-9]+)\.m1\.[a-z0-9.-]+$/.exec(pin.provider_id)?.[1];
 const agentMatches=info?.mailagent_key===agent||(/^[a-f0-9]{16}$/.test(agent)&&prefix&&info?.mailagent_key===prefix+'.'+agent);
 return row&&row.request_id===pin.provider_id&&agentMatches&&Array.isArray(info.to)&&
  info.to.some((r:any)=>typeof r?.address==='string'&&r.address.trim().toLowerCase()===pin.destination);
}
function emailNestedCorrelation(row:any,pin:ReturnType<typeof emailDeliveryPin>){
 for(const value of [row,row.email_info]){
  if(Object.hasOwn(value,'error')||Object.hasOwn(value,'error_code'))throw Error('delivery_payload_invalid');
  if(Object.hasOwn(value,'client_reference')&&value.client_reference!=='EV:'+pin.id+':'+pin.attempts)throw Error('delivery_correlation_invalid');
 }
}
// Diagnostic schema only: fixed field names, types, counts, normalized timestamps
// and recipient equality. Never retain provider text, addresses, tokens or IDs.
export function emailHistoryDiagnostic(details:any,destination:string){
 const allowed=new Set(['delivery','softbounce','soft_bounce','hardbounce','hard_bounce','bounce','bounces','deferred','processed','opened','opens','clicks','recipient','delivery_time','bounce_time','bounced_time','time','timestamp','reason','message','error','error_code','smtp_response','smtp_code','status','code','address','email','attempts','retry_time']);
 const times=new Set(['delivery_time','bounce_time','bounced_time','time','timestamp','retry_time']);
 let remaining=80;
 const shape=(value:any,key='',depth=0):any=>{
  if(--remaining<0)return{type:'limited'};
  if(value===null)return{type:'null'};
  if(Array.isArray(value))return{type:'array',count:value.length,samples:depth<3?value.slice(0,3).map(v=>shape(v,'',depth+1)):[]};
  if(typeof value==='object'){
   const keys=Object.keys(value),known=keys.filter(k=>allowed.has(k)).sort();
   return{type:'object',unknownFields:keys.length-known.length,fields:depth<4?known.slice(0,20).map(k=>({key:k,...shape(value[k],k,depth+1)})):[]};
  }
  if(typeof value==='string'&&['recipient','address','email'].includes(key))return{type:'string',recipientMatches:value.trim().toLowerCase()===destination};
  if(typeof value==='string'&&times.has(key)){
   const ms=value.length<=40?Date.parse(value):NaN;
   return{type:'string',validTime:Number.isFinite(ms),...(Number.isFinite(ms)?{iso:new Date(ms).toISOString()}:{} )};
  }
  return{type:typeof value};
 };
 return{version:1,shape:shape(details)};
}
export class EmailDeliveryHistoryReview extends Error{
 diagnostic:ReturnType<typeof emailHistoryDiagnostic>;
 constructor(details:any,destination:string){super('delivery_history_review_required');this.diagnostic=emailHistoryDiagnostic(details,destination);}
}
export function emailDetailedLogEvidence(payload:any,pin:ReturnType<typeof emailDeliveryPin>,agent:string,reference:string){
 if(!payload||payload.status!=='success'||Object.hasOwn(payload,'error')||Object.hasOwn(payload,'error_code')||!payload.data||Array.isArray(payload.data))throw Error('delivery_payload_invalid');
 const row=payload.data;
 if(!emailNestedMatch(row,pin,agent)||row.email_info.email_reference!==reference)throw Error('delivery_correlation_invalid');
 emailNestedCorrelation(row,pin);
 const details=row.email_delivery_details;
 if(!details||typeof details!=='object'||Array.isArray(details))throw Error('delivery_payload_invalid');
 // Unknown or contradictory outcomes require review rather than a delivered badge.
 if(Object.keys(details).some(k=>!['delivery','softbounce'].includes(k)))throw new EmailDeliveryHistoryReview(details,pin.destination);
 const hasSoftbounce=Object.hasOwn(details,'softbounce');
 if(hasSoftbounce&&(!Array.isArray(details.softbounce)||!details.softbounce.length||details.softbounce.length>100))throw new EmailDeliveryHistoryReview(details,pin.destination);
 if(hasSoftbounce&&!Object.hasOwn(details,'delivery'))throw new EmailDeliveryHistoryReview(details,pin.destination);
 if(!Object.hasOwn(details,'delivery'))return{delivered:false,reference};
 if(!Array.isArray(details.delivery)||details.delivery.length>100)throw Error('delivery_payload_invalid');
 const exact=details.delivery.filter((r:any)=>typeof r?.recipient==='string'&&r.recipient.trim().toLowerCase()===pin.destination);
 if(exact.length>1)throw Error('delivery_evidence_ambiguous');
 if(!exact.length){if(hasSoftbounce)throw new EmailDeliveryHistoryReview(details,pin.destination);return{delivered:false,reference};}
 const receipt=exact[0],time=Date.parse(receipt.delivery_time);
 if(typeof receipt.delivery_time!=='string'||!Number.isFinite(time)||time>Date.now()+60000||Object.hasOwn(receipt,'error')||Object.hasOwn(receipt,'error_code'))throw Error('delivery_payload_invalid');
 // Observed CPaaS history: softbounce[].time precedes delivery[].delivery_time.
 // Every temporary failure must belong to this recipient and be strictly older.
 // A later/equal, malformed, foreign or unknown outcome remains under review.
 if(hasSoftbounce&&details.softbounce.some((r:any)=>!r||typeof r!=='object'||Array.isArray(r)||
  typeof r.recipient!=='string'||r.recipient.trim().toLowerCase()!==pin.destination||
  typeof r.time!=='string'||!Number.isFinite(Date.parse(r.time))||Date.parse(r.time)>=time||
  Object.hasOwn(r,'error')||Object.hasOwn(r,'error_code')))throw new EmailDeliveryHistoryReview(details,pin.destination);
 return{delivered:true,reference};
}
export async function emailDeliveryEventKey(pin:ReturnType<typeof emailDeliveryPin>){
 const value=JSON.stringify([pin.id,pin.proposal_id,pin.reviewed_revision,pin.attempts,pin.provider_id,pin.destination]);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');
 return 'delivery-log-v2:'+pin.id+':'+pin.attempts+':'+hash;
}
