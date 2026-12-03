import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getReviewDisplayStage, executiveReviewText, executiveItemStatusLabel, matchesDisplayStage, getFinalizationBlocker } from '../../src/components/cfo-package-review/executiveReviewPresentation.js';
import { getCfoPackageEligibility, buildCfoRows, filterCfoRows, cfoItemCounts } from '../../src/components/cfo-package-review/cfoTableSelectors.js';
import { buildCfoItemsExcel } from '../../src/components/cfo-package-review/cfoReviewExport.js';

const year = {id:1,year:2027,status:'OPEN',package_count:3,cfo_handoff_ready:true};
const completed = [{id:1,category_name:'IT'},{id:2,category_name:'General'},{id:3,category_name:'Biomedical'}].map(p=>({...p,status:'CFO_REVIEW_COMPLETED',items:[],review_display_stage:'CEO'}));
const ready = {stage:'CEO',year,canDecide:true,packages:completed,loadedPackages:completed};
const preflight = patch => getFinalizationBlocker({...ready,...patch})?.message ?? null;

test('presentation follows handoff, not the signed-in role or OPEN status',()=>{
  assert.equal(getReviewDisplayStage('CFO',year),'CFO');
  assert.equal(getReviewDisplayStage('CEO',{...year,cfo_handoff_ready:false}),'CFO');
  assert.equal(getReviewDisplayStage('CEO',year),'CEO');
  assert.equal(getReviewDisplayStage('CEO',{...year,status:'CLOSED'}),'CEO');
  assert.equal(executiveReviewText('CFO Status','CFO'),'CFO Status');
  assert.equal(executiveReviewText('CFO Status','CEO'),'CEO Status');
});
test('labels distinguish both executive stages and all three decisions',()=>{
  for (const role of ['CFO','CEO']) {
    assert.equal(executiveItemStatusLabel('PENDING_CFO_REVIEW',role),`Pending ${role} Review`);
    assert.equal(executiveItemStatusLabel('CFO_ACCEPTED',role),`${role} Accepted`);
    assert.equal(executiveItemStatusLabel('NEEDS_MODIFICATION',role),`${role} Needs Modification`);
  }
});
test('stale projections are not accepted across handoff or correction return',()=>{
  assert.equal(matchesDisplayStage('CEO','CFO',{review_display_stage:'CEO'}),false);
  assert.equal(matchesDisplayStage('CEO','CEO',{review_display_stage:'CFO'}),false);
  assert.equal(matchesDisplayStage('CEO','CFO',{review_display_stage:'CFO'}),true);
  assert.equal(matchesDisplayStage('CEO','CEO',null),false);
  assert.equal(matchesDisplayStage('CFO','CFO',{}),true);
});
test('CFO status projection cannot authorize CEO bulk or individual actions, even with stale readiness',()=>{
  const p={id:1,status:'IN_CFO_REVIEW',financial_year_status:'OPEN',review_display_stage:'CFO',items:[{id:1,cfo_review_status:'PENDING_CFO_REVIEW'}]};
  const opts={executiveStage:'CEO',canDecide:true,readOnly:false};
  for(const key of ['editable','canBulkReview','canAcceptPending','canReturn','canComplete','canReopen']) assert.equal(getCfoPackageEligibility(p,opts)[key],false);
  assert.equal(getCfoPackageEligibility({...p,status:'CFO_REVIEW_COMPLETED'},opts).canReopen,false);
  assert.equal(getCfoPackageEligibility({...p,review_display_stage:'CEO'},opts).canBulkReview,true);
  assert.equal(getCfoPackageEligibility({...p,review_display_stage:'CEO'},{...opts,readOnly:true}).canBulkReview,false);
  assert.equal(getCfoPackageEligibility(p,{canDecide:true}).editable,true);
});
test('table, status filter, counters and Excel share the same projected decision',()=>{
  const pkg={id:1,category_code:'IT',category_name:'IT',items:[{id:1,cfo_review_status:'CFO_ACCEPTED'},{id:2,cfo_review_status:'PENDING_CFO_REVIEW'},{id:3,cfo_review_status:'NEEDS_MODIFICATION',cfo_review_note:'Revise quantity'}]};
  const rows=buildCfoRows([{package:pkg}]);
  assert.deepEqual(cfoItemCounts(rows),{all:3,accepted:1,pending:1,needs:1});
  assert.deepEqual(filterCfoRows(rows,{status:'PENDING'}).map(i=>i.id),[2]);
  assert.deepEqual(filterCfoRows(rows,{status:'CFO_ACCEPTED'}).map(i=>i.id),[1]);
  const report=buildCfoItemsExcel(rows);
  assert.equal(report.rows[0].cfoStatus,'CFO ACCEPTED');
  assert.equal(report.rows[2].instruction,'Revise quantity');
});
test('ready CFO and CEO can confirm; waiting, denied, busy, closed and finalized cannot',()=>{
  assert.equal(preflight({}),null);
  assert.equal(preflight({stage:'CFO'}),null);
  assert.match(preflight({year:{...year,cfo_handoff_ready:false}}),/Waiting for CFO submission/);
  assert.match(preflight({canDecide:false}),/permission/);
  assert.match(preflight({busy:true}),/in progress/);
  assert.match(preflight({loading:true}),/refreshing/);
  assert.match(preflight({loadingFailed:true}),/Could not load/);
  assert.match(preflight({stageMismatch:true}),/refreshing/);
  assert.match(preflight({year:{...year,status:'CLOSED'}}),/Only open/);
  assert.match(preflight({annualFinalized:true}),/already been finalized/);
  assert.match(preflight({year:null}),/Select a financial year/);
});
test('toast explains missing categories, pending decisions, needs modification and incomplete packages',()=>{
  assert.match(preflight({packages:completed.slice(0,2)}),/Only 2 of 3/);
  const packages=completed.map(p=>({...p,status:'IN_CFO_REVIEW'}));
  const loadedPackages=packages.map((p,i)=>({...p,items:i===0?[{cfo_review_status:'PENDING_CFO_REVIEW'}]:i===1?[{cfo_review_status:'NEEDS_MODIFICATION'}]:[{cfo_review_status:'CFO_ACCEPTED'}]}));
  const message=preflight({packages,loadedPackages});
  assert.match(message,/IT \(1 pending\)/);
  assert.match(message,/General \(1 need modification\)/);
  assert.match(message,/Biomedical \(review not completed\)/);
  assert.match(preflight({loadedPackages}),/Cannot finalize/); // Queue stale, details no longer complete.
  assert.match(preflight({loadedPackages:completed.slice(0,2)}),/details are still loading/);
});
test('finalization is clickable despite blockers, validates on open and confirm, and uses existing toast/modal',()=>{
  const page=readFileSync(new URL('../../src/pages/cfo-package-review/CfoPackageReviewPage.jsx',import.meta.url),'utf8');
  assert.match(page,/disabled=\{!canDecide \|\| finalizeAnnualMutation\.isPending\} onClick=\{openAnnualFinalization\}/);
  assert.match(page,/function openAnnualFinalization\(\)[\s\S]*?finalizationBlocker\(\)[\s\S]*?showNotice\(blocker\)[\s\S]*?setModal\(\{type:'FINALIZE_ANNUAL'/);
  assert.match(page,/modal\.type==='FINALIZE_ANNUAL'[\s\S]*?finalizationBlocker\(\)[\s\S]*?finalizingRef\.current=true;[\s\S]*?finalizeAnnualMutation\.mutate/);
  assert.match(page,/Confirm & Send to CEO/);
  assert.match(page,/Finalize CEO Review/);
  assert.match(page,/import \{ notify, showNotice, notifyReviewRequestError \} from "..\/..\/helpers\/toast.helper"/);
  assert.match(page,/<ConfirmModal/);
  assert.match(page,/ExecutiveReviewProvider stage=\{stage\} displayStage=\{displayStage\}/);
});
