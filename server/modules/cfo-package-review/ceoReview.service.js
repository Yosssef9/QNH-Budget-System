import { bulkScopeItems, matchesBulkSnapshot, canMutateCeoPackage } from "./executiveReviewPolicy.js";
import { hasPermission, PERMISSION_CODES } from '../../../shared/permissions/permissionCodes.js';
import { withTransaction } from '../../database/transaction.js';
import { ApiError } from '../../utils/apiError.js';
import { queueNotification } from '../../services/notification.service.js';
import { createWorkflowHistoryRepo } from '../category-packages/categoryPackages.repository.js';
import { captureCfoPackageReturnTotalRepo } from './cfoRevisionTracking.repository.js';
import { createCfoPackageItemReturnSnapshotsRepo, findAnnualCfoReviewFinalizationRepo, countRejectedPurchasingModelsRepo } from './cfoPackageReview.repository.js';
import { getCfoPackageService,getCfoPackageItemDetailService,listCfoPackagesService } from './cfoPackageReview.service.js';
import { getCeoPackageState,getCeoPackageItems,lockExecutiveYear,getCeoYear,updateCeoItem,transitionCeoPackage,releaseCeoReturnedItem,finalizeCeoYear } from './ceoReview.repository.js';

function fail(message,code='CEO_REVIEW_CONFLICT',status=409) { throw new ApiError(status,message,code); }
function requireApproval(access) {
  if (access?.executiveReviewStage !== 'CEO' || !hasPermission(access,PERMISSION_CODES.APPROVE_CEO_CATEGORY_BUDGET_PACKAGES) || !hasPermission(access,PERMISSION_CODES.VIEW_CEO_CATEGORY_BUDGET_PACKAGES)) fail('CEO review permission required','CEO_REVIEW_DENIED',403);
}
function validVersion(current,expected) {return Buffer.isBuffer(expected) && expected.length===8 && current===expected.toString('base64');}
async function lockPackage(transaction,id,allowedState) {
  const initial=await getCeoPackageState(id,transaction);
  if(!initial) fail('Category package not found','CEO_PACKAGE_NOT_FOUND',404);
  const year=await lockExecutiveYear(transaction,initial.financial_year_id);
  const pkg=await getCeoPackageState(id,transaction,true);
  const cfoFinalized=year && await findAnnualCfoReviewFinalizationRepo({financialYearId:year.id},transaction);
  if(!canMutateCeoPackage(pkg,year,cfoFinalized,allowedState)) fail('This package is not editable in CEO review. Wait for CFO submission or refresh the page.');
  return pkg;
}
async function record(transaction,{pkg,yearId,itemId,action,oldStatus,newStatus,note,oldValues,newValues,actorUserId,budgetAccess}) {
  await createWorkflowHistoryRepo(transaction,{
    financial_year_id:yearId??pkg.financial_year_id,
    entity_type:itemId?'CATEGORY_BUDGET_PACKAGE_ITEM':pkg?'CATEGORY_BUDGET_PACKAGE':'FINANCIAL_YEAR',
    entity_id:itemId??pkg?.id??yearId,action,old_status:oldStatus??null,new_status:newStatus??null,note:note??null,
    old_values_json:oldValues?JSON.stringify(oldValues):null,new_values_json:newValues?JSON.stringify(newValues):null,
    user_role_id:budgetAccess?.userRoleId??budgetAccess?.activeUserRoleId??null,
    acting_workspace:budgetAccess?.workspaceType??budgetAccess?.type??null,created_by:actorUserId,
  });
}
const decisionFor=value=>value==='CFO_ACCEPTED'?'ACCEPTED':value==='NEEDS_MODIFICATION'?'NEEDS_MODIFICATION':null;
async function decide(transaction,pkg,item,decision,note,actorUserId,budgetAccess) {
  if(!decision || (decision==='NEEDS_MODIFICATION'&&!note?.trim())) fail('Valid decision and modification reason required','CEO_DECISION_INVALID',400);
  if(item.cfo_review_status!=='CFO_ACCEPTED') fail('Item has not been approved by CFO');
  if(!await updateCeoItem(transaction,{packageId:pkg.id,itemId:item.id,version:Buffer.from(item.row_version,'base64'),decision,note,actorUserId})) fail('Item changed. Refresh before reviewing.');
  await record(transaction,{pkg,itemId:item.id,action:decision==='ACCEPTED'?'CEO_PACKAGE_ITEM_ACCEPTED':'CEO_PACKAGE_ITEM_NEEDS_MODIFICATION',oldStatus:item.ceo_review_status,newStatus:decision,note,oldValues:{note:item.ceo_review_note,reviewedBy:item.ceo_reviewed_by,reviewedAt:item.ceo_reviewed_at},actorUserId,budgetAccess});
}
export async function setCeoPackageItemDecisionService({packageId,packageItemId,payload,actorUserId,budgetAccess}) {
  requireApproval(budgetAccess);
  await withTransaction(async transaction=>{
    const pkg=await lockPackage(transaction,packageId,'IN_REVIEW');
    const item=(await getCeoPackageItems(packageId,transaction)).find(i=>Number(i.id)===Number(packageItemId));
    if(!item||!validVersion(item.row_version,payload.row_version)) fail('Item changed or is not eligible for CEO review');
    await decide(transaction,pkg,item,decisionFor(payload.decision),payload.note,actorUserId,budgetAccess);
  });
  return getCfoPackageItemDetailService({packageId,packageItemId,budgetAccess});
}
export async function bulkDecideCeoItemsService({packageId,payload,actorUserId,budgetAccess},decision) {
  requireApproval(budgetAccess);
  await withTransaction(async transaction=>{
    const pkg=await lockPackage(transaction,packageId,'IN_REVIEW');
    if(!validVersion(pkg.row_version,payload.row_version)) fail('Package changed. Refresh before bulk review.');
    const scope = payload.scope ?? 'PENDING';
    const items = bulkScopeItems(await getCeoPackageItems(packageId,transaction),scope,'ceo_review_status','PENDING');
    if(!matchesBulkSnapshot(items,payload.expected_items ?? payload.expected_pending_items)) fail('Item decisions changed. Refresh before bulk review.');
    for(const item of items) await decide(transaction,pkg,item,decision,decision==='ACCEPTED'?null:payload.note,actorUserId,budgetAccess);
    await record(transaction,{pkg,action:decision==='ACCEPTED'?'CEO_PACKAGE_BULK_ITEMS_ACCEPTED':'CEO_PACKAGE_BULK_ITEMS_NEED_MODIFICATION',note:payload.note,newValues:{scope,affectedCount:items.length,itemIds:items.map(i=>i.id)},actorUserId,budgetAccess});
  });
  return getCfoPackageService({packageId,budgetAccess});
}
export const acceptPendingCeoItemsService=args=>bulkDecideCeoItemsService({...args,payload:{...args.payload,scope:'PENDING'}},'ACCEPTED');
export const markAllCeoPackageItemsNeedModificationService=args=>bulkDecideCeoItemsService({...args,payload:{...args.payload,scope:'PENDING'}},'NEEDS_MODIFICATION');

