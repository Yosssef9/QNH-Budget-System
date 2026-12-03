import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCeoPackageVisible, canMutateCeoPackage, ceoVisiblePackageSql, bulkScopeItems, matchesBulkSnapshot } from '../../../modules/cfo-package-review/executiveReviewPolicy.js';
import { validateExecutiveBulkReviewPayload } from '../../../modules/cfo-package-review/cfoPackageReview.validators.js';

const year={id:12,status:'OPEN',ceo_review_required:true,ceo_review_finalized_at:null};
const waiting={status:'IN_CFO_REVIEW',ceo_review_required:true,ceo_submitted_at:null,ceo_review_state:'WAITING'};
const active={...waiting,status:'CFO_REVIEW_COMPLETED',ceo_submitted_at:'2026-12-03T10:00:00Z',ceo_review_state:'IN_REVIEW'};
const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const items=[{id:1,row_version:'a',cfo:'PENDING_CFO_REVIEW',ceo:'PENDING'},{id:2,row_version:'b',cfo:'CFO_ACCEPTED',ceo:'ACCEPTED'},{id:3,row_version:'c',cfo:'NEEDS_MODIFICATION',ceo:'NEEDS_MODIFICATION'}];

test('CEO read visibility begins when package reaches CFO, even without handoff',()=>{
  for(const status of ['IN_CFO_REVIEW','RETURNED_BY_CFO','CFO_REVIEW_COMPLETED']) assert.ok(isCeoPackageVisible({...waiting,status}));
  for(const status of ['DRAFT','IN_PURCHASING_REVIEW']) assert.equal(isCeoPackageVisible({...waiting,status}),false);
  assert.ok(isCeoPackageVisible({...active,status:'IN_PURCHASING_REVIEW',ceo_review_state:'RETURNED'}));
  assert.equal(isCeoPackageVisible({...active,ceo_review_required:false}),false);
  assert.equal(isCeoPackageVisible(null),false);
});
test('read visibility never authorizes CEO decisions without valid CFO annual submission',()=>{
  assert.equal(canMutateCeoPackage(waiting,year,false),false);
  assert.equal(canMutateCeoPackage({...waiting,status:'CFO_REVIEW_COMPLETED'},year,true),false);
  assert.equal(canMutateCeoPackage(active,year,false),false);
  assert.equal(canMutateCeoPackage(active,year,true),true);
  assert.equal(canMutateCeoPackage({...active,status:'IN_PURCHASING_REVIEW'},year,true),false);
  assert.equal(canMutateCeoPackage({...active,ceo_review_state:'RETURNED'},year,true),false);
  assert.equal(canMutateCeoPackage(active,{...year,status:'PRE_CLOSING'},true),false);
  assert.equal(canMutateCeoPackage(active,{...year,ceo_review_finalized_at:'2026-12-03'},true),false);
  assert.equal(canMutateCeoPackage(active,{...year,ceo_review_required:false},true),false);
});
test('completed CEO category can reopen only while annual approval is valid and year open',()=>{
  const completed={...active,ceo_review_state:'COMPLETED'};
  assert.equal(canMutateCeoPackage(completed,year,true),false);
  assert.equal(canMutateCeoPackage(completed,year,true,'COMPLETED'),true);
  assert.equal(canMutateCeoPackage(completed,year,false,'COMPLETED'),false);
});
test('pending and all scopes are independent of previous decisions for either role',()=>{
  for(const [field,pending] of [['cfo','PENDING_CFO_REVIEW'],['ceo','PENDING']]) {
    assert.deepEqual(bulkScopeItems(items,'PENDING',field,pending).map(i=>i.id),[1]);
    assert.deepEqual(bulkScopeItems(items,'ALL',field,pending).map(i=>i.id),[1,2,3]);
  }
  assert.throws(()=>bulkScopeItems(items,'UNEXPECTED','ceo','PENDING'));
});
test('snapshot rejects missing, additional, duplicate, changed and wrong-category item versions',()=>{
  const snapshot=items.map(({id,row_version})=>({id,row_version}));
  assert.ok(matchesBulkSnapshot(items,snapshot));
  assert.ok(matchesBulkSnapshot(items,[...snapshot].reverse()));
  assert.equal(matchesBulkSnapshot(items,snapshot.slice(0,2)),false);
  assert.equal(matchesBulkSnapshot(items,[...snapshot,{id:4,row_version:'d'}]),false);
  assert.equal(matchesBulkSnapshot(items,[snapshot[0],snapshot[0],snapshot[2]]),false);
  assert.equal(matchesBulkSnapshot(items,[snapshot[0],{id:2,row_version:'new'},snapshot[2]]),false);
  assert.equal(matchesBulkSnapshot(items,[snapshot[0],{id:99,row_version:'b'},snapshot[2]]),false);
  assert.equal(matchesBulkSnapshot([],[]),false);
  assert.equal(matchesBulkSnapshot(items,null),false);
});
test('invalid package version and unknown scope are rejected before repository calls',()=>{
  const row_version=Buffer.alloc(8,1).toString('base64');
  const payload={decision:'ACCEPT',scope:'ALL',row_version,expected_items:[{id:1,row_version}]};
  assert.throws(()=>validateExecutiveBulkReviewPayload({...payload,row_version:'bad'}),e=>e.errorCode==='CFO_BULK_INVALID_VERSION');
  assert.throws(()=>validateExecutiveBulkReviewPayload({...payload,scope:'FILTERED'}),e=>e.errorCode==='INVALID_BULK_SCOPE');
});
test('year totals and exclusions reuse the same visibility predicate; no draft-only expansion',()=>{
  const predicate=ceoVisiblePackageSql('pkg');
  assert.match(predicate,/pkg\.ceo_submitted_at IS NOT NULL/);
  for(const status of ['IN_CFO_REVIEW','RETURNED_BY_CFO','CFO_REVIEW_COMPLETED']) assert.ok(predicate.includes(status));
  assert.ok(!predicate.includes('DRAFT'));
  const repo=source('../../../modules/cfo-package-review/cfoPackageReview.repository.js');
  const exclusions=source('../../../modules/budget-exclusions/budgetExclusions.repository.js');
  assert.match(repo,/ceoVisiblePackageSql\("pkg"\)/);
  assert.match(exclusions,/ceoVisiblePackageSql\("visiblePkg"\)/);
  assert.match(exclusions,/ceoVisiblePackageSql\("pkg"\)/);
});
test('shared route checks approval permission, and CEO mutation locks year and package before scope check',()=>{
  const router=source('../../../modules/cfo-package-review/cfoPackageReview.routes.js');
  const ceo=source('../../../modules/cfo-package-review/ceoReview.service.js');
  assert.match(router,/"\/packages\/:packageId\/items\/bulk-review",\s*requireBudgetPermission\(permissions\.APPROVE\),\s*bulkReviewExecutiveItems/);
  assert.match(ceo,/const year=await lockExecutiveYear/);
  assert.match(ceo,/getCeoPackageState\(id,transaction,true\)/);
  assert.match(ceo,/canMutateCeoPackage\(pkg,year,cfoFinalized,allowedState\)/);
  const bulk=ceo.split('export async function bulkDecideCeoItemsService')[1].split('export const acceptPendingCeoItemsService')[0];
  assert.match(bulk,/requireApproval\(budgetAccess\)/);
  assert.match(bulk,/lockPackage\(transaction,packageId,'IN_REVIEW'\)/);
  assert.ok(bulk.indexOf('matchesBulkSnapshot')<bulk.indexOf('await decide('));
});
test('Pre-Close still checks valid CFO and CEO finalization inside transaction',()=>{
  const service=source('../../../modules/financial-years/financialYears.service.js');
  const block=service.split('const preClosedYear = await withTransaction')[1];
  assert.match(block,/lockExecutiveYear\(transaction,id\)/);
  assert.match(block,/countCfoAnnualPackageReviewFinalizedRepo\(id, transaction\)/);
  assert.match(block,/currentCeoYear\.ceo_review_finalized_at/);
  assert.match(block,/currentCeoYear\.completed_count/);
});

