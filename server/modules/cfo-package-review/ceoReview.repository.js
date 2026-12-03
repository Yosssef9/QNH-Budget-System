import { ceoVisiblePackageSql } from "./executiveReviewPolicy.js";
import { poolPromise, sql } from '../../config/db.js';
import { createRequest } from '../../utils/createRequest.js';
import { hasPositiveApprovedPackageDemandSql } from '../category-packages/approvedPackageDemand.sql.js';
import { hasPurchasingEligibleModelSql } from '../category-packages/purchasingExclusion.sql.js';

const request = async transaction => createRequest(await poolPromise, transaction);
export const cfoFinalizationValidSql = alias => `NOT EXISTS (
  SELECT 1 FROM dbo.BS_budget_workflow_history AS invalidated
  WHERE invalidated.financial_year_id = ${alias}.financial_year_id
    AND invalidated.entity_type = 'FINANCIAL_YEAR'
    AND invalidated.entity_id = ${alias}.financial_year_id
    AND invalidated.action = 'CFO_ANNUAL_PACKAGE_REVIEW_INVALIDATED_BY_CEO'
    AND invalidated.id > ${alias}.id
)`;

export async function lockExecutiveYear(transaction, yearId) {
  const result = await (await request(transaction)).input('yearId', sql.Int, yearId).query(`
    SELECT id, year, status, ceo_review_required, ceo_review_finalized_at, ceo_review_finalized_by
    FROM dbo.BS_financial_years WITH (UPDLOCK, HOLDLOCK) WHERE id=@yearId`);
  return result.recordset[0] || null;
}
export async function getCeoYear(yearId, transaction=null) {
  const result = await (await request(transaction)).input('yearId', sql.Int, yearId).query(`
    SELECT fy.id, fy.year, fy.status, fy.ceo_review_required, fy.ceo_review_finalized_at, fy.ceo_review_finalized_by,
           actor.USER_NAME AS ceo_review_finalized_by_name,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id) AS package_count,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND p.ceo_review_state='COMPLETED' AND p.status='CFO_REVIEW_COMPLETED') AS completed_count,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND p.ceo_submitted_at IS NOT NULL) AS submitted_count,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND ${ceoVisiblePackageSql('p')}) AS visible_count,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND p.ceo_review_state='IN_REVIEW') AS in_review_count,
           (SELECT COUNT(*) FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND p.ceo_review_state='RETURNED') AS returned_count
    FROM dbo.BS_financial_years fy LEFT JOIN dbo.users actor ON actor.USER_ID=fy.ceo_review_finalized_by WHERE fy.id=@yearId`);
  return result.recordset[0] || null;
}
export async function getCeoPackageState(packageId, transaction=null, lock=false) {
  const result = await (await request(transaction)).input('packageId', sql.BigInt, packageId).query(`
    SELECT p.*, fy.status AS financial_year_status, fy.year AS financial_year, fy.ceo_review_required,
      fy.ceo_review_finalized_at, fy.ceo_review_finalized_by,
      finalActor.USER_NAME AS ceo_review_finalized_by_name,
      submitActor.USER_NAME AS ceo_submitted_by_name, returnActor.USER_NAME AS ceo_returned_by_name,
      completeActor.USER_NAME AS ceo_completed_by_name, c.name AS category_name
    FROM dbo.BS_category_budget_packages p ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    JOIN dbo.BS_financial_years fy ON fy.id=p.financial_year_id
    JOIN dbo.BS_budget_categories c ON c.id=p.budget_category_id
    LEFT JOIN dbo.users finalActor ON finalActor.USER_ID=fy.ceo_review_finalized_by
    LEFT JOIN dbo.users submitActor ON submitActor.USER_ID=p.ceo_submitted_by
    LEFT JOIN dbo.users returnActor ON returnActor.USER_ID=p.ceo_returned_by
    LEFT JOIN dbo.users completeActor ON completeActor.USER_ID=p.ceo_completed_by
    WHERE p.id=@packageId`);
  const p=result.recordset[0];
  return p ? {...p,row_version:Buffer.from(p.row_version).toString('base64')} : null;
}
export async function getCeoPackageItems(packageId, transaction=null, eligibleOnly=true) {
  const result=await (await request(transaction)).input('packageId',sql.BigInt,packageId).query(`
    SELECT packageItem.id, packageItem.ceo_review_status, packageItem.ceo_review_note,
      packageItem.ceo_reviewed_at, packageItem.ceo_reviewed_by, actor.USER_NAME AS ceo_reviewed_by_name,
      packageItem.cfo_review_status, packageItem.cfo_review_note, packageItem.cfo_reviewed_by, packageItem.cfo_reviewed_at,
      cfoActor.USER_NAME AS cfo_reviewed_by_name, packageItem.row_version
    FROM dbo.BS_category_budget_package_items packageItem
    LEFT JOIN dbo.users actor ON actor.USER_ID=packageItem.ceo_reviewed_by
    LEFT JOIN dbo.users cfoActor ON cfoActor.USER_ID=packageItem.cfo_reviewed_by
    WHERE packageItem.category_budget_package_id=@packageId AND packageItem.is_active=1
    ${eligibleOnly ? `AND ${hasPositiveApprovedPackageDemandSql('packageItem')} AND ${hasPurchasingEligibleModelSql('packageItem')}` : ''}
    ORDER BY packageItem.id`);
  return result.recordset.map(r=>({...r,row_version:Buffer.from(r.row_version).toString('base64')}));
}
export async function getCeoSubItemPackageId(subItemId) {
  const result=await (await request()).input('id',sql.BigInt,subItemId).query(`SELECT i.category_budget_package_id AS id FROM dbo.BS_category_budget_package_sub_items s JOIN dbo.BS_category_budget_package_items i ON i.id=s.category_budget_package_item_id WHERE s.id=@id`);
  return result.recordset[0]?.id || null;
}
export async function updateCeoItem(transaction,{packageId,itemId,version,decision,note,actorUserId}) {
  const result=await (await request(transaction)).input('packageId',sql.BigInt,packageId).input('itemId',sql.BigInt,itemId)
    .input('version',sql.Binary(8),version).input('decision',sql.VarChar(30),decision).input('note',sql.NVarChar(1000),note).input('actor',sql.Int,actorUserId).query(`
    UPDATE dbo.BS_category_budget_package_items SET ceo_review_status=@decision, ceo_review_note=@note, ceo_reviewed_at=SYSUTCDATETIME(), ceo_reviewed_by=@actor
    OUTPUT inserted.id WHERE id=@itemId AND category_budget_package_id=@packageId AND row_version=@version AND is_active=1`);
  return result.recordset[0] || null;
}
export async function transitionCeoPackage(transaction,{packageId,version,from,to,actorUserId,reason=null}) {
  const extra = to==='COMPLETED' ? ', ceo_completed_at=SYSUTCDATETIME(), ceo_completed_by=@actor'
    : to==='IN_REVIEW' ? ', ceo_completed_at=NULL, ceo_completed_by=NULL'
    : `, ceo_returned_at=SYSUTCDATETIME(),ceo_returned_by=@actor,ceo_return_reason=@reason,executive_return_stage='CEO',
      status='RETURNED_BY_CFO',return_reason=LEFT(CONCAT(N'CEO: ',@reason),1000),returned_at=SYSUTCDATETIME(),returned_by_cfo=@actor,cfo_review_completed_at=NULL,cfo_review_completed_by=NULL,ceo_completed_at=NULL,ceo_completed_by=NULL`;
  const result=await (await request(transaction)).input('id',sql.BigInt,packageId).input('version',sql.Binary(8),version)
    .input('from',sql.VarChar(20),from).input('to',sql.VarChar(20),to).input('actor',sql.Int,actorUserId).input('reason',sql.NVarChar(1000),reason).query(`
    UPDATE dbo.BS_category_budget_packages SET ceo_review_state=@to ${extra}, updated_by=@actor,updated_at=SYSUTCDATETIME()
    OUTPUT inserted.id WHERE id=@id AND row_version=@version AND ceo_review_state=@from AND status='CFO_REVIEW_COMPLETED'`);
  return result.recordset[0] || null;
}
// Only the CEO-flagged lines enter the existing CM/Purchasing/CFO correction path.
export async function releaseCeoReturnedItem(transaction,{packageId,itemId,actorUserId,note}) {
  await (await request(transaction)).input('id',sql.BigInt,itemId).input('packageId',sql.BigInt,packageId)
    .input('actor',sql.Int,actorUserId).input('note',sql.NVarChar(1000),note).query(`
    UPDATE dbo.BS_category_budget_package_items SET cfo_review_status='NEEDS_MODIFICATION',cfo_review_note=@note,
      updated_by=@actor,updated_at=SYSUTCDATETIME()
    WHERE id=@id AND category_budget_package_id=@packageId AND ceo_review_status='NEEDS_MODIFICATION'`);
}
// CFO may request further changes during the correction cycle. Any affected
// prior CEO acceptance is invalidated without altering the audit history.
export async function invalidateCeoItemAcceptance(transaction,itemId) {
  await (await request(transaction)).input('id',sql.BigInt,itemId).query(`
    UPDATE dbo.BS_category_budget_package_items SET ceo_review_status='PENDING',ceo_review_note=NULL,ceo_reviewed_at=NULL,ceo_reviewed_by=NULL
    WHERE id=@id AND ceo_review_status='ACCEPTED'`);
}
export async function handoffToCeo(transaction,yearId,actorUserId) {
  await (await request(transaction)).input('yearId',sql.Int,yearId).input('actor',sql.Int,actorUserId).query(`
    UPDATE i SET ceo_review_status='PENDING',ceo_review_note=NULL,ceo_reviewed_at=NULL,ceo_reviewed_by=NULL
    FROM dbo.BS_category_budget_package_items i JOIN dbo.BS_category_budget_packages p ON p.id=i.category_budget_package_id
    WHERE p.financial_year_id=@yearId AND p.ceo_review_state='RETURNED' AND i.ceo_review_status='NEEDS_MODIFICATION';
    UPDATE p SET ceo_review_state='IN_REVIEW',ceo_submitted_at=SYSUTCDATETIME(),ceo_submitted_by=@actor
    FROM dbo.BS_category_budget_packages p JOIN dbo.BS_financial_years fy ON fy.id=p.financial_year_id
    WHERE p.financial_year_id=@yearId AND fy.ceo_review_required=1 AND p.status='CFO_REVIEW_COMPLETED' AND p.ceo_review_state IN ('WAITING','RETURNED');`);
}
export async function finalizeCeoYear(transaction,yearId,actorUserId) {
  await (await request(transaction)).input('yearId',sql.Int,yearId).input('actor',sql.Int,actorUserId).query(`
    UPDATE dbo.BS_financial_years SET ceo_review_finalized_at=SYSUTCDATETIME(),ceo_review_finalized_by=@actor
    WHERE id=@yearId AND status='OPEN' AND ceo_review_finalized_at IS NULL AND ceo_review_required=1`);
}
