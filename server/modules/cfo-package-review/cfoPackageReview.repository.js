import { ceoVisiblePackageSql } from "./executiveReviewPolicy.js";
import { cfoFinalizationValidSql } from "./ceoReview.repository.js";
import { poolPromise, sql } from "../../config/db.js";
import { createRequest } from "../../utils/createRequest.js";
import { hasPositiveApprovedPackageDemandSql } from "../category-packages/approvedPackageDemand.sql.js";
import { hasPurchasingEligibleModelSql, isPurchasingModelIncludedSql } from "../category-packages/purchasingExclusion.sql.js";
import {
  CATEGORY_PACKAGE_ITEM_CFO_STATUS,
  CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS,
  CATEGORY_PACKAGE_STATUS,
} from "./cfoPackageReview.constants.js";

function requestFor(transaction) {
  return new sql.Request(transaction);
}

function bufferRowVersion(rowVersion) {
  return rowVersion ? Buffer.from(rowVersion).toString("base64") : null;
}

function mapPackageRowVersion(row) {
  if (!row) return null;
  return {
    ...row,
    row_version: bufferRowVersion(row.row_version),
  };
}

export async function listCfoPackagesRepo({ financialYearId = null, includeCeo = false } = {}) {
  const pool = await poolPromise;
  const result = await createRequest(pool)
    .input("financialYearId", sql.Int, financialYearId)
    .query(`
    WITH packageItemSummary AS (
      SELECT
        packageItem.category_budget_package_id,
        COUNT(*) AS package_item_count,
        SUM(CASE WHEN packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.PENDING_CFO_REVIEW}' THEN 1 ELSE 0 END) AS pending_item_count,
        SUM(CASE WHEN packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.CFO_ACCEPTED}' THEN 1 ELSE 0 END) AS accepted_item_count,
        SUM(CASE WHEN packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.NEEDS_MODIFICATION}' THEN 1 ELSE 0 END) AS needs_modification_item_count
      FROM dbo.BS_category_budget_package_items AS packageItem
      WHERE packageItem.is_active = 1
        AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")}
      GROUP BY packageItem.category_budget_package_id
    ),
    purchasingRejections AS (
      SELECT pkg.id AS package_id, COUNT(1) AS purchasing_rejected_count
      FROM dbo.BS_category_budget_packages AS pkg
      INNER JOIN dbo.BS_category_budget_package_sub_item_price_reviews AS r
        ON r.category_budget_package_id = pkg.id
       AND r.review_round = pkg.purchasing_review_round AND r.status = 'REJECTED'
      GROUP BY pkg.id
    ),
    quantitySummary AS (
      SELECT
        pkg.id AS package_id,
        COALESCE(SUM(item.requested_quantity), 0) AS requested_quantity,
        COALESCE(SUM(item.category_approved_quantity), 0) AS approved_quantity
      FROM dbo.BS_category_budget_packages AS pkg
      INNER JOIN dbo.BS_department_budgets AS db
        ON db.financial_year_id = pkg.financial_year_id
      INNER JOIN dbo.BS_department_category_budgets AS dcb
        ON dcb.department_budget_id = db.id
       AND dcb.budget_category_id = pkg.budget_category_id
       AND dcb.status = 'CATEGORY_REVIEW_COMPLETED'
      INNER JOIN dbo.BS_department_category_budget_items AS item
        ON item.department_category_budget_id = dcb.id
       AND item.is_active = 1
       AND item.review_status = 'CATEGORY_REVIEW_COMPLETED'
      GROUP BY pkg.id
    ),
    packageSubItemSummary AS (
      SELECT
        packageItem.category_budget_package_id,
        COALESCE(SUM(subItem.quantity), 0) AS allocated_quantity,
        COALESCE(SUM(subItem.quantity * subItem.unit_price), 0) AS estimated_total
      FROM dbo.BS_category_budget_package_items AS packageItem
      INNER JOIN dbo.BS_category_budget_package_sub_items AS subItem
        ON subItem.category_budget_package_item_id = packageItem.id
       AND subItem.is_active = 1
        AND ${isPurchasingModelIncludedSql("subItem")}
      WHERE packageItem.is_active = 1
        AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")}
      GROUP BY packageItem.category_budget_package_id
    ),
    departmentCoverage AS (
      SELECT
        pkg.id AS package_id,
        COUNT(1) AS total_department_count,
        SUM(CASE WHEN dcb.status <> 'DRAFT' THEN 1 ELSE 0 END) AS submitted_department_count,
        SUM(CASE WHEN dcb.status = 'DRAFT' THEN 1 ELSE 0 END) AS not_submitted_department_count,
        SUM(CASE WHEN dcb.status = 'IN_CATEGORY_REVIEW' THEN 1 ELSE 0 END) AS in_review_department_count,
        SUM(CASE WHEN dcb.status = 'CATEGORY_REVIEW_COMPLETED' THEN 1 ELSE 0 END) AS completed_department_count
      FROM dbo.BS_category_budget_packages AS pkg
      INNER JOIN dbo.BS_department_budgets AS db
        ON db.financial_year_id = pkg.financial_year_id
      INNER JOIN dbo.BS_department_category_budgets AS dcb
        ON dcb.department_budget_id = db.id
       AND dcb.budget_category_id = pkg.budget_category_id
      INNER JOIN dbo.BS_departments AS dept
        ON dept.id = db.department_id
      WHERE dept.is_active = 1
      GROUP BY pkg.id
    )
    SELECT
      finalized.finalized_at AS financial_year_cfo_review_finalized_at,
      finalized.created_by AS financial_year_cfo_review_finalized_by,
      finalizedUser.USER_NAME AS financial_year_cfo_review_finalized_by_name,
      pkg.id,
      pkg.financial_year_id,
      fy.year AS financial_year,
      fy.status AS financial_year_status,
      pkg.budget_category_id,
      category.name AS category_name,
      category.category_code,
      pkg.status,
      pkg.ceo_review_state, pkg.executive_return_stage,
      pkg.submitted_to_cfo_by,
      submittedUser.USER_NAME AS submitted_to_cfo_by_name,
      pkg.submitted_to_cfo_at,
      pkg.returned_by_cfo,
      returnedUser.USER_NAME AS returned_by_cfo_name,
      pkg.returned_at,
      pkg.return_reason,
      pkg.cfo_review_completed_by,
      completedUser.USER_NAME AS cfo_review_completed_by_name,
      pkg.cfo_review_completed_at,
      pkg.row_version,
      COALESCE(packageItemSummary.package_item_count, 0) AS package_item_count,
      COALESCE(purchasingRejections.purchasing_rejected_count, 0) AS purchasing_rejected_count,
      COALESCE(packageItemSummary.pending_item_count, 0) AS pending_item_count,
      COALESCE(packageItemSummary.accepted_item_count, 0) AS accepted_item_count,
      COALESCE(packageItemSummary.needs_modification_item_count, 0) AS needs_modification_item_count,
      COALESCE(quantitySummary.requested_quantity, 0) AS requested_quantity,
      COALESCE(quantitySummary.approved_quantity, 0) AS approved_quantity,
      COALESCE(packageSubItemSummary.allocated_quantity, 0) AS allocated_quantity,
      COALESCE(packageSubItemSummary.estimated_total, 0) AS estimated_total,
      COALESCE(departmentCoverage.total_department_count, 0) AS total_department_count,
      COALESCE(departmentCoverage.submitted_department_count, 0) AS submitted_department_count,
      COALESCE(departmentCoverage.not_submitted_department_count, 0) AS not_submitted_department_count,
      COALESCE(departmentCoverage.in_review_department_count, 0) AS in_review_department_count,
      COALESCE(departmentCoverage.completed_department_count, 0) AS completed_department_count
    FROM dbo.BS_category_budget_packages AS pkg
    INNER JOIN dbo.BS_financial_years AS fy
      ON fy.id = pkg.financial_year_id
    INNER JOIN dbo.BS_budget_categories AS category
      ON category.id = pkg.budget_category_id
    OUTER APPLY (
      SELECT TOP 1 history.created_at AS finalized_at, history.created_by
      FROM dbo.BS_budget_workflow_history AS history
      WHERE history.financial_year_id = pkg.financial_year_id
        AND history.entity_type = 'FINANCIAL_YEAR'
        AND history.entity_id = pkg.financial_year_id
        AND history.action = '${CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ANNUAL_REVIEW_FINALIZED}'
        AND ${cfoFinalizationValidSql('history')}
      ORDER BY history.created_at DESC, history.id DESC
    ) AS finalized
    LEFT JOIN dbo.users AS finalizedUser
      ON finalizedUser.USER_ID = finalized.created_by
    LEFT JOIN dbo.users AS submittedUser
      ON submittedUser.USER_ID = pkg.submitted_to_cfo_by
    LEFT JOIN dbo.users AS returnedUser
      ON returnedUser.USER_ID = pkg.returned_by_cfo
    LEFT JOIN dbo.users AS completedUser
      ON completedUser.USER_ID = pkg.cfo_review_completed_by
    LEFT JOIN packageItemSummary
      ON packageItemSummary.category_budget_package_id = pkg.id
    LEFT JOIN purchasingRejections
      ON purchasingRejections.package_id = pkg.id
    LEFT JOIN quantitySummary
      ON quantitySummary.package_id = pkg.id
    LEFT JOIN packageSubItemSummary
      ON packageSubItemSummary.category_budget_package_id = pkg.id
    LEFT JOIN departmentCoverage
      ON departmentCoverage.package_id = pkg.id
    WHERE (pkg.status IN (
      '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}',
      '${CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO}',
      '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}'
    )
      ${includeCeo ? "OR pkg.ceo_submitted_at IS NOT NULL" : ""})
      AND (@financialYearId IS NULL OR pkg.financial_year_id = @financialYearId)
    ORDER BY
      fy.year DESC,
      CASE pkg.status
        WHEN '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}' THEN 0
        WHEN '${CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO}' THEN 1
        ELSE 2
      END,
      pkg.submitted_to_cfo_at DESC,
      category.name;
  `);

  return result.recordset.map((row) => ({
    ...row,
    row_version: bufferRowVersion(row.row_version),
  }));
}

