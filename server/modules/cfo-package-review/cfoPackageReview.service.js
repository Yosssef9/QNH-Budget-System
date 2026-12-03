import { matchesBulkSnapshot } from "./executiveReviewPolicy.js";
import { PERMISSION_CODES } from "../../../shared/permissions/permissionCodes.js";
import { isCeoReview, projectCeoYears, projectCeoQueue, projectCeoPackageDetail, projectCeoItemDetail, projectCeoComparison, getCeoDisplayContext } from "./ceoReview.projection.js";
import { lockExecutiveYear, getCeoPackageState, handoffToCeo, invalidateCeoItemAcceptance } from "./ceoReview.repository.js";
import { captureCfoPackageReturnTotalRepo } from "./cfoRevisionTracking.repository.js";
import { withTransaction } from "../../database/transaction.js";
import { NOTIFICATION_TYPES } from "../../constants/notificationTypes.js";
import { queueNotification } from "../../services/notification.service.js";
import { ApiError } from "../../utils/apiError.js";
import { createPackageAttachmentReadStream } from "../../shared/files/packageAttachmentStorage.js";
import { hasPermission } from "../../../shared/permissions/permissionCodes.js";
import {
  findPackageAttachmentContextRepo,
  listAllocationsForPackageItemRepo,
  listDepartmentPackageViewRowsRepo,
  listPackageDistributionRowsRepo,
  listPackageItemDetailRowsRepo,
  listPackageItemsRepo,
  listPackageSubItemAttachmentsRepo,
  createWorkflowHistoryRepo,
} from "../category-packages/categoryPackages.repository.js";
import { buildPackageDistributionAnalysis } from "../category-packages/categoryPackages.service.js";
import {
  mapDepartmentPackageView,
  mapPackage,
  mapPackageItem,
  mapPackageItemDetail,
  mapPackageSubItemAttachment,
} from "../category-packages/categoryPackages.mapper.js";
import {
  CATEGORY_PACKAGE_ITEM_CFO_STATUS,
  CATEGORY_PACKAGE_STATUS,
  CFO_PACKAGE_REVIEW_DECISIONS,
  CFO_PACKAGE_REVIEW_PERMISSIONS,
  CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS,
} from "./cfoPackageReview.constants.js";
import {
  completeCfoPackageReviewRepo,
  countPackageCfoReviewStatusesRepo,
  createCfoPackageItemReturnSnapshotsRepo,
  findCfoPackageByIdRepo,
  findAnnualCfoReviewFinalizationRepo,
  findPackageItemForCfoRepo,
  getFinancialYearPackageCompletionSummaryRepo,
  listCfoPackageTimelineRepo,
  getCfoPackageItemComparisonRepo,
  listCfoFinancialYearsRepo,
  listCfoPackagesRepo,
  listAcceptedCfoModelsRepo,
  countRejectedPurchasingModelsRepo,
  lockCfoPackageForBulkRepo,
  listCfoItemsForBulkRepo,
  updateCfoPackageItemsBulkRepo,
  reopenCfoPackageReviewRepo,
  returnPackageToCategoryManagerRepo,
  updatePackageItemCfoDecisionRepo,
} from "./cfoPackageReview.repository.js";
import {
  mapCfoFinancialYearOption,
  mapCfoPackageQueueRow,
} from "./cfoPackageReview.mapper.js";

function getUserRoleId(budgetAccess) {
  return budgetAccess?.userRoleId ?? budgetAccess?.activeUserRoleId ?? null;
}

function getActingWorkspace(budgetAccess) {
  return budgetAccess?.workspaceType ?? budgetAccess?.type ?? null;
}

function assertPermission(budgetAccess, permission, errorCode, message) {
  if (isCeoReview(budgetAccess)) {
    if (permission === CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW && hasPermission(budgetAccess, PERMISSION_CODES.VIEW_CEO_CATEGORY_BUDGET_PACKAGES)) return;
    throw new ApiError(403, 'CEO review cannot execute CFO actions', 'CFO_PERMISSION_DENIED');
  }
  if (!hasPermission(budgetAccess, permission)) {
    throw new ApiError(403, message, errorCode);
  }
}

function assertPackageExists(packageRow) {
  if (!packageRow) {
    throw new ApiError(404, "CFO package not found", "CFO_PACKAGE_NOT_FOUND");
  }
}

function assertPackageInCfoReview(packageRow) {
  if (packageRow.status !== CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW) {
    throw new ApiError(
      400,
      "This package is not currently in CFO review",
      "CFO_PACKAGE_NOT_IN_REVIEW",
    );
  }
}

function assertFinancialYearOpen(packageRow) {
  if (packageRow.financial_year_status !== "OPEN") {
    throw new ApiError(
      400,
      "CFO package review changes are allowed only while the financial year is OPEN",
      "FINANCIAL_YEAR_NOT_OPEN",
    );
  }
}

function assertPackageItemExists(packageItem) {
  if (!packageItem) {
    throw new ApiError(
      404,
      "CFO package item not found",
      "CFO_PACKAGE_ITEM_NOT_FOUND",
    );
  }
}

