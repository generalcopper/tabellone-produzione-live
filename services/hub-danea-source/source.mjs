import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function loadSource(bucket){
  const file=bucket.file('state/latest.json.gz');const [meta]=await file.getMetadata();
  const [raw]=await bucket.file(file.name,{generation:meta.generation}).download({decompress:false});
  const data=gunzipSync(raw,{maxOutputLength:180*1024*1024});
  if(sha256(data)!==meta.metadata?.sha256)throw Error('Snapshot non verificato');
  const snapshot=JSON.parse(data),source=snapshot.hub_ddt_source;
  if(!source?.object||!/^hub\/ddt\/[a-f0-9]{64}\.xml\.gz$/.test(source.object))throw Error('Sorgente DDT non ancora disponibile');
  const exported=Date.parse(source.exported_at);
  if(!Number.isFinite(exported)||Date.now()-exported>90*60*1000||exported>Date.now()+300000)throw Error('Lettura Danea non recente');
  const [compressed]=await bucket.file(source.object).download({decompress:false});
  const body=gunzipSync(compressed,{maxOutputLength:60*1024*1024});
  if(sha256(body)!==source.sha256)throw Error('DDT non verificati');
  return {body,meta:{name:'DDT Danea',modifiedTime:source.exported_at,size:String(body.length),sha256:source.sha256,source:'DaneaReadOnly',frequencyMinutes:30,generation:meta.generation},snapshot};
}