export async function listCfoFinancialYearsRepo() {
  const pool = await poolPromise;
  const result = await createRequest(pool).query(`
    WITH packageSummary AS (
      SELECT
        pkg.financial_year_id,
        COUNT(*) AS package_count,
        SUM(
          CASE
            WHEN pkg.status IN (
              '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}',
              '${CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO}',
              '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}'
            )
            THEN 1
            ELSE 0
          END
        ) AS review_package_count,
        SUM(CASE WHEN pkg.status = '${CATEGORY_PACKAGE_STATUS.IN_PURCHASING_REVIEW}' THEN 1 ELSE 0 END) AS purchasing_in_review_package_count,
        SUM(CASE WHEN pkg.status = '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}' THEN 1 ELSE 0 END) AS completed_package_count,
        SUM(CASE WHEN pkg.status = '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}' THEN 1 ELSE 0 END) AS in_review_package_count,
        SUM(CASE WHEN pkg.status = '${CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO}' THEN 1 ELSE 0 END) AS returned_package_count,
        SUM(CASE WHEN pkg.ceo_review_state = 'RETURNED' THEN 1 ELSE 0 END) AS ceo_returned_package_count
      FROM dbo.BS_category_budget_packages AS pkg
      GROUP BY pkg.financial_year_id
    )
    SELECT
      fy.id,
      fy.year,
      fy.status,
      fy.ceo_review_required,
      fy.ceo_review_finalized_at,
      COALESCE(packageSummary.ceo_returned_package_count, 0) AS ceo_returned_package_count,
      COALESCE(packageSummary.package_count, 0) AS package_count,
      COALESCE(packageSummary.review_package_count, 0) AS review_package_count,
      COALESCE(packageSummary.purchasing_in_review_package_count, 0) AS purchasing_in_review_package_count,
      COALESCE(packageSummary.completed_package_count, 0) AS completed_package_count,
      COALESCE(packageSummary.in_review_package_count, 0) AS in_review_package_count,
      COALESCE(packageSummary.returned_package_count, 0) AS returned_package_count,
      finalized.created_at AS cfo_review_finalized_at,
      finalized.created_by AS cfo_review_finalized_by,
      finalizedUser.USER_NAME AS cfo_review_finalized_by_name
    FROM dbo.BS_financial_years AS fy
    LEFT JOIN packageSummary
      ON packageSummary.financial_year_id = fy.id
    OUTER APPLY (
      SELECT TOP 1 history.created_at, history.created_by
      FROM dbo.BS_budget_workflow_history AS history
      WHERE history.financial_year_id = fy.id
        AND history.entity_type = 'FINANCIAL_YEAR'
        AND history.entity_id = fy.id
        AND history.action = '${CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ANNUAL_REVIEW_FINALIZED}'
        AND ${cfoFinalizationValidSql('history')}
      ORDER BY history.created_at DESC, history.id DESC
    ) AS finalized
    LEFT JOIN dbo.users AS finalizedUser
      ON finalizedUser.USER_ID = finalized.created_by
    WHERE EXISTS (
      SELECT 1
      FROM dbo.BS_category_budget_packages AS pkg
      WHERE pkg.financial_year_id = fy.id
    )
    ORDER BY
      CASE WHEN fy.status IN ('OPEN', 'PRE_CLOSING') THEN 0 ELSE 1 END,
      fy.year DESC;
  `);

  return result.recordset;
}