function safeDownloadName(fileName) {
  return String(fileName || "attachment").replace(/[\r\n"]/g, "_");
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function getChangeDirection(before, after) {
  const previous = toNumber(before);
  const current = toNumber(after);
  if (current > previous) return "INCREASED";
  if (current < previous) return "DECREASED";
  return "SAME";
}

function parseSnapshotJson(value) {
  if (!value) return { subItems: [] };
  const parsed = JSON.parse(value);
  return {
    ...parsed,
    subItems: Array.isArray(parsed?.subItems) ? parsed.subItems : [],
  };
}

function getSubItemComparisonKey(item) {
  const catalogSubItemId = Number(item.catalog_sub_item_id);
  if (catalogSubItemId) return `catalog:${catalogSubItemId}`;
  return `package:${Number(item.package_sub_item_id) || 0}`;
}

function normalizeSnapshotSubItem(item) {
  const quantity = toNumber(item.quantity);
  const unitPrice = toNumber(item.unit_price);
  return {
    package_sub_item_id: item.package_sub_item_id
      ? Number(item.package_sub_item_id)
      : null,
    catalog_sub_item_id: item.catalog_sub_item_id
      ? Number(item.catalog_sub_item_id)
      : null,
    name: item.name || "Package model",
    quantity,
    unit_price: unitPrice,
    total_amount:
      item.total_amount === undefined
        ? quantity * unitPrice
        : toNumber(item.total_amount),
  };
}

function normalizeCurrentSubItem(item) {
  const quantity = toNumber(item.quantity);
  const unitPrice = toNumber(item.unit_price);
  return {
    package_sub_item_id: item.package_sub_item_id
      ? Number(item.package_sub_item_id)
      : null,
    catalog_sub_item_id: item.catalog_sub_item_id
      ? Number(item.catalog_sub_item_id)
      : null,
    name: item.package_sub_item_name || item.name || "Package model",
    quantity,
    unit_price: unitPrice,
    total_amount:
      item.total_amount === undefined
        ? quantity * unitPrice
        : toNumber(item.total_amount),
  };
}

function getSubItemChangeStatus(beforeItem, afterItem) {
  if (beforeItem && !afterItem) return "REMOVED";
  if (!beforeItem && afterItem) return "NEW";
  if (!beforeItem && !afterItem) return "UNCHANGED";

  const quantityChanged =
    getChangeDirection(beforeItem.quantity, afterItem.quantity) !== "SAME";
  const priceChanged =
    getChangeDirection(beforeItem.unit_price, afterItem.unit_price) !== "SAME";
  const totalChanged =
    getChangeDirection(beforeItem.total_amount, afterItem.total_amount) !==
    "SAME";

  return quantityChanged || priceChanged || totalChanged
    ? "CHANGED"
    : "UNCHANGED";
}

/** Map only accepted Purchasing models into CFO's actionable budget. The original
 * CM demand and every Purchasing exclusion remain untouched in the database and
 * available in the read-only exclusions panel. */
function mapCfoItemRows(itemRows, acceptedModels) {
  const modelsByItem = new Map();
  for (const model of acceptedModels) {
    const key = Number(model.category_budget_package_item_id);
    if (!modelsByItem.has(key)) modelsByItem.set(key, []);
    modelsByItem.get(key).push(model);
  }
  return itemRows.flatMap((item) => {
    const models = modelsByItem.get(Number(item.id)) || [];
    if (!models.length) return [];
    const quantity = models.reduce((sum, model) => sum + Number(model.quantity || 0), 0);
    return [{ ...item,
      // CFO figures describe the portion proceeding after Purchasing review.
      approved_quantity: quantity,
      allocated_quantity: quantity,
      remaining_quantity: 0,
      estimated_total: models.reduce((sum, model) => sum + Number(model.quantity || 0) * Number(model.unit_price || 0), 0),
      category_manager_estimated_total: models.reduce((sum, model) => sum + Number(model.quantity || 0) * Number(model.category_manager_unit_price || 0), 0),
      active_sub_item_count: models.length,
      needs_reconciliation: 0,
      model_unit_prices_json: JSON.stringify(
        (JSON.parse(item.model_unit_prices_json || '[]')).filter((model) => models.some((allowed) => Number(allowed.id) === Number(model.id)))
      ),
    }];
  });
}

function filterCfoDepartmentRows(rows, acceptedModels) {
  const allowed = new Set(acceptedModels.map((model) => Number(model.id)));
  const filtered = rows.filter((row) => row.package_sub_item_id && allowed.has(Number(row.package_sub_item_id)));
  const quantities = new Map();
  for (const row of filtered) {
    const key = Number(row.department_item_id);
    quantities.set(key, (quantities.get(key) || 0) + Number(row.allocated_quantity || 0));
  }
  return filtered.map((row) => ({ ...row,
    category_approved_quantity: quantities.get(Number(row.department_item_id)) || 0,
    needs_reconciliation: 0,
  }));
}

async function loadPackageDetail(packageId) {
  const packageRow = await findCfoPackageByIdRepo({ packageId });
  assertPackageExists(packageRow);

  const [itemRows, departmentRows, acceptedModels] = await Promise.all([
    listPackageItemsRepo({ packageId, approvedOnly: true }),
    listDepartmentPackageViewRowsRepo({ packageId }),
    listAcceptedCfoModelsRepo({ packageId }),
  ]);
  const scopedRows = mapCfoItemRows(itemRows, acceptedModels);
  const items = scopedRows.map((item) => mapPackageItem(item));
  const approvedItemIds = new Set(scopedRows.map((item) => Number(item.id)));
  return {
    package: {
      ...mapPackage(packageRow, items),
      purchasing_rejected_count: await countRejectedPurchasingModelsRepo({ packageId }),
    },
    departmentView: mapDepartmentPackageView(
      filterCfoDepartmentRows(departmentRows, acceptedModels).filter((row) =>
        approvedItemIds.has(Number(row.package_item_id)) &&
        Number(row.category_approved_quantity || 0) > 0,
      ),
    ),
  };
}

export async function listCfoFinancialYearsService({ budgetAccess }) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const rows = await listCfoFinancialYearsRepo();
  const years = rows.map(mapCfoFinancialYearOption);
  return isCeoReview(budgetAccess) ? projectCeoYears(years) : years;
}

export async function listCfoPackagesService({ financialYearId, budgetAccess }) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const rows = await listCfoPackagesRepo({ financialYearId, includeCeo: isCeoReview(budgetAccess) });
  const packages = rows.map(mapCfoPackageQueueRow);
  return isCeoReview(budgetAccess) ? projectCeoQueue(packages) : packages;
}

export async function getCfoPackageService({ packageId, budgetAccess }) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const detail = await loadPackageDetail(packageId);
  return isCeoReview(budgetAccess) ? projectCeoPackageDetail(detail) : detail;
}