export async function returnCeoPackageToCategoryManagerService({packageId,payload,actorUserId,budgetAccess}) {
  requireApproval(budgetAccess);
  const result=await withTransaction(async transaction=>{
    const pkg=await lockPackage(transaction,packageId,'IN_REVIEW');
    if(!validVersion(pkg.row_version,payload.row_version)) fail('Package changed. Refresh before returning.');
    const items=await getCeoPackageItems(packageId,transaction);
    const flagged=items.filter(i=>i.ceo_review_status==='NEEDS_MODIFICATION');
    if(!flagged.length||items.some(i=>i.ceo_review_status==='PENDING')) fail('Review all eligible items and mark at least one for modification before returning.','CEO_RETURN_NOT_READY',400);
    // Preserve the preceding CFO approval in workflow history, then open only
    // the flagged lines to the established category correction workflow.
    for(const item of flagged) {
      await record(transaction,{pkg,itemId:item.id,action:'CFO_ITEM_APPROVAL_INVALIDATED_BY_CEO',oldStatus:item.cfo_review_status,newStatus:'NEEDS_MODIFICATION',note:item.ceo_review_note,oldValues:{reviewedBy:item.cfo_reviewed_by,reviewedAt:item.cfo_reviewed_at,note:item.cfo_review_note},actorUserId,budgetAccess});
      await releaseCeoReturnedItem(transaction,{packageId,itemId:item.id,actorUserId,note:`CEO: ${item.ceo_review_note||payload.reason}`.slice(0,1000)});
    }
    await captureCfoPackageReturnTotalRepo(transaction,{packageId,actorUserId,reviewStage:"CEO"});
    await createCfoPackageItemReturnSnapshotsRepo(transaction,{package_id:packageId,reason:payload.reason,actor_user_id:actorUserId,review_stage:"CEO"});
    if(!await transitionCeoPackage(transaction,{packageId,version:payload.row_version,from:'IN_REVIEW',to:'RETURNED',actorUserId,reason:payload.reason})) fail('Package changed during return');
    await record(transaction,{pkg,action:'CATEGORY_PACKAGE_RETURNED_BY_CEO',oldStatus:'IN_REVIEW',newStatus:'RETURNED',note:payload.reason,newValues:{itemIds:flagged.map(i=>i.id)},actorUserId,budgetAccess});
    await record(transaction,{yearId:pkg.financial_year_id,action:'CFO_ANNUAL_PACKAGE_REVIEW_INVALIDATED_BY_CEO',oldStatus:'FINALIZED',newStatus:'REVISION_REQUIRED',note:payload.reason,newValues:{packageId},actorUserId,budgetAccess});
    return {categoryId:pkg.budget_category_id,categoryName:pkg.category_name,financialYear:pkg.financial_year,needsModificationCount:flagged.length};
  });
  await queueNotification({notificationType:'CEO_CATEGORY_PACKAGE_RETURNED',entityType:'CATEGORY_BUDGET_PACKAGE',entityId:packageId,payload:{...result,packageId,reason:payload.reason,returnedBy:actorUserId,actorUserId}});
  return getCfoPackageService({packageId,budgetAccess});
}
export async function completeCeoPackageReviewService({packageId,payload,actorUserId,budgetAccess}) {
  requireApproval(budgetAccess);
  await withTransaction(async transaction=>{
    const pkg=await lockPackage(transaction,packageId,'IN_REVIEW');
    const items=await getCeoPackageItems(packageId,transaction);
    const allRejected=!items.length && (await countRejectedPurchasingModelsRepo({packageId},transaction))>0;
    if((!items.length&&!allRejected)||items.some(i=>i.ceo_review_status!=='ACCEPTED'||i.cfo_review_status!=='CFO_ACCEPTED')) fail('All eligible items must be accepted by CFO and CEO before completion','CEO_PACKAGE_NOT_READY',400);
    if(!await transitionCeoPackage(transaction,{packageId,version:payload.row_version,from:'IN_REVIEW',to:'COMPLETED',actorUserId})) fail('Package changed before completion');
    await record(transaction,{pkg,action:'CATEGORY_PACKAGE_CEO_REVIEW_COMPLETED',oldStatus:'IN_REVIEW',newStatus:'COMPLETED',note:payload.note,actorUserId,budgetAccess});
  });
  return getCfoPackageService({packageId,budgetAccess});
}
export async function reopenCeoPackageReviewService({packageId,payload,actorUserId,budgetAccess}) {
  requireApproval(budgetAccess);
  await withTransaction(async transaction=>{
    const pkg=await lockPackage(transaction,packageId,'COMPLETED');
    if(!await transitionCeoPackage(transaction,{packageId,version:payload.row_version,from:'COMPLETED',to:'IN_REVIEW',actorUserId})) fail('Package changed before reopening');
    await record(transaction,{pkg,action:'CATEGORY_PACKAGE_CEO_REVIEW_REOPENED',oldStatus:'COMPLETED',newStatus:'IN_REVIEW',note:payload.reason,actorUserId,budgetAccess});
  });
  return getCfoPackageService({packageId,budgetAccess});
}
export async function finalizeAnnualCeoPackageReviewService({financialYearId,payload,actorUserId,budgetAccess}) {
  requireApproval(budgetAccess);
  const summary=await withTransaction(async transaction=>{
    const year=await lockExecutiveYear(transaction,financialYearId);
    if(!year?.ceo_review_required||year.status!=='OPEN'||year.ceo_review_finalized_at) fail('Year is not eligible for CEO annual finalization');
    if(!await findAnnualCfoReviewFinalizationRepo({financialYearId},transaction)) fail('CFO must finalize the annual review first');
    const state=await getCeoYear(financialYearId,transaction);
    if(Number(state.package_count)<3||Number(state.completed_count)!==Number(state.package_count)) fail('All category packages must complete both executive reviews','CEO_ANNUAL_REVIEW_NOT_READY',400);
    await finalizeCeoYear(transaction,financialYearId,actorUserId);
    await record(transaction,{yearId:financialYearId,action:'CEO_ANNUAL_PACKAGE_REVIEW_FINALIZED',oldStatus:'OPEN',newStatus:'OPEN',note:payload.note,newValues:{packageCount:state.package_count},actorUserId,budgetAccess});
    return state;
  });
  await queueNotification({notificationType:'CEO_ANNUAL_PACKAGE_REVIEW_FINALIZED',entityType:'FINANCIAL_YEAR',entityId:financialYearId,payload:{financialYear:summary.year,totalPackageCount:summary.package_count,finalizedBy:actorUserId,actorUserId}});
  return listCfoPackagesService({financialYearId,budgetAccess});
}