export async function findCfoPackageByIdRepo({ packageId }, transaction = null) {
  const pool = await poolPromise;
  const request = createRequest(pool, transaction);
  const result = await request.input("packageId", sql.BigInt, packageId).query(`
    SELECT TOP 1
      finalized.finalized_at AS financial_year_cfo_review_finalized_at,
      finalized.created_by AS financial_year_cfo_review_finalized_by,
      finalizedUser.USER_NAME AS financial_year_cfo_review_finalized_by_name,
      pkg.id,
      pkg.financial_year_id,
      pkg.budget_category_id,
      pkg.status,
      pkg.ceo_review_state, pkg.executive_return_stage,
      pkg.submitted_to_cfo_by,
      submittedUser.USER_NAME AS submitted_to_cfo_by_name,
      pkg.submitted_to_cfo_at,
      pkg.returned_by_cfo,
      returnedUser.USER_NAME AS returned_by_cfo_name,
      pkg.returned_at,
      pkg.return_reason,
      pkg.cfo_review_completed_by,
      completedUser.USER_NAME AS cfo_review_completed_by_name,
      pkg.cfo_review_completed_at,
      pkg.row_version,
      fy.year AS financial_year,
      fy.status AS financial_year_status,
      category.name AS category_name,
      category.category_code,
      window.id AS submission_window_id,
      window.status AS submission_window_status,
      window.closed_at AS submission_window_closed_at,
      window.close_reason AS submission_window_close_reason,
      COALESCE(departmentCoverage.total_department_count, 0) AS total_department_count,
      COALESCE(departmentCoverage.submitted_department_count, 0) AS submitted_department_count,
      COALESCE(departmentCoverage.not_submitted_department_count, 0) AS not_submitted_department_count,
      COALESCE(departmentCoverage.in_review_department_count, 0) AS in_review_department_count,
      COALESCE(departmentCoverage.completed_department_count, 0) AS completed_department_count
    FROM dbo.BS_category_budget_packages AS pkg
    INNER JOIN dbo.BS_financial_years AS fy
      ON fy.id = pkg.financial_year_id
    INNER JOIN dbo.BS_budget_categories AS category
      ON category.id = pkg.budget_category_id
    OUTER APPLY (
      SELECT
        COUNT(1) AS total_department_count,
        SUM(CASE WHEN dcb.status <> 'DRAFT' THEN 1 ELSE 0 END) AS submitted_department_count,
        SUM(CASE WHEN dcb.status = 'DRAFT' THEN 1 ELSE 0 END) AS not_submitted_department_count,
        SUM(CASE WHEN dcb.status = 'IN_CATEGORY_REVIEW' THEN 1 ELSE 0 END) AS in_review_department_count,
        SUM(CASE WHEN dcb.status = 'CATEGORY_REVIEW_COMPLETED' THEN 1 ELSE 0 END) AS completed_department_count
      FROM dbo.BS_department_budgets AS db
      INNER JOIN dbo.BS_department_category_budgets AS dcb
        ON dcb.department_budget_id = db.id
       AND dcb.budget_category_id = pkg.budget_category_id
      INNER JOIN dbo.BS_departments AS dept
        ON dept.id = db.department_id
      WHERE db.financial_year_id = pkg.financial_year_id
        AND dept.is_active = 1
    ) AS departmentCoverage
    OUTER APPLY (
      SELECT TOP 1 history.created_at AS finalized_at, history.created_by
      FROM dbo.BS_budget_workflow_history AS history
      WHERE history.financial_year_id = pkg.financial_year_id
        AND history.entity_type = 'FINANCIAL_YEAR'
        AND history.entity_id = pkg.financial_year_id
        AND history.action = '${CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ANNUAL_REVIEW_FINALIZED}'
        AND ${cfoFinalizationValidSql('history')}
      ORDER BY history.created_at DESC, history.id DESC
    ) AS finalized
    LEFT JOIN dbo.users AS finalizedUser
      ON finalizedUser.USER_ID = finalized.created_by
    LEFT JOIN dbo.BS_category_submission_windows AS window
      ON window.financial_year_id = pkg.financial_year_id
     AND window.budget_category_id = pkg.budget_category_id
    LEFT JOIN dbo.users AS submittedUser
      ON submittedUser.USER_ID = pkg.submitted_to_cfo_by
    LEFT JOIN dbo.users AS returnedUser
      ON returnedUser.USER_ID = pkg.returned_by_cfo
    LEFT JOIN dbo.users AS completedUser
      ON completedUser.USER_ID = pkg.cfo_review_completed_by
    WHERE pkg.id = @packageId;
  `);

  return mapPackageRowVersion(result.recordset[0]);
}