export async function getCfoPackageDistributionService({
  packageId,
  packageItemId = null,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const packageRow = await findCfoPackageByIdRepo({ packageId });
  assertPackageExists(packageRow);

  if (packageItemId) {
    const packageItem = await findPackageItemForCfoRepo({
      packageId,
      packageItemId,
    });
    assertPackageItemExists(packageItem);
  }

  const eligibleModels = await listAcceptedCfoModelsRepo({ packageId });
  const acceptedIds = new Set(eligibleModels.map((model) => Number(model.id)));
  const rows = (await listPackageDistributionRowsRepo({
    packageId,
    packageItemId,
  })).filter((row) => Number(row.category_approved_quantity || 0) > 0 &&
    acceptedIds.has(Number(row.package_sub_item_id)));

  return buildPackageDistributionAnalysis({
    rows,
    scope: {
      type: packageItemId ? "PACKAGE_ITEM" : "CATEGORY_PACKAGE",
      packageId,
      packageItemId,
      financialYearId: packageRow.financial_year_id,
      financialYear: packageRow.financial_year,
      categoryId: packageRow.budget_category_id,
      categoryName: packageRow.category_name,
      categoryCode: packageRow.category_code,
      label: packageItemId
        ? rows[0]?.catalog_item_name || "Package item distribution"
        : `${packageRow.category_name} package distribution`,
    },
  });
}

export async function getCfoFinancialYearDistributionService({
  financialYearId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const eligibleModels = await listAcceptedCfoModelsRepo({ financialYearId, ceoVisibleOnly: isCeoReview(budgetAccess) });
  const acceptedIds = new Set(eligibleModels.map((model) => Number(model.id)));
  const rows = (await listPackageDistributionRowsRepo({ financialYearId }))
    .filter((row) => Number(row.category_approved_quantity || 0) > 0 &&
      acceptedIds.has(Number(row.package_sub_item_id)));

  return buildPackageDistributionAnalysis({
    rows,
    scope: {
      type: "FINANCIAL_YEAR",
      financialYearId,
      financialYear: rows[0]?.financial_year || null,
      label: rows[0]?.financial_year
        ? `FY ${rows[0].financial_year} distribution`
        : "Financial year distribution",
    },
  });
}

export async function getCfoPackageTimelineService({ packageId, budgetAccess }) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const packageRow = await findCfoPackageByIdRepo({ packageId });
  assertPackageExists(packageRow);

  const rows = await listCfoPackageTimelineRepo({ packageId });
  return rows.map((row) => {
    const context =
      row.entity_type === "CATEGORY_BUDGET_PACKAGE_ITEM" && row.package_item_name
        ? `Package item: ${row.package_item_name}`
        : row.context_name
          ? `Package: ${row.context_name}`
          : null;
    const note = row.note || null;

    return {
      id: row.id,
      financial_year_id: row.financial_year_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      package_item_id: row.package_item_id,
      package_item_name: row.package_item_name,
      action: row.action,
      old_status: row.old_status,
      new_status: row.new_status,
      note,
      description: [context, note].filter(Boolean).join("\n\n"),
      old_values_json: row.old_values_json,
      new_values_json: row.new_values_json,
      created_by: row.created_by,
      user_name: row.user_name,
      user_code: row.user_code,
      created_at: row.created_at,
    };
  });
}

export async function getCfoPackageItemComparisonService({
  packageId,
  packageItemId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const packageItem = await findPackageItemForCfoRepo({
    packageId,
    packageItemId,
  });
  assertPackageItemExists(packageItem);

  const displayContext = isCeoReview(budgetAccess) ? await getCeoDisplayContext(packageId) : null;
  const comparisonData = await getCfoPackageItemComparisonRepo({
    packageId,
    packageItemId,
    reviewStage: displayContext?.displayStage === "CEO" ? "CEO" : null,
  });
  const context = comparisonData.context || packageItem;
  const snapshot = comparisonData.snapshot;

  if (!snapshot) {
    const comparison = {
      comparison_available: false,
      reason: "NO_RETURN_SNAPSHOT",
      summary: {
        package_id: Number(packageId),
        package_item_id: Number(packageItemId),
        package_item_name:
          context.package_item_name || packageItem.catalog_item_name,
        package_item_code:
          context.package_item_code || packageItem.catalog_item_code,
        financial_year_id:
          context.financial_year_id || packageItem.financial_year_id,
        financial_year: context.financial_year || null,
        category_name:
          context.package_category_name || packageItem.category_name,
        category_code:
          context.package_category_code || packageItem.category_code,
        package_status: context.package_status || packageItem.package_status,
        package_return_reason: context.package_return_reason || null,
        package_returned_at: context.package_returned_at || null,
        cfo_review_status:
          context.cfo_review_status || packageItem.cfo_review_status,
        cfo_review_note:
          context.cfo_review_note || packageItem.cfo_review_note,
        cfo_reviewed_at:
          context.cfo_reviewed_at || packageItem.cfo_reviewed_at || null,
        cfo_reviewed_by_name: context.cfo_reviewed_by_name || null,
        comparison_marker_at: null,
        snapshot_id: null,
      },
      item: null,
      sub_items: [],
    };
    return isCeoReview(budgetAccess) ? projectCeoComparison(comparison,packageId,packageItemId,displayContext) : comparison;
  }

  const snapshotData = parseSnapshotJson(snapshot.snapshot_json);
  const beforeSubItems = snapshotData.subItems.map(normalizeSnapshotSubItem);
  const afterSubItems = comparisonData.currentSubItems.map(
    normalizeCurrentSubItem,
  );
  const beforeByKey = new Map(
    beforeSubItems.map((item) => [getSubItemComparisonKey(item), item]),
  );
  const afterByKey = new Map(
    afterSubItems.map((item) => [getSubItemComparisonKey(item), item]),
  );
  const comparisonKeys = new Set([
    ...beforeByKey.keys(),
    ...afterByKey.keys(),
  ]);

  const subItems = Array.from(comparisonKeys)
    .map((key) => {
      const beforeItem = beforeByKey.get(key) || null;
      const afterItem = afterByKey.get(key) || null;
      const displayItem = afterItem || beforeItem;
      const quantityBefore = toNumber(beforeItem?.quantity);
      const quantityAfter = toNumber(afterItem?.quantity);
      const unitPriceBefore = toNumber(beforeItem?.unit_price);
      const unitPriceAfter = toNumber(afterItem?.unit_price);
      const totalBefore = toNumber(beforeItem?.total_amount);
      const totalAfter = toNumber(afterItem?.total_amount);

      return {
        package_sub_item_id: displayItem.package_sub_item_id,
        catalog_sub_item_id: displayItem.catalog_sub_item_id,
        name: displayItem.name,
        change_status: getSubItemChangeStatus(beforeItem, afterItem),
        quantity_before: quantityBefore,
        quantity_after: quantityAfter,
        quantity_change: quantityAfter - quantityBefore,
        quantity_direction: getChangeDirection(quantityBefore, quantityAfter),
        unit_price_before: unitPriceBefore,
        unit_price_after: unitPriceAfter,
        unit_price_change: unitPriceAfter - unitPriceBefore,
        unit_price_direction: getChangeDirection(
          unitPriceBefore,
          unitPriceAfter,
        ),
        total_before: totalBefore,
        total_after: totalAfter,
        total_change: totalAfter - totalBefore,
        total_direction: getChangeDirection(totalBefore, totalAfter),
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));

  const approvedAfter = toNumber(context.approved_quantity);
  const approvedBefore = toNumber(snapshot.approved_quantity);
  const totalAfter = toNumber(context.estimated_total);
  const totalBefore = toNumber(snapshot.item_total_amount);

  const comparison = {
    comparison_available: true,
    reason: null,
    summary: {
      package_id: Number(packageId),
      package_item_id: Number(packageItemId),
      package_item_name:
        context.package_item_name || packageItem.catalog_item_name,
      package_item_code:
        context.package_item_code || packageItem.catalog_item_code,
      financial_year_id:
        context.financial_year_id || packageItem.financial_year_id,
      financial_year: context.financial_year || null,
      category_name: context.package_category_name || packageItem.category_name,
      category_code: context.package_category_code || packageItem.category_code,
      package_status: context.package_status || packageItem.package_status,
      package_return_reason: context.package_return_reason || null,
      package_returned_at: context.package_returned_at || null,
      cfo_review_status:
        context.cfo_review_status || packageItem.cfo_review_status,
      cfo_review_note: context.cfo_review_note || packageItem.cfo_review_note,
      cfo_reviewed_at:
        context.cfo_reviewed_at || packageItem.cfo_reviewed_at || null,
      cfo_reviewed_by_name: context.cfo_reviewed_by_name || null,
      comparison_marker_at: snapshot.created_at || null,
      snapshot_id: Number(snapshot.id),
    },
    item: {
      approved_quantity_before: approvedBefore,
      approved_quantity_after: approvedAfter,
      approved_quantity_change: approvedAfter - approvedBefore,
      approved_quantity_direction: getChangeDirection(
        approvedBefore,
        approvedAfter,
      ),
      total_amount_before: totalBefore,
      total_amount_after: totalAfter,
      total_amount_change: totalAfter - totalBefore,
      total_amount_direction: getChangeDirection(totalBefore, totalAfter),
    },
    sub_items: subItems,
  };
  return isCeoReview(budgetAccess) ? projectCeoComparison(comparison,packageId,packageItemId,displayContext) : comparison;
}

export async function getCfoPackageItemDetailService({
  packageId,
  packageItemId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const packageItem = await findPackageItemForCfoRepo({
    packageId,
    packageItemId,
  });
  assertPackageItemExists(packageItem);
  const [allApprovedItems, acceptedModels] = await Promise.all([
    listPackageItemsRepo({ packageId, approvedOnly: true }),
    listAcceptedCfoModelsRepo({ packageId }),
  ]);
  const approvedItems = mapCfoItemRows(allApprovedItems, acceptedModels);
  if (!approvedItems.some((item) => Number(item.id) === Number(packageItemId))) {
    throw new ApiError(404, "Item is not in CFO review", "CFO_PACKAGE_ITEM_NOT_FOUND");
  }

  const [detailRows, allocations, packageItems] = await Promise.all([
    listPackageItemDetailRowsRepo({ packageItemId }),
    listAllocationsForPackageItemRepo({ packageItemId }),
    Promise.resolve(approvedItems),
  ]);
  const allowedIds = new Set(acceptedModels.map((model) => Number(model.id)));
  const activeAllocations = allocations.filter((row) => allowedIds.has(Number(row.category_budget_package_sub_item_id)));
  const allocatedPerDepartment = new Map();
  for (const row of activeAllocations) {
    const id = Number(row.department_category_budget_item_id);
    allocatedPerDepartment.set(id, (allocatedPerDepartment.get(id) || 0) + Number(row.allocated_quantity || 0));
  }
  const mappedPackageItem = packageItems
    .map((item) => mapPackageItem(item))
    .find((item) => Number(item.id) === Number(packageItemId));

  const detail = mapPackageItemDetail({
    packageItem: mappedPackageItem,
    subItems: detailRows.subItems.filter((row) => allowedIds.has(Number(row.id))),
    departments: detailRows.departments.map((row) => ({...row,
      category_approved_quantity: allocatedPerDepartment.get(Number(row.department_item_id)) || 0,
    })),
    allocations: activeAllocations,
  });
  return isCeoReview(budgetAccess) ? projectCeoItemDetail(detail, packageId, packageItemId) : detail;
}

export async function listCfoPackageSubItemAttachmentsService({
  packageSubItemId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const rows = await listPackageSubItemAttachmentsRepo({ packageSubItemId });
  return rows.map(mapPackageSubItemAttachment);
}

export async function downloadCfoPackageSubItemAttachmentService({
  packageSubItemId,
  attachmentId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.VIEW,
    "CFO_PACKAGE_VIEW_DENIED",
    "You do not have permission to view CFO package reviews",
  );

  const attachment = await findPackageAttachmentContextRepo({
    packageSubItemId,
    attachmentId,
  });

  if (!attachment) {
    throw new ApiError(404, "Attachment not found", "ATTACHMENT_NOT_FOUND");
  }

  return {
    fileName: safeDownloadName(attachment.original_file_name),
    mimeType: attachment.mime_type || "application/octet-stream",
    fileSizeBytes: attachment.file_size_bytes,
    stream: createPackageAttachmentReadStream(attachment.storage_key),
  };
}

export async function setCfoPackageItemDecisionService({
  packageId,
  packageItemId,
  payload,
  actorUserId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to review CFO package items",
  );

  await withTransaction(async (transaction) => {
    const packageItem = await findPackageItemForCfoRepo(
      { packageId, packageItemId },
      transaction,
    );
    assertPackageItemExists(packageItem);
    assertPackageInCfoReview({ status: packageItem.package_status });
    assertFinancialYearOpen({
      financial_year_status: packageItem.financial_year_status,
    });

    const updated = await updatePackageItemCfoDecisionRepo(transaction, {
      package_item_id: packageItemId,
      row_version: payload.row_version,
      decision: payload.decision,
      note: payload.note,
      actor_user_id: actorUserId,
    });

    if (!updated) {
      throw new ApiError(
        409,
        "Package item was changed by another user",
        "CFO_PACKAGE_ITEM_CONFLICT",
      );
    }

    if (payload.decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION) await invalidateCeoItemAcceptance(transaction,packageItemId);
    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: packageItem.financial_year_id,
      entity_type: "CATEGORY_BUDGET_PACKAGE_ITEM",
      entity_id: packageItemId,
      action:
        payload.decision === CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT
          ? CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ITEM_ACCEPTED
          : CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ITEM_NEEDS_MODIFICATION,
      old_status: packageItem.cfo_review_status,
      new_status: payload.decision,
      note: payload.note,
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });
  });

  return getCfoPackageItemDetailService({
    packageId,
    packageItemId,
    budgetAccess,
  });
}

/** Bulk CFO review; scope and exact versions are validated before any writes. */
export async function bulkDecideCfoItemsService({
  packageId, payload, decision, actorUserId, budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to review CFO packages",
  );
  if (![CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT, CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION].includes(decision)) {
    throw new ApiError(400, "Invalid CFO bulk decision", "INVALID_CFO_DECISION");
  }
  if (decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION && !payload.note?.trim()) {
    throw new ApiError(400, "A modification reason is required", "CFO_REVIEW_NOTE_REQUIRED");
  }
  await withTransaction(async transaction => {
    await lockCfoPackageForBulkRepo(transaction, packageId);
    const pkg = await findCfoPackageByIdRepo({ packageId }, transaction);
    assertPackageExists(pkg);
    assertPackageInCfoReview(pkg);
    assertFinancialYearOpen(pkg);
    if (pkg.row_version !== Buffer.from(payload.row_version).toString("base64")) {
      throw new ApiError(409, "Package changed. Refresh before bulk review.", "CFO_PACKAGE_CONFLICT");
    }

    const scope = payload.scope ?? "PENDING";
    const current = await listCfoItemsForBulkRepo(transaction, packageId, scope);
    if (!matchesBulkSnapshot(current, payload.expected_items ?? payload.expected_pending_items)) {
      throw new ApiError(409, "Item decisions changed. Refresh the category before trying again.", "CFO_BULK_ITEMS_CONFLICT");
    }
    if (decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION) {
      for (const item of current) await invalidateCeoItemAcceptance(transaction,item.id);
    }
    const updated = await updateCfoPackageItemsBulkRepo(transaction, {
      package_id: packageId,
      scope,
      decision,
      note: decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION ? payload.note : null,
      actor_user_id: actorUserId,
    });
    if (updated.length !== current.length) {
      throw new ApiError(409, "Items changed during bulk review. No decisions were saved.", "CFO_BULK_ITEMS_CONFLICT");
    }
    const action = decision === CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT
      ? CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ITEM_ACCEPTED
      : CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ITEM_NEEDS_MODIFICATION;
    // One item-level event per changed row keeps the timeline as complete as manual review.
    for (const item of updated) {
      await createWorkflowHistoryRepo(transaction, {
        financial_year_id: pkg.financial_year_id,
        entity_type: "CATEGORY_BUDGET_PACKAGE_ITEM",
        entity_id: item.id,
        action,
        old_status: item.old_status,
        new_status: item.new_status,
        old_values_json: JSON.stringify({ cfo_review_note: item.old_note, cfo_reviewed_by: item.old_reviewed_by, cfo_reviewed_at: item.old_reviewed_at }),
        new_values_json: JSON.stringify({ bulk: true, scope, package_id: packageId }),
        note: decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION ? payload.note : null,
        user_role_id: getUserRoleId(budgetAccess),
        acting_workspace: getActingWorkspace(budgetAccess),
        created_by: actorUserId,
      });
    }
    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: pkg.financial_year_id,
      entity_type: "CATEGORY_BUDGET_PACKAGE",
      entity_id: packageId,
      action: scope === "ALL"
        ? (decision === CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT ? "CFO_PACKAGE_ALL_ITEMS_ACCEPTED" : CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ALL_ITEMS_NEED_MODIFICATION)
        : (decision === CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT ? CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.PENDING_ITEMS_ACCEPTED : CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.PENDING_ITEMS_NEED_MODIFICATION),
      new_values_json: JSON.stringify({ scope, affectedCount: updated.length, affectedItemIds: updated.map(item => Number(item.id)) }),
      note: decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION ? payload.note : null,
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });
  });
  return loadPackageDetail(packageId);
}

export async function acceptPendingCfoItemsService(args) {
  return bulkDecideCfoItemsService({ ...args, payload: {...args.payload, scope: "PENDING"}, decision: CFO_PACKAGE_REVIEW_DECISIONS.ACCEPT });
}

export async function markAllCfoPackageItemsNeedModificationService(args) {
  return bulkDecideCfoItemsService({ ...args, payload: {...args.payload, scope: "PENDING"}, decision: CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION });
}

export async function returnCfoPackageToCategoryManagerService({
  packageId,
  payload,
  actorUserId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to return CFO packages",
  );

  const returned = await withTransaction(async (transaction) => {
    const packageRow = await findCfoPackageByIdRepo({ packageId }, transaction);
    assertPackageExists(packageRow);
    assertPackageInCfoReview(packageRow);
    assertFinancialYearOpen(packageRow);

    const counts = await countPackageCfoReviewStatusesRepo(
      { packageId },
      transaction,
    );

    if (counts.total_count === 0) {
      throw new ApiError(
        400,
        "Package has no active items to review",
        "CFO_PACKAGE_HAS_NO_ITEMS",
      );
    }

    if (counts.pending_count > 0) {
      throw new ApiError(
        400,
        "Every package item must be accepted or marked as needing modification before returning the package",
        "CFO_PACKAGE_HAS_PENDING_ITEMS",
        counts,
      );
    }

    if (counts.needs_modification_count === 0) {
      throw new ApiError(
        400,
        "At least one package item must be marked as needing modification before returning the package",
        "CFO_PACKAGE_RETURN_REQUIRES_MODIFICATION_ITEM",
        counts,
      );
    }

    // Capture the baseline for the entire category before CM or Purchasing
    // can change any of its values in the following review cycle.
    await captureCfoPackageReturnTotalRepo(transaction, {
      packageId, actorUserId,
    });

    const snapshotCount = await createCfoPackageItemReturnSnapshotsRepo(
      transaction,
      {
        package_id: packageId,
        reason: payload.reason,
        actor_user_id: actorUserId,
      },
    );

    const updated = await returnPackageToCategoryManagerRepo(transaction, {
      package_id: packageId,
      row_version: payload.row_version,
      reason: payload.reason,
      actor_user_id: actorUserId,
    });

    if (!updated) {
      throw new ApiError(
        409,
        "Package was changed by another user",
        "CFO_PACKAGE_CONFLICT",
      );
    }

    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: packageRow.financial_year_id,
      entity_type: "CATEGORY_BUDGET_PACKAGE",
      entity_id: packageId,
      action: CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.PACKAGE_RETURNED,
      old_status: CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW,
      new_status: CATEGORY_PACKAGE_STATUS.RETURNED_BY_CFO,
      note: payload.reason,
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });

    return {
      packageId,
      categoryId: packageRow.budget_category_id,
      categoryName: packageRow.category_name,
      financialYear: packageRow.financial_year,
      reason: payload.reason,
      needsModificationCount: counts.needs_modification_count,
      snapshotCount,
    };
  });

  await queueNotification({
    notificationType: NOTIFICATION_TYPES.CATEGORY_BUDGET_PACKAGE_RETURNED,
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: packageId,
    payload: {
      packageId,
      categoryId: returned.categoryId,
      categoryName: returned.categoryName,
      financialYear: returned.financialYear,
      reason: returned.reason,
      needsModificationCount: returned.needsModificationCount,
      returnedBy: actorUserId,
      actorUserId,
    },
  });

  return loadPackageDetail(packageId);
}

