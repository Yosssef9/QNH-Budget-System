import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getExecutiveWorkflowState } from '../../src/components/cfo-package-review/executiveWorkflowState.js';
import { getReviewActionBlocker, getFinalizationBlocker, compactExecutiveItemStatusLabel, executiveItemStatusLabel } from '../../src/components/cfo-package-review/executiveReviewPresentation.js';
import { getNoticeId, getReviewRequestNotice } from '../../src/helpers/toastNoticePolicy.js';
import { mapCfoFinancialYearOption } from '../../../server/modules/cfo-package-review/cfoPackageReview.mapper.js';

const year = {id:1, year:2027, status:'OPEN', ceo_review_required:true, cfo_handoff_ready:false, package_count:3,
  category_manager_completed_package_count:3, category_manager_returned_package_count:0,
  purchasing_completed_package_count:3, purchasing_in_review_package_count:0,
  cfo_in_review_package_count:0, cfo_completed_package_count:3};
const state = (patch = {}, role = 'CEO') => getExecutiveWorkflowState({...year,...patch},role);
const states = value => value.steps.map(s=>s.state);
const step = (value,key) => value.steps.find(s=>s.key===key);
const base = {stage:'CEO',year,canDecide:true};

test('six lifecycle steps include both full financial year labels and no separate package preparation stage',()=>{
  const value=state();
  assert.deepEqual(value.steps.map(s=>s.label),['Category Manager Review','Purchasing Review','CFO Review','CEO Review','Financial Year Pre-Close','Financial Year Close']);
  assert.deepEqual(states(value),['done','done','current','upcoming','upcoming','upcoming']);
  assert.equal(step(value,'category-manager').detail,'3/3 completed');
  assert.equal(step(value,'purchasing').detail,'3/3 completed');
  assert.equal(step(value,'cfo').detail,'Awaiting submission');
  assert.equal(value.tone,'pending');
  assert.match(value.title,/Awaiting submission/);
  assert.match(state({},'CFO').title,/Ready to submit/);
});
test('CFO handoff activates CEO and both roles see the same steps',()=>{
  const patch={cfo_handoff_ready:true};
  const ceo=state(patch),cfo=state(patch,'CFO');
  assert.deepEqual(states(ceo),['done','done','done','current','upcoming','upcoming']);
  assert.deepEqual(cfo.steps,ceo.steps);
  assert.equal(ceo.tone,'pending');
  assert.match(ceo.title,/Your review is now required/);
  assert.match(cfo.title,/Currently with CEO/);
});
test('CEO finalized, pre-closed, and closed are separate lifecycle states',()=>{
  const patch={cfo_handoff_ready:true,ceo_review_finalized_at:'2026-12-03T09:00:00Z'};
  assert.deepEqual(states(state(patch)),['done','done','done','done','current','upcoming']);
  assert.deepEqual(states(state({...patch,status:'PRE_CLOSING'})),['done','done','done','done','done','current']);
  assert.deepEqual(states(state({...patch,status:'CLOSED'})),['done','done','done','done','done','done']);
  assert.equal(step(state({...patch,status:'PRE_CLOSING'}),'close').detail,'Awaiting CFO');
});
test('all packages still with category managers: no false purchasing or CFO completion',()=>{
  const value=state({category_manager_completed_package_count:0,purchasing_completed_package_count:0,cfo_completed_package_count:0});
  assert.deepEqual(states(value),['current','upcoming','upcoming','upcoming','upcoming','upcoming']);
  assert.equal(step(value,'category-manager').detail,'0/3 completed');
  assert.match(value.title,/Budget reviews in progress/);
});
test('categories can be in CM, purchasing and CFO review simultaneously',()=>{
  const patch={category_manager_completed_package_count:2,purchasing_in_review_package_count:1,purchasing_completed_package_count:1,cfo_in_review_package_count:1,cfo_completed_package_count:0};
  const value=state(patch);
  assert.deepEqual(states(value),['current','current','current','upcoming','upcoming','upcoming']);
  assert.equal(step(value,'category-manager').detail,'2/3 completed');
  assert.equal(step(value,'purchasing').detail,'1/3 completed');
  assert.equal(step(value,'cfo').detail,'0/3 completed');
  assert.deepEqual(state(patch,'CFO').steps,value.steps);
});
test('upstream handoffs count only categories submitted to the next stage',()=>{
  const value=state({category_manager_completed_package_count:3,purchasing_in_review_package_count:3,purchasing_completed_package_count:0,cfo_completed_package_count:0});
  assert.deepEqual(states(value),['done','current','upcoming','upcoming','upcoming','upcoming']);
  assert.equal(step(value,'purchasing').detail,'0/3 completed');
});
test('CEO returns invalidate handoff and rewind actual category progress until resubmitted',()=>{
  const correction={ceo_returned_package_count:1,category_manager_returned_package_count:1,category_manager_completed_package_count:2,purchasing_completed_package_count:2,cfo_completed_package_count:2};
  for(const role of ['CFO','CEO']){
    const value=state(correction,role);
    assert.deepEqual(states(value),['returned','current','current','upcoming','upcoming','upcoming']);
    assert.equal(value.tone,'returned');
    assert.match(step(value,'category-manager').detail,/1 returned/);
    assert.match(value.title,/Awaiting CFO resubmission/);
    assert.equal(step(value,'ceo').detail,'Awaiting resubmission');
  }
  const purchasing=state({...correction,category_manager_returned_package_count:0,category_manager_completed_package_count:3,purchasing_in_review_package_count:1});
  assert.equal(step(purchasing,'category-manager').state,'done');
  assert.equal(step(purchasing,'purchasing').state,'current');
  assert.equal(purchasing.tone,'pending');
  const cfo=state({...correction,category_manager_returned_package_count:0,category_manager_completed_package_count:3,purchasing_completed_package_count:3,cfo_in_review_package_count:1});
  assert.equal(step(cfo,'purchasing').state,'done');
  assert.equal(step(cfo,'ceo').detail,'Awaiting resubmission');
  assert.deepEqual(states(state({cfo_handoff_ready:true})),['done','done','done','current','upcoming','upcoming']);
});
test('CFO return is also a correction, even before the initial CEO handoff',()=>{
  const value=state({category_manager_returned_package_count:1,category_manager_completed_package_count:2,purchasing_completed_package_count:2,cfo_completed_package_count:2});
  assert.equal(value.tone,'returned');
  assert.equal(step(value,'category-manager').state,'returned');
  assert.equal(step(value,'ceo').state,'upcoming');
});
test('legacy year without required CEO review is not falsely labeled CEO-approved',()=>{
  const legacy={ceo_review_required:false,cfo_handoff_ready:true};
  assert.deepEqual(states(state(legacy,'CFO')),['done','done','done','skipped','current','upcoming']);
  assert.equal(step(state({...legacy,status:'CLOSED'},'CFO'),'ceo').detail,'Not required');
  assert.equal(step(state({status:'CLOSED',cfo_handoff_ready:true}),'ceo').detail,'Approval not recorded');
  assert.equal(getExecutiveWorkflowState(null,'CFO'),null);
});
test('a stale API without upstream counts does not invent category progress',()=>{
  const value=state({category_manager_completed_package_count:undefined,purchasing_completed_package_count:undefined});
  assert.equal(step(value,'category-manager').detail,'Progress unavailable');
  assert.equal(step(value,'purchasing').detail,'Progress unavailable');
});
test('annual finalization, item decisions and bulk waiting share one informational toast ID',()=>{
  const finalize=getFinalizationBlocker(base);
  assert.equal(finalize.tone,'info');
  for (const action of ['ACCEPT','NEEDS_MODIFICATION','BULK_REVIEW','RETURN','COMPLETE','REOPEN']) {
    const notice=getReviewActionBlocker({...base,action});
    assert.equal(notice.tone,'info');
    assert.equal(getNoticeId(notice),getNoticeId(finalize));
    assert.equal(notice.message,finalize.message);
  }
  assert.notEqual(getNoticeId({tone:'error',message:finalize.message}),getNoticeId(finalize));
});
test('informational workflow restrictions, incomplete requirements and technical failures use different severities',()=>{
  const input={...base,stage:'CFO',year:{...year,cfo_handoff_ready:false},action:'ACCEPT',pkg:{id:1,status:'CFO_REVIEW_COMPLETED',items:[]}};
  assert.equal(getReviewActionBlocker(input).tone,'info');
  assert.equal(getReviewActionBlocker({...input,annualFinalized:true}).tone,'info');
  assert.equal(getReviewActionBlocker({...input,loadingFailed:true}).tone,'error');
  assert.equal(getFinalizationBlocker({...input,packages:[]}).tone,'warning');
  const err=status=>({response:{status,data:{message:'Something went wrong'}}});
  for(const status of [400,401,403,404,409,422]) assert.equal(getReviewRequestNotice(err(status),'Failed').tone,'warning');
  assert.equal(getReviewRequestNotice(err(500),'Failed').tone,'error');
  assert.equal(getReviewRequestNotice(new Error('network'),'Failed').tone,'error');
  assert.match(getReviewRequestNotice(err(409),'Failed').message,/Refresh/);
});
test('item labels compact while export labels still identify the relevant reviewer',()=>{
  assert.equal(compactExecutiveItemStatusLabel('CFO_ACCEPTED'),'Accepted');
  assert.equal(compactExecutiveItemStatusLabel('PENDING_CFO_REVIEW'),'Pending');
  assert.equal(compactExecutiveItemStatusLabel('NEEDS_MODIFICATION'),'Needs Modification');
  assert.equal(compactExecutiveItemStatusLabel('CFO_REVIEW_COMPLETED'),null);
  assert.equal(executiveItemStatusLabel('CFO_ACCEPTED','CEO'),'CEO Accepted');
});
test('year API preserves independent CFO and CEO lifecycle facts',()=>{
  const mapped=mapCfoFinancialYearOption({id:1,year:2027,status:'OPEN',ceo_review_required:1,completed_package_count:3,cfo_review_finalized_at:'a',ceo_review_finalized_at:'b',ceo_returned_package_count:1});
  assert.equal(mapped.cfo_handoff_ready,true);
  assert.equal(mapped.cfo_review_finalized_at,'a');
  assert.equal(mapped.ceo_review_finalized_at,'b');
  assert.equal(mapped.ceo_returned_package_count,1);
  assert.equal(mapped.cfo_completed_package_count,3);
  assert.equal(mapCfoFinancialYearOption({}).cfo_handoff_ready,false);
});
test('shared page wires notice helper, indicator, compact badges and accessible status region',()=>{
  const read=p=>readFileSync(new URL('../../src/'+p,import.meta.url),'utf8');
  const page=read('pages/cfo-package-review/CfoPackageReviewPage.jsx');
  const helper=read('helpers/toast.helper.js');
  const indicator=read('components/cfo-package-review/ExecutiveWorkflowIndicator.jsx');
  const badge=read('components/cfo-package-review/CfoReviewStatusBadge.jsx');
  assert.match(page,/<ExecutiveWorkflowIndicator year=\{year\} stage=\{stage\}/);
  assert.match(helper,/id: getNoticeId\(/);
  assert.match(helper,/icon: createElement\(Icon/);
  assert.match(indicator,/aria-current=\{index === currentIndex/);
  assert.match(indicator,/current:.*bg-amber-400/);
  assert.match(indicator,/done:.*bg-emerald-500/);
  assert.match(indicator,/returned:.*bg-rose-500/);
  assert.match(indicator,/upcoming:.*bg-slate-200/);
  assert.match(indicator,/xl:grid-cols-6/);
  assert.match(badge,/compactExecutiveItemStatusLabel\(normalized\)/);
  assert.match(badge,/whitespace-nowrap/);
  assert.doesNotMatch(page,/toast\.error\(blocker/);
});

test('year mapper derives upstream counts from current status buckets, not visible CEO packages',()=>{
  const mapped=mapCfoFinancialYearOption({id:1,status:'OPEN',package_count:3,completed_package_count:1,in_review_package_count:0,returned_package_count:1,purchasing_in_review_package_count:1});
  assert.equal(mapped.category_manager_completed_package_count,2);
  assert.equal(mapped.category_manager_returned_package_count,1);
  assert.equal(mapped.purchasing_completed_package_count,1);
  assert.equal(mapped.purchasing_in_review_package_count,1);
  assert.equal(mapped.cfo_completed_package_count,1);
  assert.equal(mapped.cfo_in_review_package_count,0);
  // CEO projection replaces its generic queue counters without changing
  // these explicit upstream counts. This must not change the shared steps.
  const executive={...mapped,ceo_review_required:true,cfo_handoff_ready:true};
  const projected={...executive,review_package_count:3,completed_package_count:0,in_review_package_count:3,returned_package_count:0};
  assert.deepEqual(getExecutiveWorkflowState(projected,'CEO').steps,getExecutiveWorkflowState(executive,'CFO').steps);
});
test('year-level repository includes every package and the purchasing status bucket',()=>{
  const repo=readFileSync(new URL('../../../server/modules/cfo-package-review/cfoPackageReview.repository.js',import.meta.url),'utf8');
  const yearQuery=repo.split('export async function listCfoFinancialYearsRepo()')[1].split('export async function findCfoPackageByIdRepo')[0];
  assert.match(yearQuery,/pkg.status = '\$\{CATEGORY_PACKAGE_STATUS.IN_PURCHASING_REVIEW\}' THEN 1 ELSE 0 END\) AS purchasing_in_review_package_count/);
  assert.match(yearQuery,/COALESCE\(packageSummary.purchasing_in_review_package_count, 0\)/);
  assert.match(yearQuery,/FROM dbo.BS_category_budget_packages AS pkg\s+GROUP BY pkg.financial_year_id/);
  const projection=readFileSync(new URL('../../../server/modules/cfo-package-review/ceoReview.projection.js',import.meta.url),'utf8');
  assert.match(projection,/return \{\.\.\.year, \.\.\.progress/);
});
