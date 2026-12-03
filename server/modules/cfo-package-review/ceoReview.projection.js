import { isCeoPackageVisible, canMutateCeoPackage, ceoDisplayStage, projectExecutiveItem } from "./executiveReviewPolicy.js";
import { ApiError } from '../../utils/apiError.js';
import { getCeoYear, getCeoPackageState, getCeoPackageItems } from './ceoReview.repository.js';
import { findAnnualCfoReviewFinalizationRepo } from './cfoPackageReview.repository.js';

export const isCeoReview = access => access?.executiveReviewStage === 'CEO';
export function assertCeoPackageVisible(pkg) {
  if (!isCeoPackageVisible(pkg)) throw new ApiError(404,'Package is not available in CEO review','CEO_PACKAGE_NOT_AVAILABLE');
  return pkg;
}

/** Resolve the current presentation stage from the same valid handoff used by approval guards. */
export async function getCeoDisplayContext(packageId, knownState = null) {
  const state = assertCeoPackageVisible(knownState ?? await getCeoPackageState(packageId));
  const cfoFinalized = await findAnnualCfoReviewFinalizationRepo({financialYearId:state.financial_year_id});
  return {state, cfoFinalized, displayStage:ceoDisplayStage(cfoFinalized)};
}

export async function projectCeoYears(years) {
  return (await Promise.all(years.map(async year => {
    const state = await getCeoYear(year.id);
    if (!state?.ceo_review_required) return null;
    const cfoFinalized = await findAnnualCfoReviewFinalizationRepo({financialYearId:year.id});
    const displayStage = ceoDisplayStage(cfoFinalized);
    const progress = displayStage === 'CEO' ? {
      completed_package_count:Number(state.completed_count), in_review_package_count:Number(state.in_review_count), returned_package_count:Number(state.returned_count),
    } : {};
    return {...year, ...progress, review_package_count:Number(state.visible_count),
      cfo_review_finalized_at:state.ceo_review_finalized_at, cfo_review_finalized_by:state.ceo_review_finalized_by,
      cfo_review_finalized_by_name:state.ceo_review_finalized_by_name,
      ceo_review_finalized_at:state.ceo_review_finalized_at ?? null,
      ceo_returned_package_count:Number(state.returned_count || 0),
      cfo_handoff_ready:Boolean(cfoFinalized), review_display_stage:displayStage};
  }))).filter(Boolean);
}

function projectPackageFields(pkg, {state, cfoFinalized, displayStage}) {
  const shared = {...pkg, review_display_stage:displayStage, ceo_review_state:state.ceo_review_state, cfo_source_status:state.status,
    financial_year_cfo_review_finalized_at:state.ceo_review_finalized_at, financial_year_cfo_review_finalized_by:state.ceo_review_finalized_by,
    financial_year_cfo_review_finalized_by_name:state.ceo_review_finalized_by_name,
    upstream_cfo_submitted_at:pkg.submitted_to_cfo_at};
  // Before handoff (also during correction cycles), retain the actual upstream
  // package status, review timestamps, and return reason. CEO finalization fields
  // above remain independent and are never replaced with CFO's finalization.
  if (displayStage === 'CFO') return {...shared,status:state.status};
  const status = state.ceo_review_state === 'COMPLETED' ? 'CFO_REVIEW_COMPLETED' : state.ceo_review_state === 'RETURNED' ? 'RETURNED_BY_CFO' :
    canMutateCeoPackage(state,{...state,status:state.financial_year_status},cfoFinalized) ? 'IN_CFO_REVIEW' : 'WAITING_FOR_CFO';
  return {...shared,status,
    submitted_to_cfo_by:state.ceo_submitted_by,submitted_to_cfo_by_name:state.ceo_submitted_by_name,submitted_to_cfo_at:state.ceo_submitted_at,
    returned_by_cfo:state.ceo_returned_by,returned_by_cfo_name:state.ceo_returned_by_name,returned_at:state.ceo_returned_at,return_reason:state.ceo_return_reason,
    cfo_review_completed_at:state.ceo_completed_at,cfo_review_completed_by:state.ceo_completed_by,cfo_review_completed_by_name:state.ceo_completed_by_name};
}

export async function projectCeoQueue(rows) {
  return (await Promise.all(rows.map(async row => {
    const state = await getCeoPackageState(row.id);
    if (!isCeoPackageVisible(state)) return null;
    const context = await getCeoDisplayContext(row.id, state);
    const fields = projectPackageFields(row, context);
    if (context.displayStage === 'CFO') return fields;
    const items = await getCeoPackageItems(row.id);
    return {...fields,summary:{...row.summary, upstream_cfo_accepted_items:row.summary.accepted_items, upstream_cfo_pending_items:row.summary.pending_items, upstream_cfo_needs_modification_items:row.summary.needs_modification_items,
      pending_items:items.filter(i=>i.ceo_review_status==='PENDING').length,
      accepted_items:items.filter(i=>i.ceo_review_status==='ACCEPTED').length,
      needs_modification_items:items.filter(i=>i.ceo_review_status==='NEEDS_MODIFICATION').length}};
  }))).filter(Boolean);
}

export async function projectCeoPackageDetail(detail) {
  const context = await getCeoDisplayContext(detail.package.id);
  const rows = await getCeoPackageItems(detail.package.id,null,false);
  const byId = new Map(rows.map(i=>[Number(i.id),i]));
  const project = (item,id) => projectExecutiveItem(item,byId.get(Number(id)),context.displayStage);
  return {...detail,package:{...projectPackageFields(detail.package,context),items:detail.package.items.map(i=>project(i,i.id))},
    departmentView:{...detail.departmentView,departments:detail.departmentView.departments.map(d=>({...d,items:d.items.map(i=>project(i,i.package_item_id))}))}};
}

export async function projectCeoItemDetail(detail,packageId,itemId) {
  const context = await getCeoDisplayContext(packageId);
  const review = (await getCeoPackageItems(packageId,null,false)).find(i=>Number(i.id)===Number(itemId));
  return {...detail,review_display_stage:context.displayStage,package_item:projectExecutiveItem(detail.package_item,review,context.displayStage)};
}

export async function projectCeoComparison(detail,packageId,itemId,context) {
  const {state,displayStage} = context ?? await getCeoDisplayContext(packageId);
  if (!detail.summary) return {...detail,review_display_stage:displayStage};
  const review = (await getCeoPackageItems(packageId,null,false)).find(i=>Number(i.id)===Number(itemId));
  const summary = projectExecutiveItem(detail.summary,review,displayStage);
  return {...detail,review_display_stage:displayStage,summary:displayStage === 'CFO' ? summary : {
    ...summary,package_return_reason:state.ceo_return_reason,package_returned_at:state.ceo_returned_at}};
}