export async function findPackageItemForCfoRepo(
  { packageId, packageItemId },
  transaction = null,
) {
  const pool = await poolPromise;
  const request = createRequest(pool, transaction);
  const result = await request
    .input("packageId", sql.BigInt, packageId)
    .input("packageItemId", sql.BigInt, packageItemId).query(`
      SELECT TOP 1
        packageItem.id,
        packageItem.category_budget_package_id,
        packageItem.catalog_item_id,
        packageItem.cfo_review_status,
        packageItem.cfo_review_note,
        packageItem.cfo_reviewed_by,
        packageItem.cfo_reviewed_at,
        packageItem.row_version,
        pkg.financial_year_id,
        fy.status AS financial_year_status,
        pkg.budget_category_id,
        pkg.status AS package_status,
        pkg.row_version AS package_row_version,
        category.name AS category_name,
        category.category_code,
        COALESCE(packageItem.catalog_item_name_snapshot, catalog.name) AS catalog_item_name,
        COALESCE(packageItem.catalog_item_code_snapshot, catalog.item_code) AS catalog_item_code
      FROM dbo.BS_category_budget_package_items AS packageItem WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.BS_category_budget_packages AS pkg WITH (UPDLOCK, HOLDLOCK)
        ON pkg.id = packageItem.category_budget_package_id
      INNER JOIN dbo.BS_financial_years AS fy
        ON fy.id = pkg.financial_year_id
      INNER JOIN dbo.BS_budget_categories AS category
        ON category.id = pkg.budget_category_id
      INNER JOIN dbo.BS_budget_catalog_items AS catalog
        ON catalog.id = packageItem.catalog_item_id
      WHERE packageItem.id = @packageItemId
        AND packageItem.category_budget_package_id = @packageId
        AND packageItem.is_active = 1
        AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")};
    `);

  const row = result.recordset[0] || null;
  if (!row) return null;
  return {
    ...row,
    row_version: bufferRowVersion(row.row_version),
    package_row_version: bufferRowVersion(row.package_row_version),
  };
}

export async function updatePackageItemCfoDecisionRepo(transaction, payload) {
  const result = await requestFor(transaction)
    .input("packageItemId", sql.BigInt, payload.package_item_id)
    .input("rowVersion", sql.Binary(8), payload.row_version)
    .input("decision", sql.VarChar(40), payload.decision)
    .input("note", sql.NVarChar(1000), payload.note)
    .input("actorUserId", sql.Int, payload.actor_user_id).query(`
      DECLARE @Updated TABLE (id BIGINT NOT NULL);

      UPDATE dbo.BS_category_budget_package_items
      SET
        cfo_review_status = @decision,
        cfo_review_note = @note,
        cfo_reviewed_by = @actorUserId,
        cfo_reviewed_at = SYSUTCDATETIME(),
        updated_by = @actorUserId,
        updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id INTO @Updated (id)
      WHERE id = @packageItemId
        AND row_version = @rowVersion
        AND is_active = 1;

      SELECT id FROM @Updated;
    `);

  return result.recordset[0] || null;
}

/** Lock the category package before any bulk decision; package return/complete cannot race. */
export async function lockCfoPackageForBulkRepo(transaction, packageId) {
  await requestFor(transaction)
    .input("packageId", sql.BigInt, packageId)
    .query(`SELECT id FROM dbo.BS_category_budget_packages WITH (UPDLOCK, HOLDLOCK) WHERE id = @packageId;`);
}

/** The selected item set is locked for the duration of the bulk transaction. */
export async function listCfoItemsForBulkRepo(transaction, packageId, scope = "PENDING") {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, packageId)
    .input("allItems", sql.Bit, scope === "ALL")
    .query(`
      SELECT packageItem.id, packageItem.row_version, packageItem.cfo_review_status
      FROM dbo.BS_category_budget_package_items AS packageItem WITH (UPDLOCK, HOLDLOCK)
      WHERE packageItem.category_budget_package_id = @packageId
        AND packageItem.is_active = 1
        AND (@allItems = 1 OR packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.PENDING_CFO_REVIEW}')
        AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")}
      ORDER BY packageItem.id;
    `);
  return result.recordset.map(row => ({
    id: Number(row.id),
    row_version: bufferRowVersion(row.row_version),
    cfo_review_status: row.cfo_review_status,
  }));
}