export async function completeCfoPackageReviewService({
  packageId,
  payload,
  actorUserId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to complete CFO package reviews",
  );

  const completed = await withTransaction(async (transaction) => {
    const packageRow = await findCfoPackageByIdRepo({ packageId }, transaction);
    assertPackageExists(packageRow);
    assertPackageInCfoReview(packageRow);
    assertFinancialYearOpen(packageRow);

    const counts = await countPackageCfoReviewStatusesRepo(
      { packageId },
      transaction,
    );

    const allRejected = counts.total_count === 0 &&
      (await countRejectedPurchasingModelsRepo({ packageId }, transaction)) > 0;
    if ((!allRejected && counts.total_count === 0) || counts.accepted_count !== counts.total_count) {
      throw new ApiError(
        400,
        "Every active package item must be accepted before CFO review can be completed",
        "CFO_PACKAGE_ITEMS_NOT_ACCEPTED",
        counts,
      );
    }

    const updated = await completeCfoPackageReviewRepo(transaction, {
      package_id: packageId,
      row_version: payload.row_version,
      actor_user_id: actorUserId,
    });

    if (!updated) {
      throw new ApiError(
        409,
        "Package was changed by another user",
        "CFO_PACKAGE_CONFLICT",
      );
    }

    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: packageRow.financial_year_id,
      entity_type: "CATEGORY_BUDGET_PACKAGE",
      entity_id: packageId,
      action: CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.PACKAGE_COMPLETED,
      old_status: CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW,
      new_status: CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED,
      note: payload.note,
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });

    return {
      packageId,
      categoryId: packageRow.budget_category_id,
      categoryName: packageRow.category_name,
      financialYear: packageRow.financial_year,
      acceptedItemCount: counts.accepted_count,
    };
  });

  await queueNotification({
    notificationType: NOTIFICATION_TYPES.CATEGORY_BUDGET_PACKAGE_COMPLETED,
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: packageId,
    payload: {
      packageId,
      categoryId: completed.categoryId,
      categoryName: completed.categoryName,
      financialYear: completed.financialYear,
      acceptedItemCount: completed.acceptedItemCount,
      completedBy: actorUserId,
      actorUserId,
    },
  });

  return loadPackageDetail(packageId);
}

