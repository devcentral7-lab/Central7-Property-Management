/** Real loader/filter/report helpers with synthetic authorization and RPC. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-social-feed-actions-'));
await build({absWorkingDir:web,outfile:path.join(out,'test.cjs'),bundle:true,format:'cjs',platform:'node',stdin:{resolveDir:web,contents:`export * from './src/lib/social-queue';export * from './src/lib/social-queue-shared';`},plugins:[{name:'synthetic',setup(builder){
 builder.onResolve({filter:/^@\/lib\/(auth|supabase\/server)$/},args=>({path:args.path,namespace:'mock'}));
 builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:source.endsWith('/auth')?`export const requireProfile=async options=>{globalThis.state.authOptions=options;if(!globalThis.state.profile)throw Error('Unauthorized');return globalThis.state.profile;};export const canAccessSocialQueue=async()=>globalThis.state.allowed;`:`export const createClient=async()=>({rpc:async(name,args)=>{globalThis.state.calls.push({name,args});return {data:{rows:[],total:0,page:1,report:null},error:globalThis.state.error?{message:globalThis.state.error}:null};}});`}));
 }}]});
const api=createRequire(import.meta.url)(path.join(out,'test.cjs'));let checks=0;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const reset=(allowed=true)=>globalThis.state={profile:{role:'Admin'},allowed,calls:[]};
equal(api.SOCIAL_QUEUE_TABS.map(tab=>tab.label),['All','New Ads','Republish','Data Change','Drop','Lost','Closed','Ikman Republish','History with Reports']);
equal(api.queueFilters({}).tab,'all');equal(api.queueFilters({channel:'ikman'}).tab,'ikman');equal(api.queueFilters({channel:'ikman',tab:'published'}).kind,'ikman');equal(api.queueFilters({tab:'published'}).tab,'history');equal(api.queueFilters({status:'Data Change'}).tab,'data-change');equal(api.queueFilters({tab:'history',from:'2026-02-30',to:'2050-01-01',kind:'invalid'}).from,'');equal(api.queueFilters({tab:'new',from:'2026-12-01',to:'2026-12-30',kind:'ikman'}),{tab:'new',q:'',page:1,from:'',to:'',kind:''});
equal(api.queueHref({tab:'history',q:'C7-100',from:'2026-12-01',to:'2026-12-30',kind:'ikman',page:2}),'/app/social-queue?tab=history&q=C7-100&from=2026-12-01&to=2026-12-30&kind=ikman&page=2');equal(api.queueHref({tab:'new',from:'2026-12-01'}),'/app/social-queue?tab=new');
reset();await api.loadSocialQueue({tab:'history',q:'x'.repeat(200),page:99999,from:'2026-12-01',to:'2026-12-30',kind:'ikman'});equal(globalThis.state.calls,[{name:'social_queue_page',args:{p_tab:'history',p_query:'x'.repeat(100),p_page:10000,p_from:'2026-12-01',p_to:'2026-12-30',p_kind:'ikman'}}]);equal(globalThis.state.authOptions,{allowSocialManager:true});
reset(false);await assert.rejects(()=>api.loadSocialQueue(api.queueFilters({})),/access/);equal(globalThis.state.calls,[]);
reset();globalThis.state.profile=null;await assert.rejects(()=>api.loadSocialQueue(api.queueFilters({})),/Unauthorized/);equal(globalThis.state.calls,[]);
reset();await assert.rejects(()=>api.loadSocialQueue(api.queueFilters({tab:'history',from:'2026-12-31',to:'2026-12-01'})),/Date from/);equal(globalThis.state.calls,[]);
reset();globalThis.state.error='Database unavailable';await assert.rejects(()=>api.loadSocialQueue(api.queueFilters({})),/Database unavailable/);checks++;
const csv=api.queueReportCsv({total:99,social:90,ikman:9,by_type:[{category:'ikman',count:9}],by_member:[{name:'=HYPERLINK("bad")',count:1},{name:'Name, with comma',count:98}]},api.queueFilters({tab:'history',q:'+formula'}));equal(csv.startsWith('\uFEFF'),true);assert.match(csv,/"Total","99"/);assert.match(csv,/"Ikman Republish","9"/);assert.match(csv,/"'=HYPERLINK\(""bad""\)"/);assert.match(csv,/"Name, with comma","98"/);equal(globalThis.state.calls.length,1);
console.log(`Social queue helpers/loader passed ${checks} checks: categories, legacy links, filters, bounded single-RPC reads, authorization, date errors and report CSV escaping.`);