/** Writes the validated item scope. Returns every previous state for individual audit history. */
export async function updateCfoPackageItemsBulkRepo(transaction, {
  package_id, decision, note, actor_user_id, scope = "PENDING",
}) {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, package_id)
    .input("allItems", sql.Bit, scope === "ALL")
    .input("decision", sql.VarChar(40), decision)
    .input("note", sql.NVarChar(1000), note)
    .input("actorUserId", sql.Int, actor_user_id)
    .query(`
      DECLARE @Updated TABLE (
        id BIGINT NOT NULL,
        old_status VARCHAR(50) NULL,
        old_note NVARCHAR(1000) NULL,
        old_reviewed_by INT NULL,
        old_reviewed_at DATETIME2 NULL,
        new_status VARCHAR(50) NOT NULL
      );

      UPDATE packageItem
      SET cfo_review_status = @decision,
          cfo_review_note = @note,
          cfo_reviewed_by = @actorUserId,
          cfo_reviewed_at = SYSUTCDATETIME(),
          updated_by = @actorUserId,
          updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id, DELETED.cfo_review_status,
             DELETED.cfo_review_note, DELETED.cfo_reviewed_by, DELETED.cfo_reviewed_at, INSERTED.cfo_review_status
      INTO @Updated (id, old_status, old_note, old_reviewed_by, old_reviewed_at, new_status)
      FROM dbo.BS_category_budget_package_items AS packageItem
      WHERE packageItem.category_budget_package_id = @packageId
        AND packageItem.is_active = 1
        AND (@allItems = 1 OR packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.PENDING_CFO_REVIEW}')
        AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")};

      SELECT id, old_status, old_note, old_reviewed_by, old_reviewed_at, new_status FROM @Updated ORDER BY id;
    `);
  return result.recordset;
}

export async function countPackageCfoReviewStatusesRepo(
  { packageId },
  transaction = null,
) {
  const pool = await poolPromise;
  const request = createRequest(pool, transaction);
  const result = await request.input("packageId", sql.BigInt, packageId).query(`
    SELECT
      COUNT(*) AS total_count,
      SUM(CASE WHEN cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.PENDING_CFO_REVIEW}' THEN 1 ELSE 0 END) AS pending_count,
      SUM(CASE WHEN cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.CFO_ACCEPTED}' THEN 1 ELSE 0 END) AS accepted_count,
      SUM(CASE WHEN cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.NEEDS_MODIFICATION}' THEN 1 ELSE 0 END) AS needs_modification_count
    FROM dbo.BS_category_budget_package_items AS packageItem
    WHERE packageItem.category_budget_package_id = @packageId
      AND packageItem.is_active = 1
      AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")};
  `);

  const row = result.recordset[0] || {};
  return {
    total_count: Number(row.total_count || 0),
    pending_count: Number(row.pending_count || 0),
    accepted_count: Number(row.accepted_count || 0),
    needs_modification_count: Number(row.needs_modification_count || 0),
  };
}

export async function returnPackageToCategoryManagerRepo(transaction, payload) {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, payload.package_id)
    .input("rowVersion", sql.Binary(8), payload.row_version)
    .input("reason", sql.NVarChar(1000), payload.reason)
    .input("actorUserId", sql.Int, payload.actor_user_id).query(`
      DECLARE @Updated TABLE (id BIGINT NOT NULL);

      UPDATE dbo.BS_category_budget_packages
      SET
        status = '${CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO}',
        executive_return_stage = 'CFO',
        returned_by_cfo = @actorUserId,
        returned_at = SYSUTCDATETIME(),
        return_reason = @reason,
        updated_by = @actorUserId,
        updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id INTO @Updated (id)
      WHERE id = @packageId
        AND row_version = @rowVersion
        AND status = '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}';

      SELECT id FROM @Updated;
    `);

  return result.recordset[0] || null;
}

export async function completeCfoPackageReviewRepo(transaction, payload) {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, payload.package_id)
    .input("rowVersion", sql.Binary(8), payload.row_version)
    .input("actorUserId", sql.Int, payload.actor_user_id).query(`
      DECLARE @Updated TABLE (id BIGINT NOT NULL);

      UPDATE dbo.BS_category_budget_packages
      SET
        status = '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}',
        cfo_review_completed_by = @actorUserId,
        cfo_review_completed_at = SYSUTCDATETIME(),
        updated_by = @actorUserId,
        updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id INTO @Updated (id)
      WHERE id = @packageId
        AND row_version = @rowVersion
        AND status = '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}';

      SELECT id FROM @Updated;
    `);

  return result.recordset[0] || null;
}

export async function reopenCfoPackageReviewRepo(transaction, payload) {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, payload.package_id)
    .input("rowVersion", sql.Binary(8), payload.row_version)
    .input("actorUserId", sql.Int, payload.actor_user_id).query(`
      DECLARE @Updated TABLE (id BIGINT NOT NULL);

      UPDATE dbo.BS_category_budget_packages
      SET
        status = '${CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW}',
        cfo_review_completed_by = NULL,
        cfo_review_completed_at = NULL,
        updated_by = @actorUserId,
        updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id INTO @Updated (id)
      WHERE id = @packageId
        AND row_version = @rowVersion
        AND status = '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}';

      SELECT id FROM @Updated;
    `);

  return result.recordset[0] || null;
}

