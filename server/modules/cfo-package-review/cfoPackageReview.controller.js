import * as ceo from "./ceoReview.service.js";
const stage = req => req.budgetAccess?.executiveReviewStage === 'CEO' ? 'CEO' : 'CFO';
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/apiResponse.js";
import { auditLog } from "../../utils/audit.js";
import {
  acceptPendingCfoItemsService,
  bulkDecideCfoItemsService,
  completeCfoPackageReviewService,
  downloadCfoPackageSubItemAttachmentService,
  finalizeAnnualCfoPackageReviewService,
  getCfoFinancialYearDistributionService,
  getCfoPackageItemDetailService,
  getCfoPackageItemComparisonService,
  getCfoPackageDistributionService,
  getCfoPackageService,
  getCfoPackageTimelineService,
  listCfoFinancialYearsService,
  listCfoPackageSubItemAttachmentsService,
  listCfoPackagesService,
  markAllCfoPackageItemsNeedModificationService,
  reopenCfoPackageReviewService,
  returnCfoPackageToCategoryManagerService,
  setCfoPackageItemDecisionService,
} from "./cfoPackageReview.service.js";
import {
  validateBulkPendingItemsPayload,
  validateExecutiveBulkReviewPayload,
  validateCfoDecisionPayload,
  validateCompletePackagePayload,
  validateFinalizeAnnualReviewPayload,
  validateFinancialYearId,
  validateOptionalFinancialYearId,
  validateMarkAllNeedsModificationPayload,
  validatePackageId,
  validatePackageItemId,
  validateReopenPackagePayload,
  validateReturnPackagePayload,
} from "./cfoPackageReview.validators.js";
import {
  validateAttachmentId,
  validatePackageSubItemId,
} from "../category-packages/categoryPackages.validators.js";

function buildContentDisposition(fileName) {
  const safeName = String(fileName || "attachment").replace(/[\r\n"]/g, "_");

  const encodedName = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  const fallbackName = safeName.normalize("NFKD").replace(/[^\x20-\x7E]/g, "_");

  return (
    `attachment; ` +
    `filename="${fallbackName}"; ` +
    `filename*=UTF-8''${encodedName}`
  );
}

export const listCfoPackages = asyncHandler(async (req, res) => {
  const financialYearId = validateOptionalFinancialYearId(
    req.query.financialYearId,
  );
  const data = await listCfoPackagesService({
    financialYearId,
    budgetAccess: req.budgetAccess,
  });

  res.json(new ApiResponse({ message: "CFO packages fetched".replaceAll("CFO", stage(req)), data }));
});

export const listCfoFinancialYears = asyncHandler(async (req, res) => {
  const data = await listCfoFinancialYearsService({
    budgetAccess: req.budgetAccess,
  });

  res.json(new ApiResponse({ message: "CFO financial years fetched".replaceAll("CFO", stage(req)), data }));
});

export const getCfoPackage = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const data = await getCfoPackageService({
    packageId,
    budgetAccess: req.budgetAccess,
  });

  res.json(new ApiResponse({ message: "CFO package fetched".replaceAll("CFO", stage(req)), data }));
});

export const getCfoPackageDistribution = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const packageItemId = req.query.packageItemId
    ? validatePackageItemId(req.query.packageItemId)
    : null;
  const data = await getCfoPackageDistributionService({
    packageId,
    packageItemId,
    budgetAccess: req.budgetAccess,
  });

  res.json(
    new ApiResponse({
      message: "CFO package distribution fetched".replaceAll("CFO", stage(req)),
      data,
    }),
  );
});

export const getCfoFinancialYearDistribution = asyncHandler(
  async (req, res) => {
    const financialYearId = validateFinancialYearId(
      req.params.financialYearId,
    );
    const data = await getCfoFinancialYearDistributionService({
      financialYearId,
      budgetAccess: req.budgetAccess,
    });

    res.json(
      new ApiResponse({
        message: "CFO financial year distribution fetched".replaceAll("CFO", stage(req)),
        data,
      }),
    );
  },
);

export const getCfoPackageTimeline = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const data = await getCfoPackageTimelineService({
    packageId,
    budgetAccess: req.budgetAccess,
  });

  res.json(new ApiResponse({ message: "CFO package timeline fetched".replaceAll("CFO", stage(req)), data }));
});

export const getCfoPackageItemComparison = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const packageItemId = validatePackageItemId(req.params.packageItemId);
  const data = await getCfoPackageItemComparisonService({
    packageId,
    packageItemId,
    budgetAccess: req.budgetAccess,
  });

  res.json(
    new ApiResponse({ message: "CFO package item comparison fetched".replaceAll("CFO", stage(req)), data }),
  );
});

export const getCfoPackageItemDetail = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const packageItemId = validatePackageItemId(req.params.packageItemId);
  const data = await getCfoPackageItemDetailService({
    packageId,
    packageItemId,
    budgetAccess: req.budgetAccess,
  });

  res.json(new ApiResponse({ message: "CFO package item fetched".replaceAll("CFO", stage(req)), data }));
});

