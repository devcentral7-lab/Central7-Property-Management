/** Real queue/history migration in isolated PostgreSQL, including row reuse. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite(); let checks = 0;
const admin = randomUUID(), manager = randomUUID(), user = randomUUID(), allowed = randomUUID(), inactive = randomUUID(), property = randomUUID();
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const rejects = async (run, pattern) => { await assert.rejects(run, pattern); checks++; };
const actor = async (id, role = 'authenticated') => { await db.exec('reset role;set role ' + role); await rows("select set_config('test.user',$1,false)", [id || '']); };
const feed = async (tab = 'all', q = '', page = 1, from = null, to = null, kind = '') => (await rows('select social_queue_page($1,$2,$3,$4,$5,$6) data', [tab,q,page,from,to,kind]))[0].data;
const social = async (action, completed = false, ref = 'C7-' + randomUUID()) => (await rows(`insert into social_media_queue(property_id,ref_no,approved_action,approved_by,approved_at,completed_by,completed_at,requested_platforms,comment)
 values($1,$2,$3,'Approver','2026-12-29T03:00:00Z',case when $4 then 'Real Publisher' else null end,case when $4 then '2026-12-29T20:00:00Z'::timestamptz else null end,array['Facebook'],'Task note') returning id`, [property,ref,action,completed]))[0].id;
const ikman = async status => (await rows(`insert into ikman_republish_items(property_id,ref_no,status,admin_reviewed_at,admin_reviewed_by_name,admin_completed_at,admin_completed_by_name,owner_note,admin_review_note)
 values($1,'C7-IKMAN',$2,'2026-12-29T04:00:00Z','Ikman Approver',case when $2='republished' then '2026-12-30T04:00:00Z'::timestamptz else null end,case when $2='republished' then 'Real Ikman Publisher' else null end,'Owner note','Admin note') returning id`, [property,status]))[0].id;
try {
 await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;
 create table profiles(id uuid primary key,role text,active boolean,queue_allowed boolean default false);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
 create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role in ('Admin','User'))$$;
 create function is_social_media_manager() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Social Media Manager')$$;
 create function can_access_social_media_queue() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and (role in ('Admin','Social Media Manager') or queue_allowed))$$;
 create table properties(id uuid primary key,ref_no text,property_type text,opportunity_type text,city text,status text,contact_phone text);
 create table social_media_queue(id uuid primary key default gen_random_uuid(),property_id uuid,ref_no text,approved_action text,approved_by text,approved_at timestamptz,completed_by text,completed_at timestamptz,requested_platforms text[] default '{}',platform_dates jsonb default '{}',comment text,source_request_id uuid);
 create table ikman_republish_items(id uuid primary key default gen_random_uuid(),property_id uuid,ref_no text,status text,admin_reviewed_at timestamptz,admin_reviewed_by_name text,admin_completed_at timestamptz,admin_completed_by_name text,owner_note text,admin_review_note text,created_at timestamptz default now());
 grant usage on schema public,auth to authenticated,anon,service_role;`);
 await rows("insert into profiles values($1,'Admin',true,false),($2,'Social Media Manager',true,false),($3,'User',true,false),($4,'User',true,true),($5,'Social Media Manager',false,false)", [admin,manager,user,allowed,inactive]);
 await rows("insert into properties values($1,'C7-PROP','Apartment','Sell','Colombo','Active','PRIVATE PHONE')", [property]);
 const prior = await social('Publish',true,'C7-EXISTING'), priorIkman = await ikman('republished');
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0098_social_queue_categories_and_history.sql', import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0104_social_queue_pending_tab_counts.sql', import.meta.url),'utf8'));
 await actor(manager);let data=await feed('history');equal(data.total,2);equal(data.report.total,2);equal(data.report.social,1);equal(data.report.ikman,1);equal(data.rows.find(r=>r.source==='social').completed_by,'Real Publisher');equal(data.rows.find(r=>r.source==='ikman').approved_by,'Ikman Approver');equal(JSON.stringify(data).includes('PRIVATE'),false);
 for(const field of ['owner_id','contact_phone','property_id','source_request_id'])equal(field in data.rows[0],false);
 await actor(null,'postgres');const ids=[];for(const action of ['Publish','New Ad Published','Republish','Data Change','Drop','Lost','Closed','Hold','Do Not Publish'])ids.push(await social(action));const pendingIkman=await ikman('approved_by_admin');
 await ikman('pending_owner');await ikman('approved_by_owner');await ikman('declined_by_owner');
 await rows("insert into social_media_queue(ref_no,approved_action) values('C7-UNAPPROVED','Publish')");
 await actor(manager);equal((await feed()).total,10);equal((await feed('new')).total,2);for(const tab of ['republish','data-change','drop','lost','closed','ikman'])equal((await feed(tab)).total,1);equal((await feed('history')).total,2);equal((await feed('unknown')).total,10);equal((await feed()).rows.every(r=>!r.completed_at),true);
 const pendingCounts={all:10,new:2,republish:1,'data-change':1,drop:1,lost:1,closed:1,ikman:1};
 equal((await feed()).pending_counts,pendingCounts);
 equal((await feed('new','NO MATCH',100)).pending_counts,pendingCounts);
 equal((await feed('history','NO MATCH',1,'2000-01-01','2000-01-02','ikman')).pending_counts,pendingCounts);
 for(const id of [admin,allowed]){await actor(id);equal((await feed()).total,10);}
 for(const id of [user,inactive]){await actor(id);await rejects(()=>feed(),/Not authorized/);}
 await actor(null,'anon');await rejects(()=>feed(),/permission denied/);await actor(manager);await rejects(()=>rows('select * from social_queue_completed_tasks'),/permission denied/);await rejects(()=>rows('select social_queue_property_summary($1,$2)',[property,'C7-PROP']),/permission denied/);
 // Completing tasks removes them from every work view and inserts immutable history.
 await actor(null,'postgres');await rows("update social_media_queue set completed_at='2026-12-30T06:00:00Z',completed_by='Actual Manager',platform_dates='{\"Facebook\":{\"by\":\"Actual Manager\"}}' where id=any($1)",[ids]);
 await rows("update ikman_republish_items set status='republished',admin_completed_at='2026-12-30T07:00:00Z',admin_completed_by_name='Actual Ikman Manager' where id=$1",[pendingIkman]);
 await actor(manager);for(const tab of ['all','new','republish','data-change','drop','lost','closed','ikman'])equal((await feed(tab)).total,0);
 equal((await feed('history')).pending_counts,{all:0,new:0,republish:0,'data-change':0,drop:0,lost:0,closed:0,ikman:0});
 data=await feed('history');equal(data.total,12);equal(data.report.by_member.find(row=>row.name==='Actual Manager').count,9);equal(data.rows.every(r=>Boolean(r.completed_at)),true);equal(data.rows.find(r=>r.source_id===pendingIkman).completed_by,'Actual Ikman Manager');
 equal((await feed('history','',1,'2026-12-30','2026-12-30')).total,12,'Sri Lanka dates include 29 Dec 20:00 UTC');equal((await feed('history','',1,'2026-12-29','2026-12-29')).total,0);equal((await feed('history','',1,null,null,'ikman')).total,2);equal((await feed('history','actual manager')).total,9);equal((await feed('history','%')).total,0);await rejects(()=>feed('history','',1,'2026-12-31','2026-12-30'),/Date from/);
 // A later request on the same queue row cannot replace its completed snapshot.
 await actor(null,'postgres');await rows("update social_media_queue set source_request_id=gen_random_uuid(),approved_action='Republish',approved_at='2026-12-31',completed_at=null,completed_by=null,comment='NEXT REQUEST' where id=$1",[prior]);
 await rows("update ikman_republish_items set status='pending_owner',admin_completed_at=null where id=$1",[priorIkman]);
 await rows("update properties set city='Changed City',contact_phone='NEW PRIVATE PHONE' where id=$1",[property]);
 await actor(manager);equal((await feed()).total,1);data=await feed('history');equal(data.total,12);equal(data.rows.find(r=>r.source_id===prior).action,'Publish');equal(data.rows.find(r=>r.source_id===prior).property.city,'Colombo');equal(JSON.stringify(data).includes('NEXT REQUEST'),false);
 // Reopening the same request removes its completion from report totals; re-completion records the new event.
 await actor(null,'postgres');await rows('update social_media_queue set completed_at=null,completed_by=null where id=$1',[ids[0]]);await actor(manager);equal((await feed()).total,2);equal((await feed('history')).total,11);
 await actor(null,'postgres');await rows("update social_media_queue set completed_at='2026-12-31T06:00:00Z',completed_by='Second Operator' where id=$1",[ids[0]]);await rows("update social_media_queue set comment='Later correction' where id=$1",[ids[0]]);await actor(manager);equal((await feed('history')).total,12);
 await actor(null,'postgres');for(let i=0;i<30;i++)await social('Publish',true,'C7-PAGE-'+i);await actor(manager);const first=await feed('history','C7-PAGE'),second=await feed('history','C7-PAGE',2),last=await feed('history','C7-PAGE',999);equal(first.rows.length,25);equal(second.rows.length,5);equal(last.page,2);equal(first.report.total,30);equal(first.report.by_type[0].count,30);equal(first.rows.some(a=>second.rows.some(b=>a.id===b.id)),false);
 await actor(null,'postgres');await rows('delete from social_media_queue where id=$1',[ids[1]]);await actor(manager);equal((await feed('history')).total,42);
 await actor(null,'postgres');for(let i=0;i<30;i++)await social('Publish',false,'C7-COUNT-'+i);await actor(manager);
 const counted=await feed('new','C7-COUNT',2);equal(counted.rows.length,5);equal(counted.pending_counts.new,30);equal(counted.pending_counts.all,31);equal((await feed('history')).pending_counts,counted.pending_counts);
 console.log(`Social queue feed passed ${checks} checks: nine tabs, pending-only work, durable completed history, truthful actors, reports/date filters, row reuse/reopen, safe projection, role restrictions and merged pagination.`);
} finally { await db.close(); }