export async function getFinancialYearPackageCompletionSummaryRepo(
  { financialYearId },
  transaction = null,
) {
  const pool = await poolPromise;
  const request = createRequest(pool, transaction);

  const result = await request
    .input("financialYearId", sql.Int, financialYearId)
    .query(`
      SELECT
        MAX(fy.year) AS financial_year,
        MAX(fy.status) AS financial_year_status,
        COUNT(1) AS package_count,

        SUM(
          CASE
            WHEN pkg.status = '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}'
            THEN 1
            ELSE 0
          END
        ) AS completed_count,

        SUM(
          CASE
            WHEN pkg.status <> '${CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED}'
            THEN 1
            ELSE 0
          END
        ) AS incomplete_count

      FROM dbo.BS_category_budget_packages AS pkg

      INNER JOIN dbo.BS_financial_years AS fy
        ON fy.id = pkg.financial_year_id

      WHERE pkg.financial_year_id = @financialYearId;
    `);

  const row = result.recordset[0] || {};

  return {
    package_count: Number(row.package_count || 0),
    financial_year: row.financial_year || null,
    financial_year_status:
      row.financial_year_status || null,
    completed_count: Number(
      row.completed_count || 0,
    ),
    incomplete_count: Number(
      row.incomplete_count || 0,
    ),
  };
}

export async function findAnnualCfoReviewFinalizationRepo(
  { financialYearId },
  transaction = null,
) {
  const pool = await poolPromise;
  const request = createRequest(pool, transaction);
  const result = await request
    .input("financialYearId", sql.Int, financialYearId).query(`
      SELECT TOP 1
        history.id,
        history.created_at,
        history.created_by,
        userRow.USER_NAME AS created_by_name
      FROM dbo.BS_budget_workflow_history AS history
      LEFT JOIN dbo.users AS userRow
        ON userRow.USER_ID = history.created_by
      WHERE history.financial_year_id = @financialYearId
        AND history.entity_type = 'FINANCIAL_YEAR'
        AND history.entity_id = @financialYearId
        AND history.action = '${CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ANNUAL_REVIEW_FINALIZED}'
        AND ${cfoFinalizationValidSql('history')}
      ORDER BY history.created_at DESC, history.id DESC;
    `);

  return result.recordset[0] || null;
}

export async function createCfoPackageItemReturnSnapshotsRepo(
  transaction,
  payload,
) {
  const result = await requestFor(transaction)
    .input("packageId", sql.BigInt, payload.package_id)
    .input("reason", sql.NVarChar(1000), payload.reason)
    .input("reviewStage", sql.VarChar(3), payload.review_stage || "CFO")
    .input("actorUserId", sql.Int, payload.actor_user_id).query(`
      INSERT INTO dbo.BS_cfo_package_item_return_snapshots
      (
        category_budget_package_id,
        category_budget_package_item_id,
        financial_year_id,
        budget_category_id,
        snapshot_reason,
        review_stage,
        cfo_review_note,
        package_return_reason,
        approved_quantity,
        item_total_amount,
        snapshot_json,
        created_by
      )
      SELECT
        pkg.id,
        packageItem.id,
        pkg.financial_year_id,
        pkg.budget_category_id,
        @reason,
        @reviewStage,
        packageItem.cfo_review_note,
        @reason,
        COALESCE(approved.approved_quantity, 0),
        COALESCE(packageTotals.item_total_amount, 0),
        CONCAT(
          N'{"subItems":',
          COALESCE(subItemSnapshot.sub_items_json, N'[]'),
          N'}'
        ),
        @actorUserId
      FROM dbo.BS_category_budget_packages AS pkg
      INNER JOIN dbo.BS_category_budget_package_items AS packageItem
        ON packageItem.category_budget_package_id = pkg.id
       AND packageItem.is_active = 1
       AND packageItem.cfo_review_status = '${CATEGORY_PACKAGE_ITEM_CFO_STATUS.NEEDS_MODIFICATION}'
       AND ${hasPositiveApprovedPackageDemandSql("packageItem")}
        AND ${hasPurchasingEligibleModelSql("packageItem")}
      OUTER APPLY (
        SELECT SUM(item.category_approved_quantity) AS approved_quantity
        FROM dbo.BS_department_budgets AS departmentBudget
        INNER JOIN dbo.BS_department_category_budgets AS departmentCategoryBudget
          ON departmentCategoryBudget.department_budget_id = departmentBudget.id
         AND departmentCategoryBudget.budget_category_id = pkg.budget_category_id
        INNER JOIN dbo.BS_department_category_budget_items AS item
          ON item.department_category_budget_id = departmentCategoryBudget.id
         AND item.catalog_item_id = packageItem.catalog_item_id
         AND item.is_active = 1
         AND item.review_status = 'CATEGORY_REVIEW_COMPLETED'
        WHERE departmentBudget.financial_year_id = pkg.financial_year_id
      ) AS approved
      OUTER APPLY (
        SELECT SUM(subItem.quantity * subItem.unit_price) AS item_total_amount
        FROM dbo.BS_category_budget_package_sub_items AS subItem
        WHERE subItem.category_budget_package_item_id = packageItem.id
          AND subItem.is_active = 1
        AND ${isPurchasingModelIncludedSql("subItem")}
      ) AS packageTotals
      OUTER APPLY (
        SELECT (
          SELECT
            subItem.id AS package_sub_item_id,
            subItem.catalog_sub_item_id,
            subItem.name,
            subItem.quantity,
            subItem.unit_price,
            CAST(subItem.quantity * subItem.unit_price AS DECIMAL(19,4)) AS total_amount
          FROM dbo.BS_category_budget_package_sub_items AS subItem
          WHERE subItem.category_budget_package_item_id = packageItem.id
            AND subItem.is_active = 1
        AND ${isPurchasingModelIncludedSql("subItem")}
          ORDER BY subItem.name, subItem.id
          FOR JSON PATH
        ) AS sub_items_json
      ) AS subItemSnapshot
      WHERE pkg.id = @packageId;

      SELECT @@ROWCOUNT AS snapshot_count;
    `);

  return Number(result.recordset[0]?.snapshot_count || 0);
}