export const listCfoPackageSubItemAttachments = asyncHandler(
  async (req, res) => {
    const packageSubItemId = validatePackageSubItemId(
      req.params.packageSubItemId,
    );

    const data = await listCfoPackageSubItemAttachmentsService({
      packageSubItemId,
      budgetAccess: req.budgetAccess,
    });

    res.json(
      new ApiResponse({
        message: "CFO package sub-item attachments fetched".replaceAll("CFO", stage(req)),
        data,
      }),
    );
  },
);

export const downloadCfoPackageSubItemAttachment = asyncHandler(
  async (req, res, next) => {
    const packageSubItemId = validatePackageSubItemId(
      req.params.packageSubItemId,
    );
    const attachmentId = validateAttachmentId(req.params.attachmentId);

    const download = await downloadCfoPackageSubItemAttachmentService({
      packageSubItemId,
      attachmentId,
      budgetAccess: req.budgetAccess,
    });

    await auditLog(req, {
      action: "DOWNLOAD_CFO_PACKAGE_SUB_ITEM_ATTACHMENT".replace("CFO", stage(req)),
      entityType: "CATEGORY_PACKAGE_SUB_ITEM_ATTACHMENT",
      entityId: String(attachmentId),
      entityName: "Category Package Sub-Item Attachment",
      description: "Downloaded package sub-item attachment during CFO review".replaceAll("CFO", stage(req)),
      newValues: {
        packageSubItemId,
        fileName: download.fileName,
      },
    });

    res.setHeader("Content-Type", download.mimeType);
    res.setHeader("Content-Length", String(download.fileSizeBytes));
    res.setHeader(
      "Content-Disposition",
      buildContentDisposition(download.fileName),
    );
    download.stream.on("error", next);
    download.stream.pipe(res);
  },
);

export const setCfoPackageItemDecision = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const packageItemId = validatePackageItemId(req.params.packageItemId);
  const payload = validateCfoDecisionPayload(req.body);

  const data = await (stage(req) === "CEO" ? ceo.setCeoPackageItemDecisionService : setCfoPackageItemDecisionService)({
    packageId,
    packageItemId,
    payload,
    actorUserId: req.user.userId,
    budgetAccess: req.budgetAccess,
  });

  await auditLog(req, {
    action: "SET_CFO_PACKAGE_ITEM_DECISION".replace("CFO", stage(req)),
    entityType: "CATEGORY_BUDGET_PACKAGE_ITEM",
    entityId: String(packageItemId),
    entityName: "Category Budget Package Item",
    description: "Set CFO package item decision".replaceAll("CFO", stage(req)),
    newValues: payload,
  });

  res.json(new ApiResponse({ message: "CFO decision saved".replaceAll("CFO", stage(req)), data }));
});

export const bulkReviewExecutiveItems = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const payload = validateExecutiveBulkReviewPayload(req.body);
  const args = { packageId, payload, actorUserId: req.user.userId, budgetAccess: req.budgetAccess };
  const accepting = payload.decision === "ACCEPT";
  const data = await (stage(req) === "CEO"
    ? ceo.bulkDecideCeoItemsService(args, accepting ? "ACCEPTED" : "NEEDS_MODIFICATION")
    : bulkDecideCfoItemsService({ ...args, decision: accepting ? "CFO_ACCEPTED" : "NEEDS_MODIFICATION" }));
  await auditLog(req, {
    action: `BULK_${stage(req)}_PACKAGE_ITEM_DECISION`,
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: String(packageId),
    entityName: "Category Budget Package",
    description: `${stage(req)} ${accepting ? "accepted" : "marked for modification"} ${payload.expected_items.length} items (${payload.scope})`,
    newValues: { decision: payload.decision, scope: payload.scope, note: payload.note, affectedItemIds: payload.expected_items.map(item => item.id) },
  });
  res.json(new ApiResponse({ message: accepting ? "Items accepted" : "Items marked as needing modification", data }));
});

export const acceptPendingCfoItems = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const payload = validateBulkPendingItemsPayload(req.body);
  const data = await (stage(req) === "CEO" ? ceo.acceptPendingCeoItemsService : acceptPendingCfoItemsService)({
    packageId, payload, actorUserId: req.user.userId, budgetAccess: req.budgetAccess,
  });
  await auditLog(req, {
    action: `ACCEPT_${payload.scope}_${stage(req)}_PACKAGE_ITEMS`,
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: String(packageId),
    entityName: "Category Budget Package",
    description: `Accepted ${payload.expected_items.length} ${stage(req)} items (${payload.scope})`,
    newValues: { scope: payload.scope, affectedItemIds: payload.expected_items.map(item => item.id) },
  });
  res.json(new ApiResponse({ message: "CFO items accepted".replaceAll("CFO", stage(req)), data }));
});