export async function reopenCfoPackageReviewService({
  packageId,
  payload,
  actorUserId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to reopen CFO package reviews",
  );

  await withTransaction(async (transaction) => {
    const packageRow = await findCfoPackageByIdRepo({ packageId }, transaction);
    assertPackageExists(packageRow);
    assertFinancialYearOpen(packageRow);

    if (packageRow.status !== CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED) {
      throw new ApiError(
        400,
        "Only completed CFO package reviews can be reopened",
        "CFO_PACKAGE_REOPEN_STATUS_INVALID",
      );
    }

    await lockExecutiveYear(transaction, packageRow.financial_year_id);
    const ceoState = await getCeoPackageState(packageId, transaction);
    if (['IN_REVIEW','COMPLETED'].includes(ceoState?.ceo_review_state)) {
      throw new ApiError(409, 'Package is already in CEO review. Only a CEO return can restart CFO review.', 'CEO_REVIEW_ACTIVE');
    }
    const finalized = await findAnnualCfoReviewFinalizationRepo(
      { financialYearId: packageRow.financial_year_id },
      transaction,
    );

    if (finalized) {
      throw new ApiError(
        409,
        "This financial year's CFO package review has already been finalized",
        "CFO_ANNUAL_REVIEW_ALREADY_FINALIZED",
      );
    }

    const reopened = await reopenCfoPackageReviewRepo(transaction, {
      package_id: packageId,
      row_version: payload.row_version,
      actor_user_id: actorUserId,
    });

    if (!reopened) {
      throw new ApiError(
        409,
        "Package was changed by another user",
        "CFO_PACKAGE_CONFLICT",
      );
    }

    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: packageRow.financial_year_id,
      entity_type: "CATEGORY_BUDGET_PACKAGE",
      entity_id: packageId,
      action: CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.PACKAGE_REOPENED,
      old_status: CATEGORY_PACKAGE_STATUS.CFO_REVIEW_COMPLETED,
      new_status: CATEGORY_PACKAGE_STATUS.IN_CFO_REVIEW,
      note: payload.reason,
      old_values_json: JSON.stringify(packageRow),
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });
  });

  return loadPackageDetail(packageId);
}