export async function listCfoPackageTimelineRepo({ packageId }) {
  const pool = await poolPromise;
  const result = await createRequest(pool)
    .input("packageId", sql.BigInt, packageId)
    .query(`
      WITH packageHistory AS (
        SELECT
          history.id,
          history.financial_year_id,
          history.entity_type,
          history.entity_id,
          history.action,
          history.old_status,
          history.new_status,
          history.note,
          history.old_values_json,
          history.new_values_json,
          history.created_by,
          history.created_at,
          CAST(category.name AS NVARCHAR(300)) AS context_name,
          CAST(NULL AS BIGINT) AS package_item_id,
          CAST(NULL AS NVARCHAR(300)) AS package_item_name
        FROM dbo.BS_budget_workflow_history AS history
        INNER JOIN dbo.BS_category_budget_packages AS pkg
          ON pkg.id = history.entity_id
        INNER JOIN dbo.BS_budget_categories AS category
          ON category.id = pkg.budget_category_id
        WHERE history.entity_type = 'CATEGORY_BUDGET_PACKAGE'
          AND history.entity_id = @packageId

        UNION ALL

        SELECT
          history.id,
          history.financial_year_id,
          history.entity_type,
          history.entity_id,
          history.action,
          history.old_status,
          history.new_status,
          history.note,
          history.old_values_json,
          history.new_values_json,
          history.created_by,
          history.created_at,
          CAST(COALESCE(packageItem.catalog_item_name_snapshot, catalogItem.name) AS NVARCHAR(300)) AS context_name,
          packageItem.id AS package_item_id,
          CAST(COALESCE(packageItem.catalog_item_name_snapshot, catalogItem.name) AS NVARCHAR(300)) AS package_item_name
        FROM dbo.BS_budget_workflow_history AS history
        INNER JOIN dbo.BS_category_budget_package_items AS packageItem
          ON packageItem.id = history.entity_id
        INNER JOIN dbo.BS_budget_catalog_items AS catalogItem
          ON catalogItem.id = packageItem.catalog_item_id
        WHERE history.entity_type = 'CATEGORY_BUDGET_PACKAGE_ITEM'
          AND packageItem.category_budget_package_id = @packageId
      )
      SELECT
        packageHistory.id,
        packageHistory.financial_year_id,
        packageHistory.entity_type,
        packageHistory.entity_id,
        packageHistory.action,
        packageHistory.old_status,
        packageHistory.new_status,
        packageHistory.note,
        packageHistory.old_values_json,
        packageHistory.new_values_json,
        packageHistory.context_name,
        packageHistory.package_item_id,
        packageHistory.package_item_name,
        packageHistory.created_by,
        userRow.USER_NAME AS user_name,
        userRow.USER_CODE AS user_code,
        packageHistory.created_at
      FROM packageHistory
      LEFT JOIN dbo.users AS userRow
        ON userRow.USER_ID = packageHistory.created_by
      ORDER BY packageHistory.created_at ASC, packageHistory.id ASC;
    `);

  return result.recordset || [];
}