export const markAllCfoPackageItemsNeedModification = asyncHandler(
  async (req, res) => {
    const packageId = validatePackageId(req.params.packageId);
    const payload = validateMarkAllNeedsModificationPayload(req.body);

    const data = await (stage(req) === "CEO" ? ceo.markAllCeoPackageItemsNeedModificationService : markAllCfoPackageItemsNeedModificationService)({
      packageId,
      payload,
      actorUserId: req.user.userId,
      budgetAccess: req.budgetAccess,
    });

    await auditLog(req, {
      action: `MARK_${payload.scope}_${stage(req)}_PACKAGE_ITEMS_NEED_MODIFICATION`,
      entityType: "CATEGORY_BUDGET_PACKAGE",
      entityId: String(packageId),
      entityName: "Category Budget Package",
      description: `Marked ${payload.scope.toLowerCase()} package items as needing modification`,
      newValues: { scope: payload.scope, note: payload.note, affectedItemIds: payload.expected_items.map(item => item.id) },
    });

    res.json(
      new ApiResponse({
        message: "Package items marked as needing modification",
        data,
      }),
    );
  },
);

export const returnCfoPackageToCategoryManager = asyncHandler(
  async (req, res) => {
    const packageId = validatePackageId(req.params.packageId);
    const payload = validateReturnPackagePayload(req.body);

    const data = await (stage(req) === "CEO" ? ceo.returnCeoPackageToCategoryManagerService : returnCfoPackageToCategoryManagerService)({
      packageId,
      payload,
      actorUserId: req.user.userId,
      budgetAccess: req.budgetAccess,
    });

    await auditLog(req, {
      action: "RETURN_CFO_PACKAGE_TO_CATEGORY_MANAGER".replace("CFO", stage(req)),
      entityType: "CATEGORY_BUDGET_PACKAGE",
      entityId: String(packageId),
      entityName: "Category Budget Package",
      description: "Returned category package to Category Manager",
      newValues: payload,
    });

    res.json(
      new ApiResponse({
        message: "Package returned to Category Manager",
        data,
      }),
    );
  },
);

export const completeCfoPackageReview = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const payload = validateCompletePackagePayload(req.body);

  const data = await (stage(req) === "CEO" ? ceo.completeCeoPackageReviewService : completeCfoPackageReviewService)({
    packageId,
    payload,
    actorUserId: req.user.userId,
    budgetAccess: req.budgetAccess,
  });

  await auditLog(req, {
    action: "COMPLETE_CFO_PACKAGE_REVIEW".replace("CFO", stage(req)),
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: String(packageId),
    entityName: "Category Budget Package",
    description: "Completed CFO package review".replaceAll("CFO", stage(req)),
    newValues: payload,
  });

  res.json(new ApiResponse({ message: "CFO package review completed".replaceAll("CFO", stage(req)), data }));
});

export const reopenCfoPackageReview = asyncHandler(async (req, res) => {
  const packageId = validatePackageId(req.params.packageId);
  const payload = validateReopenPackagePayload(req.body);

  const data = await (stage(req) === "CEO" ? ceo.reopenCeoPackageReviewService : reopenCfoPackageReviewService)({
    packageId,
    payload,
    actorUserId: req.user.userId,
    budgetAccess: req.budgetAccess,
  });

  await auditLog(req, {
    action: "REOPEN_CFO_PACKAGE_REVIEW".replace("CFO", stage(req)),
    entityType: "CATEGORY_BUDGET_PACKAGE",
    entityId: String(packageId),
    entityName: "Category Budget Package",
    description: "Reopened completed CFO package review".replaceAll("CFO", stage(req)),
    newValues: { reason: payload.reason },
  });

  res.json(new ApiResponse({ message: "CFO package review reopened".replaceAll("CFO", stage(req)), data }));
});

export const finalizeAnnualCfoPackageReview = asyncHandler(async (req, res) => {
  const financialYearId = validateFinancialYearId(req.params.financialYearId);
  const payload = validateFinalizeAnnualReviewPayload(req.body);

  const data = await (stage(req) === "CEO" ? ceo.finalizeAnnualCeoPackageReviewService : finalizeAnnualCfoPackageReviewService)({
    financialYearId,
    payload,
    actorUserId: req.user.userId,
    budgetAccess: req.budgetAccess,
  });

  await auditLog(req, {
    action: "FINALIZE_CFO_ANNUAL_PACKAGE_REVIEW".replace("CFO", stage(req)),
    entityType: "FINANCIAL_YEAR",
    entityId: String(financialYearId),
    entityName: "Financial Year",
    description: "Finalized CFO package review for all category packages".replaceAll("CFO", stage(req)),
    newValues: payload,
  });

  res.json(
    new ApiResponse({
      message: "CFO package review finalized for the financial year".replaceAll("CFO", stage(req)),
      data,
    }),
  );
});