test('display mode is independent of mutation eligibility and returns to CFO after invalidated handoff', async()=>{
  const {ceoDisplayStage}=await import('../../../modules/cfo-package-review/executiveReviewPolicy.js');
  assert.equal(ceoDisplayStage(null),'CFO');
  assert.equal(ceoDisplayStage({id:1}),'CEO');
  assert.equal(ceoDisplayStage(false),'CFO');
  assert.equal(canMutateCeoPackage(active,{...year,status:'CLOSED'},true),false);
});
test('read-only presentation retains CFO decision, note, and reviewer; CEO projection remains independent',async()=>{
  const {projectExecutiveItem}=await import('../../../modules/cfo-package-review/executiveReviewPolicy.js');
  const item={id:1,estimated_total:1200,cfo_review_status:'PENDING_CFO_REVIEW',cfo_review_note:null};
  const review={cfo_review_status:'NEEDS_MODIFICATION',cfo_review_note:'Revise quantity',cfo_reviewed_by_name:'CFO reviewer',cfo_reviewed_by:5,cfo_reviewed_at:'date1',ceo_review_status:'PENDING',ceo_review_note:null};
  const cfo=projectExecutiveItem(item,review,'CFO');
  assert.equal(cfo.cfo_review_status,'NEEDS_MODIFICATION');
  assert.equal(cfo.cfo_review_note,'Revise quantity');
  assert.equal(cfo.cfo_reviewed_by_name,'CFO reviewer');
  assert.equal(cfo.review_display_stage,'CFO');
  const ceo=projectExecutiveItem(item,review,'CEO');
  assert.equal(ceo.cfo_review_status,'PENDING_CFO_REVIEW');
  assert.equal(ceo.cfo_review_note,null);
  assert.equal(ceo.upstream_cfo_review_status,'NEEDS_MODIFICATION');
  assert.equal(ceo.estimated_total,1200);
  assert.equal(ceo.review_display_stage,'CEO');
  assert.equal(item.cfo_review_status,'PENDING_CFO_REVIEW');
  assert.equal(review.ceo_review_status,'PENDING');
  const retained=projectExecutiveItem(item,{...review,ceo_review_status:'ACCEPTED'},'CEO');
  assert.equal(retained.cfo_review_status,'CFO_ACCEPTED');
});
test('CEO comparison services resolve snapshot scope from authoritative handoff instead of role alone',()=>{
  const projection=source('../../../modules/cfo-package-review/ceoReview.projection.js');
  const service=source('../../../modules/cfo-package-review/cfoPackageReview.service.js');
  const tracking=source('../../../modules/cfo-package-review/cfoRevisionTracking.service.js');
  assert.match(projection,/findAnnualCfoReviewFinalizationRepo\(\{financialYearId:state\.financial_year_id\}\)/);
  assert.match(projection,/if \(displayStage === 'CFO'\) return \{\.\.\.shared,status:state\.status\}/);
  assert.match(service,/reviewStage: displayContext\?\.displayStage === "CEO" \? "CEO" : null/);
  assert.match(tracking,/const snapshotStage = displayContext\?\.displayStage === "CEO" \? "CEO" : null/);
});
