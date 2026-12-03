import { PERMISSION_CODES } from "../../../shared/permissions/permissionCodes.js";
import { ApiError } from "../../utils/apiError.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { getCeoPackageState, getCeoSubItemPackageId, getCeoYear } from "./ceoReview.repository.js";
import { assertCeoPackageVisible } from "./ceoReview.projection.js";
import { getBudgetExclusionsForExecutive } from "../budget-exclusions/budgetExclusions.routes.js";
import express from "express";

import { verifyPortalJwt } from "../../shared/auth/verifyPortalJwt.js";
import { resolveBudgetWorkspace } from "../../shared/middleware/resolveBudgetWorkspace.js";
import { requireBudgetPermission } from "../../shared/middleware/requireBudgetPermission.js";
import { CFO_PACKAGE_REVIEW_PERMISSIONS } from "./cfoPackageReview.constants.js";
import {
  acceptPendingCfoItems,
  bulkReviewExecutiveItems,
  completeCfoPackageReview,
  downloadCfoPackageSubItemAttachment,
  finalizeAnnualCfoPackageReview,
  getCfoFinancialYearDistribution,
  getCfoPackage,
  getCfoPackageDistribution,
  getCfoPackageItemDetail,
  getCfoPackageItemComparison,
  getCfoPackageTimeline,
  listCfoPackageSubItemAttachments,
  listCfoFinancialYears,
  listCfoPackages,
  markAllCfoPackageItemsNeedModification,
  reopenCfoPackageReview,
  returnCfoPackageToCategoryManager,
  setCfoPackageItemDecision,
} from "./cfoPackageReview.controller.js";

import { getCfoRevisionComparison } from "./cfoRevisionTracking.controller.js";

export function createExecutiveReviewRouter(stage = 'CFO') {
const router = express.Router();
const permissions = stage === 'CEO' ? { VIEW: PERMISSION_CODES.VIEW_CEO_CATEGORY_BUDGET_PACKAGES, APPROVE: PERMISSION_CODES.APPROVE_CEO_CATEGORY_BUDGET_PACKAGES } : CFO_PACKAGE_REVIEW_PERMISSIONS;

router.use(verifyPortalJwt);
router.use(resolveBudgetWorkspace);
if(stage === 'CEO') {
  router.use(requireBudgetPermission(permissions.VIEW));
  router.use((req,res,next)=>{
    if(req.budgetAccess?.workspaceType !== 'GLOBAL') return next(new ApiError(403,'Global CEO workspace required'));
    req.budgetAccess={...req.budgetAccess,executiveReviewStage:'CEO'};
    next();
  });
  const guardPackage=asyncHandler(async(req,res,next)=>{
    const id=Number(req.params.packageId);
    if(!Number.isSafeInteger(id)||id<=0) throw new ApiError(400,'Invalid package ID');
    assertCeoPackageVisible(await getCeoPackageState(id)); next();
  });
  router.use('/packages/:packageId',guardPackage);
  router.use('/sub-items/:packageSubItemId',asyncHandler(async(req,res,next)=>{
    const id=Number(req.params.packageSubItemId);
    if(!Number.isSafeInteger(id)||id<=0) throw new ApiError(400,'Invalid model ID');
    const packageId=await getCeoSubItemPackageId(id);
    if(!packageId) throw new ApiError(404,'Model not found');
    assertCeoPackageVisible(await getCeoPackageState(packageId)); next();
  }));
  router.use('/financial-years/:financialYearId',asyncHandler(async(req,res,next)=>{
    const id=Number(req.params.financialYearId);
    if(!Number.isSafeInteger(id)||id<=0) throw new ApiError(400,'Invalid year ID');
    const year=await getCeoYear(id);
    if(!year?.ceo_review_required || !year.visible_count) throw new ApiError(404,'No budget packages available for CEO review');
    next();
  }));
  router.get('/financial-years/:financialYearId/exclusions',getBudgetExclusionsForExecutive);
}

router.get(
  "/financial-years",
  requireBudgetPermission(permissions.VIEW),
  listCfoFinancialYears,
);

router.get(
  "/packages",
  requireBudgetPermission(permissions.VIEW),
  listCfoPackages,
);

router.get(
  "/packages/:packageId/revision-comparison",
  requireBudgetPermission(permissions.VIEW),
  getCfoRevisionComparison,
);

router.get(
  "/packages/:packageId",
  requireBudgetPermission(permissions.VIEW),
  getCfoPackage,
);

router.get(
  "/packages/:packageId/distribution",
  requireBudgetPermission(permissions.VIEW),
  getCfoPackageDistribution,
);

router.get(
  "/packages/:packageId/timeline",
  requireBudgetPermission(permissions.VIEW),
  getCfoPackageTimeline,
);

router.get(
  "/packages/:packageId/items/:packageItemId/comparison",
  requireBudgetPermission(permissions.VIEW),
  getCfoPackageItemComparison,
);

router.get(
  "/packages/:packageId/items/:packageItemId",
  requireBudgetPermission(permissions.VIEW),
  getCfoPackageItemDetail,
);

router.get(
  "/sub-items/:packageSubItemId/attachments",
  requireBudgetPermission(permissions.VIEW),
  listCfoPackageSubItemAttachments,
);

router.get(
  "/sub-items/:packageSubItemId/attachments/:attachmentId/download",
  requireBudgetPermission(permissions.VIEW),
  downloadCfoPackageSubItemAttachment,
);

router.patch(
  "/packages/:packageId/items/:packageItemId/decision",
  requireBudgetPermission(permissions.APPROVE),
  setCfoPackageItemDecision,
);

router.patch(
  "/packages/:packageId/items/bulk-review",
  requireBudgetPermission(permissions.APPROVE),
  bulkReviewExecutiveItems,
);

router.patch(
  "/packages/:packageId/items/pending/accept",
  requireBudgetPermission(permissions.APPROVE),
  acceptPendingCfoItems,
);

router.patch(
  "/packages/:packageId/items/needs-modification",
  requireBudgetPermission(permissions.APPROVE),
  markAllCfoPackageItemsNeedModification,
);

router.patch(
  "/packages/:packageId/return",
  requireBudgetPermission(permissions.APPROVE),
  returnCfoPackageToCategoryManager,
);

router.patch(
  "/packages/:packageId/complete",
  requireBudgetPermission(permissions.APPROVE),
  completeCfoPackageReview,
);

router.patch(
  "/packages/:packageId/reopen",
  requireBudgetPermission(permissions.APPROVE),
  reopenCfoPackageReview,
);

router.patch(
  "/financial-years/:financialYearId/finalize",
  requireBudgetPermission(permissions.APPROVE),
  finalizeAnnualCfoPackageReview,
);

router.get(
  "/financial-years/:financialYearId/distribution",
  requireBudgetPermission(permissions.VIEW),
  getCfoFinancialYearDistribution,
);

return router;
}
export default createExecutiveReviewRouter();