export async function finalizeAnnualCfoPackageReviewService({
  financialYearId,
  payload,
  actorUserId,
  budgetAccess,
}) {
  assertPermission(
    budgetAccess,
    CFO_PACKAGE_REVIEW_PERMISSIONS.APPROVE,
    "CFO_PACKAGE_APPROVE_DENIED",
    "You do not have permission to finalize CFO package review",
  );

  const finalizedSummary = await withTransaction(async (transaction) => {
    await lockExecutiveYear(transaction, financialYearId);
    const summary = await getFinancialYearPackageCompletionSummaryRepo(
      { financialYearId },
      transaction,
    );

    if (summary.financial_year_status !== "OPEN") {
      throw new ApiError(
        400,
        "CFO Package Review can only be finalized while the financial year is OPEN",
        "FINANCIAL_YEAR_NOT_OPEN",
      );
    }

    if (summary.package_count < 3) {
      throw new ApiError(
        400,
        "Cannot finalize CFO package review. All three category packages must exist.",
        "CFO_ANNUAL_REVIEW_MISSING_PACKAGES",
        summary,
      );
    }

    if (summary.incomplete_count > 0) {
      throw new ApiError(
        400,
        `Cannot finalize CFO package review. ${summary.incomplete_count} category package(s) are not completed.`,
        "CFO_ANNUAL_REVIEW_HAS_INCOMPLETE_PACKAGES",
        summary,
      );
    }

    const finalized = await findAnnualCfoReviewFinalizationRepo(
      { financialYearId },
      transaction,
    );

    if (finalized) {
      throw new ApiError(
        409,
        "This financial year's CFO package review has already been finalized",
        "CFO_ANNUAL_REVIEW_ALREADY_FINALIZED",
      );
    }

    await createWorkflowHistoryRepo(transaction, {
      financial_year_id: financialYearId,
      entity_type: "FINANCIAL_YEAR",
      entity_id: financialYearId,
      action: CFO_PACKAGE_REVIEW_WORKFLOW_ACTIONS.ANNUAL_REVIEW_FINALIZED,
      old_status: "OPEN",
      new_status: "OPEN",
      note:
        payload.note ||
        "CFO finalized all category package reviews for the financial year",
      new_values_json: JSON.stringify(summary),
      user_role_id: getUserRoleId(budgetAccess),
      acting_workspace: getActingWorkspace(budgetAccess),
      created_by: actorUserId,
    });

    await handoffToCeo(transaction,financialYearId,actorUserId);
    return summary;
  });

  await queueNotification({
    notificationType: NOTIFICATION_TYPES.CFO_ANNUAL_PACKAGE_REVIEW_FINALIZED,
    entityType: "FINANCIAL_YEAR",
    entityId: financialYearId,
    payload: {
      financialYearId,
      financialYear: finalizedSummary.financial_year,
      totalPackageCount: finalizedSummary.package_count,
      completedPackageCount:
        finalizedSummary.package_count - finalizedSummary.incomplete_count,
      finalizedBy: actorUserId,
      actorUserId,
    },
  });

  await queueNotification({notificationType:'CFO_BUDGET_SUBMITTED_TO_CEO',entityType:'FINANCIAL_YEAR',entityId:financialYearId,payload:{financialYearId,financialYear:finalizedSummary.financial_year,totalPackageCount:finalizedSummary.package_count,finalizedBy:actorUserId,actorUserId}});
  const rows = await listCfoPackagesRepo({ financialYearId });
  return rows.map(mapCfoPackageQueueRow);
}
