import {beforeEach,describe,expect,it,vi} from 'vitest';

type Row=Record<string,unknown>;
const state=vi.hoisted(()=>({rows:{} as Record<string,Row>,provider:{} as Row,updates:[] as Row[],rpc:vi.fn()}));
vi.mock('../../lib/communications/store',()=>({
 db:{from(table:string){const query={select(){return query;},eq(){return query;},async single(){return {data:state.rows[table],error:null};},async maybeSingle(){return {data:state.rows[table],error:null};},update(value:Row){state.updates.push(value);return query;},then(resolve:(value:{error:null})=>unknown){return Promise.resolve({error:null}).then(resolve);}};return query;}},
 rpc:state.rpc,assertDb(result:{error:{message:string}|null}){if(result.error)throw new Error(result.error.message);},
}));
vi.mock('../../lib/communications/providers/http',()=>({providerRequest:async()=>({data:[state.provider]})}));
import {activateTemplate,refreshMetaArtifact} from '../../lib/communications/templates';

// Synthetic fixture, not a replacement for any approved Meta template.
const components=()=>[
 {type:'BODY',text:'Fixture {{1}} {{2}} {{3}}',example:{body_text:[['Customer','UM-FIXTURE','7500']]}},
 {type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Fixture reply'},{type:'QUICK_REPLY',text:'Other reply'}]},
];
beforeEach(()=>{
 state.updates=[];state.rpc.mockReset();
 state.rows={communication_template_provider_artifacts:{id:'artifact',provider_template_name:'fixture',provider_language:'en',provider_status:'APPROVED'},communication_template_versions:{id:'version',status:'DRAFT',channel:'WHATSAPP',category:'TRANSACTIONAL',structured_content:{components:components()}}};
 state.provider={id:'meta-fixture',name:'fixture',language:'en',status:'APPROVED',components:components()};
});
describe('Meta canonical component comparison',()=>{
 it('accepts reordered nested object keys without modifying canonical content',async()=>{
  state.provider.components=[{example:{body_text:[['Customer','UM-FIXTURE','7500']]},text:'Fixture {{1}} {{2}} {{3}}',type:'BODY'},{buttons:[{text:'Fixture reply',type:'QUICK_REPLY'},{text:'Other reply',type:'QUICK_REPLY'}],type:'BUTTONS'}];
  const before=structuredClone(state.rows.communication_template_versions);
  await expect(refreshMetaArtifact('version')).resolves.toEqual({status:'APPROVED'});
  expect(state.updates[0]).toMatchObject({provider_template_id:'meta-fixture',provider_status:'APPROVED'});
  expect(state.rows.communication_template_versions).toEqual(before);
 });
 it.each(['body','example','example-order','button-label','button-type','button-order','component-order','missing-example','missing-components'])('rejects meaningful %s differences before artifact persistence',async kind=>{
  const parts=components();
  if(kind==='body')parts[0].text+=' ';
  if(kind==='example')parts[0].example!.body_text[0][2]='7501';
  if(kind==='example-order')parts[0].example!.body_text[0].reverse();
  if(kind==='button-label')parts[1].buttons![0].text='Changed';
  if(kind==='button-type')parts[1].buttons![0].type='URL';
  if(kind==='button-order')parts[1].buttons!.reverse();
  if(kind==='component-order')parts.reverse();
  if(kind==='missing-example')delete parts[0].example;
  state.provider.components=kind==='missing-components'?undefined:parts;
  await expect(refreshMetaArtifact('version')).rejects.toMatchObject({code:'PROVIDER_CONTENT_MISMATCH'});
  expect(state.updates).toEqual([]);
 });
 it('rejects missing components on both sides',async()=>{
  delete state.provider.components;state.rows.communication_template_versions.structured_content={};
  await expect(refreshMetaArtifact('version')).rejects.toMatchObject({code:'PROVIDER_CONTENT_MISMATCH'});
 });
 it('requires the exact mapped provider name and language',async()=>{
  state.provider.language='en_US';await expect(refreshMetaArtifact('version')).rejects.toMatchObject({code:'PROVIDER_TEMPLATE_NOT_FOUND'});
  expect(state.updates).toEqual([]);
 });
 it('records PENDING as PENDING and still refuses activation',async()=>{
  state.provider.status='PENDING';await refreshMetaArtifact('version');
  expect(state.updates[0]).toMatchObject({provider_status:'PENDING'});
  state.rows.communication_template_provider_artifacts.provider_status='PENDING';
  await expect(activateTemplate('version')).rejects.toThrow('PROVIDER_APPROVAL_REQUIRED');
  expect(state.rpc).not.toHaveBeenCalled();
 });
});