export async function getCfoPackageItemComparisonRepo({
  packageId,
  packageItemId,
  reviewStage = null,
}) {
  const pool = await poolPromise;
  const result = await createRequest(pool)
    .input("packageId", sql.BigInt, packageId)
    .input("packageItemId", sql.BigInt, packageItemId)
    .input("reviewStage",sql.VarChar(3),reviewStage)
    .query(`
      WITH itemContext AS (
        SELECT
          packageItem.id AS package_item_id,
          packageItem.category_budget_package_id AS package_id,
          packageItem.catalog_item_id,
          packageItem.cfo_review_status,
          packageItem.cfo_review_note,
          packageItem.cfo_reviewed_at,
          packageItem.cfo_reviewed_by,
          COALESCE(packageItem.catalog_item_name_snapshot, catalogItem.name) AS package_item_name,
          COALESCE(packageItem.catalog_item_code_snapshot, catalogItem.item_code) AS package_item_code,
          pkg.financial_year_id,
          fy.year AS financial_year,
          pkg.status AS package_status,
          pkg.return_reason AS package_return_reason,
          pkg.returned_at AS package_returned_at,
          category.name AS category_name,
          category.category_code,
          COALESCE(approved.approved_quantity, 0) AS approved_quantity,
          COALESCE(packageTotals.estimated_total, 0) AS estimated_total
        FROM dbo.BS_category_budget_package_items AS packageItem
        INNER JOIN dbo.BS_category_budget_packages AS pkg
          ON pkg.id = packageItem.category_budget_package_id
        INNER JOIN dbo.BS_financial_years AS fy
          ON fy.id = pkg.financial_year_id
        INNER JOIN dbo.BS_budget_categories AS category
          ON category.id = pkg.budget_category_id
        INNER JOIN dbo.BS_budget_catalog_items AS catalogItem
          ON catalogItem.id = packageItem.catalog_item_id
        OUTER APPLY (
          SELECT SUM(item.category_approved_quantity) AS approved_quantity
          FROM dbo.BS_department_budgets AS departmentBudget
          INNER JOIN dbo.BS_department_category_budgets AS departmentCategoryBudget
            ON departmentCategoryBudget.department_budget_id = departmentBudget.id
          INNER JOIN dbo.BS_category_budget_packages AS relatedPackage
            ON relatedPackage.id = packageItem.category_budget_package_id
           AND relatedPackage.financial_year_id = departmentBudget.financial_year_id
           AND relatedPackage.budget_category_id = departmentCategoryBudget.budget_category_id
          INNER JOIN dbo.BS_department_category_budget_items AS item
            ON item.department_category_budget_id = departmentCategoryBudget.id
           AND item.catalog_item_id = packageItem.catalog_item_id
           AND item.is_active = 1
           AND item.review_status = 'CATEGORY_REVIEW_COMPLETED'
        ) AS approved
        OUTER APPLY (
          SELECT SUM(subItem.quantity * subItem.unit_price) AS estimated_total
          FROM dbo.BS_category_budget_package_sub_items AS subItem
          WHERE subItem.category_budget_package_item_id = packageItem.id
            AND subItem.is_active = 1
        AND ${isPurchasingModelIncludedSql("subItem")}
        ) AS packageTotals
        WHERE packageItem.id = @packageItemId
          AND packageItem.category_budget_package_id = @packageId
          AND packageItem.is_active = 1
      )
      SELECT
        itemContext.package_id,
        itemContext.package_item_id,
        itemContext.package_item_name,
        itemContext.package_item_code,
        itemContext.financial_year_id,
        itemContext.financial_year,
        itemContext.package_status,
        itemContext.package_return_reason,
        itemContext.package_returned_at,
        itemContext.category_name AS package_category_name,
        itemContext.category_code AS package_category_code,
        itemContext.approved_quantity,
        itemContext.estimated_total,
        itemContext.cfo_review_status,
        itemContext.cfo_review_note,
        itemContext.cfo_reviewed_at,
        reviewedUser.USER_NAME AS cfo_reviewed_by_name
      FROM itemContext
      LEFT JOIN dbo.users AS reviewedUser
        ON reviewedUser.USER_ID = itemContext.cfo_reviewed_by;

      SELECT
        snapshot.id,
        snapshot.category_budget_package_id,
        snapshot.category_budget_package_item_id,
        snapshot.financial_year_id,
        snapshot.budget_category_id,
        snapshot.snapshot_reason,
        snapshot.cfo_review_note,
        snapshot.package_return_reason,
        snapshot.approved_quantity,
        snapshot.item_total_amount,
        snapshot.snapshot_json,
        snapshot.created_by,
        snapshot.created_at,
        snapshot.row_version
      FROM dbo.BS_cfo_package_item_return_snapshots AS snapshot
      WHERE snapshot.category_budget_package_id = @packageId
        AND snapshot.category_budget_package_item_id = @packageItemId
        AND (@reviewStage IS NULL OR snapshot.review_stage=@reviewStage)
      ORDER BY snapshot.created_at DESC, snapshot.id DESC;

      SELECT
        subItem.id AS package_sub_item_id,
        subItem.name AS package_sub_item_name,
        subItem.catalog_sub_item_id,
        subItem.quantity,
        subItem.unit_price,
        CAST(subItem.quantity * subItem.unit_price AS DECIMAL(19,4)) AS total_amount
      FROM dbo.BS_category_budget_package_sub_items AS subItem
      WHERE subItem.category_budget_package_item_id = @packageItemId
        AND subItem.is_active = 1
        AND ${isPurchasingModelIncludedSql("subItem")}
      ORDER BY subItem.name, subItem.id;
    `);

  return {
    context: result.recordsets[0]?.[0] || null,
    snapshot: result.recordsets[1]?.[0] || null,
    currentSubItems: result.recordsets[2] || [],
  };
}

/** Purchasing accepted models are the only models in the CFO decision scope. */
export async function listAcceptedCfoModelsRepo({ packageId = null, financialYearId = null, ceoVisibleOnly = false }, transaction = null) {
  const pool = await poolPromise;
  const result = await createRequest(pool, transaction).input("packageId", sql.BigInt, packageId)
    .input("financialYearId", sql.Int, financialYearId)
    .input("ceoVisibleOnly", sql.Bit, ceoVisibleOnly).query(`
    SELECT model.id, model.category_budget_package_item_id, model.quantity,
           model.unit_price, model.category_manager_unit_price
    FROM dbo.BS_category_budget_package_sub_items AS model
    INNER JOIN dbo.BS_category_budget_package_items AS packageItem
      ON packageItem.id = model.category_budget_package_item_id AND packageItem.is_active = 1
    INNER JOIN dbo.BS_category_budget_packages AS pkg
      ON pkg.id = packageItem.category_budget_package_id
    INNER JOIN dbo.BS_category_budget_package_sub_item_price_reviews AS review
      ON review.category_budget_package_sub_item_id = model.id
     AND review.category_budget_package_id = pkg.id
     AND review.review_round = pkg.purchasing_review_round
     AND review.status = 'ACCEPTED'
    WHERE (@packageId IS NULL OR pkg.id = @packageId)
      AND (@financialYearId IS NULL OR pkg.financial_year_id = @financialYearId)
      AND (@ceoVisibleOnly = 0 OR ${ceoVisiblePackageSql("pkg")})
      AND model.is_active = 1 AND model.quantity > 0;
  `);
  return result.recordset;
}

/** A category can complete CFO review with no actionable models when Purchasing rejected every one. */
export async function countRejectedPurchasingModelsRepo({ packageId }, transaction = null) {
  const pool = await poolPromise;
  const result = await createRequest(pool, transaction).input("packageId", sql.BigInt, packageId).query(`
    SELECT COUNT(1) AS rejected_count
    FROM dbo.BS_category_budget_package_sub_item_price_reviews AS review
    INNER JOIN dbo.BS_category_budget_packages AS pkg
      ON pkg.id = review.category_budget_package_id AND pkg.purchasing_review_round = review.review_round
    INNER JOIN dbo.BS_category_budget_package_sub_items AS model
      ON model.id = review.category_budget_package_sub_item_id AND model.is_active = 1 AND model.quantity > 0
    WHERE pkg.id = @packageId AND review.status = 'REJECTED';
  `);
  return Number(result.recordset[0]?.rejected_count || 0);
}
