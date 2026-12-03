import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getReviewActionBlocker } from '../../src/components/cfo-package-review/executiveReviewPresentation.js';
import { cfoCategoryValue, summarizeCfoCategoryScope, summarizeCfoItemScope, buildCfoRows } from '../../src/components/cfo-package-review/cfoTableSelectors.js';
import { buildCfoCategoriesExcel } from '../../src/components/cfo-package-review/cfoReviewExport.js';

const pending={id:1,cfo_review_status:'PENDING_CFO_REVIEW',estimated_total:'600000'};
const accepted={id:2,cfo_review_status:'CFO_ACCEPTED',estimated_total:45000};
const needs={id:3,cfo_review_status:'NEEDS_MODIFICATION',estimated_total:120000};
const year={id:1,year:2027,status:'OPEN',ceo_review_required:true,cfo_handoff_ready:true};
const pkg={id:7,category_name:'Biomedical',financial_year_status:'OPEN',status:'IN_CFO_REVIEW',review_display_stage:'CEO',items:[pending,accepted,needs]};
const actions=['ACCEPT','NEEDS_MODIFICATION','BULK_REVIEW','RETURN','COMPLETE','REOPEN'];
const check=(action,overrides={})=>getReviewActionBlocker({action,stage:'CFO',year,canDecide:true,pkg,item:pending,...overrides})?.message ?? null;

test('all action clicks enforce permission, year, load state and busy restrictions',()=>{
  for(const action of actions){
    assert.match(check(action,{canDecide:false}),/permission/);
    assert.match(check(action,{busy:true}),/in progress/);
    assert.match(check(action,{loading:true}),/refreshing/);
    assert.match(check(action,{loadingFailed:true}),/Could not load/);
    assert.match(check(action,{year:null}),/Select a financial year/);
    assert.match(check(action,{year:{...year,status:'CLOSED'}}),/CLOSED/);
    assert.match(check(action,{annualFinalized:true}),/submitted to the CEO/);
  }
});
test('CEO waiting or stale CFO projection cannot authorize any review mutation',()=>{
  for(const action of actions){
    assert.match(check(action,{stage:'CEO',year:{...year,cfo_handoff_ready:false}}),/Waiting for CFO submission/);
    assert.match(check(action,{stage:'CEO',pkg:{...pkg,review_display_stage:'CFO'}}),/Waiting for CFO submission/);
  }
  assert.equal(check('ACCEPT',{stage:'CEO'}),null);
  assert.equal(check('NEEDS_MODIFICATION',{stage:'CEO'}),null);
  assert.equal(check('BULK_REVIEW',{stage:'CEO'}),null);
});
test('completed categories require explicit reopen, and reopening is blocked after annual finalization',()=>{
  const complete={...pkg,status:'CFO_REVIEW_COMPLETED',items:[accepted]};
  for(const action of actions.filter(a=>a!=='REOPEN')) assert.match(check(action,{pkg:complete}),/Reopen the category review first/);
  assert.equal(check('REOPEN',{pkg:complete}),null);
  assert.equal(check('REOPEN',{stage:'CEO',pkg:complete}),null);
  assert.match(check('REOPEN',{pkg:complete,annualFinalized:true}),/already been finalized/);
  assert.match(check('REOPEN'),/must be completed/);
  assert.match(check('REOPEN',{pkg:{...complete,ceo_review_state:'IN_REVIEW'}}),/cannot be reopened/);
});
test('individual and package actions explain exact blockers and allow valid actions',()=>{
  assert.equal(check('ACCEPT'),null);
  assert.match(check('ACCEPT',{item:accepted}),/already been accepted/);
  assert.match(check('ACCEPT',{item:null}),/no longer available/);
  assert.equal(check('NEEDS_MODIFICATION',{item:accepted}),null);
  assert.equal(check('BULK_REVIEW'),null);
  assert.match(check('BULK_REVIEW',{pkg:{...pkg,items:[]}}),/no eligible items/);
  assert.match(check('RETURN'),/1 pending/);
  assert.match(check('COMPLETE'),/1 pending/);
  assert.match(check('RETURN',{pkg:{...pkg,items:[accepted]}}),/at least one/);
  assert.match(check('COMPLETE',{pkg:{...pkg,items:[needs]}}),/require modification/);
  assert.equal(check('RETURN',{pkg:{...pkg,items:[accepted,needs]}}),null);
  assert.equal(check('COMPLETE',{pkg:{...pkg,items:[accepted]}}),null);
  assert.equal(check('COMPLETE',{pkg:{...pkg,items:[],purchasing_rejected_count:1}}),null);
  assert.match(check('COMPLETE',{pkg:{...pkg,items:[]}}),/cannot be completed/);
  assert.match(check('RETURN',{pkg:{...pkg,status:'RETURNED_BY_CFO'}}),/returned to the Category Manager/);
});
test('category values reconcile with item view and export, regardless of missing or stale summary',()=>{
  const packages=[{...pkg,summary:{estimated_total:0}},{id:8,category_name:'IT',items:[{id:4,estimated_total:1500000}],status:'CFO_REVIEW_COMPLETED'},{id:9,category_name:'General',items:[]}];
  assert.equal(cfoCategoryValue(packages[0]),765000);
  assert.equal(cfoCategoryValue(packages[2]),0);
  const expected=2265000;
  assert.equal(summarizeCfoCategoryScope(packages).value,expected);
  assert.equal(summarizeCfoItemScope(buildCfoRows(packages.map(packageRow=>({package:packageRow})))).value,expected);
  assert.equal(buildCfoCategoriesExcel(packages).totals.value,expected);
});
test('shared page uses click-time guards; category reopening is visible outside expandable tools',()=>{
  const read=path=>readFileSync(new URL('../../src/'+path,import.meta.url),'utf8');
  const page=read('pages/cfo-package-review/CfoPackageReviewPage.jsx');
  const table=read('components/cfo-package-review/CfoReviewTables.jsx');
  assert.match(page,/function allowAction[\s\S]*?showNotice\(blocker/);
  assert.match(page,/if \(!allowAction\('ACCEPT',pkg,currentItem\)\) return/);
  assert.match(page,/if \(!allowAction\('NEEDS_MODIFICATION',pkg,currentItem\)\) return/);
  assert.match(page,/onAction=\{openPackageAction\}/);
  assert.match(page,/disabled=\{bulkReviewMutation\.isPending\}/);
  assert.match(table,/canDecide && \(completed \? \([\s\S]*?onAction\('REOPEN',pkg\)[\s\S]*?Reopen Review/);
  assert.ok(table.indexOf("onAction('REOPEN',pkg)") < table.indexOf('{expanded && <tr'));
  assert.match(table,/Package Tools <ChevronDown/);
  assert.doesNotMatch(table,/disabled=\{!e\.can/);
  assert.match(table,/value=\{cfoCategoryValue\(pkg\)\}/);
});
