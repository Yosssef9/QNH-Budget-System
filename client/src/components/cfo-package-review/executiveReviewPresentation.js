import { getCfoPackageEligibility } from "./cfoTableSelectors.js";

export function getReviewDisplayStage(stage, year) {
  return stage === "CEO" && !year?.cfo_handoff_ready ? "CFO" : stage;
}

export function executiveReviewText(value, displayStage) {
  return displayStage === "CEO" ? String(value).replaceAll("CFO", "CEO") : value;
}

export function compactExecutiveItemStatusLabel(status) {
  return ({PENDING_CFO_REVIEW: "Pending", CFO_ACCEPTED: "Accepted", NEEDS_MODIFICATION: "Needs Modification"})[status] ?? null;
}

export function executiveItemStatusLabel(status, displayStage) {
  return ({PENDING_CFO_REVIEW: `Pending ${displayStage} Review`, CFO_ACCEPTED: `${displayStage} Accepted`, NEEDS_MODIFICATION: `${displayStage} Needs Modification`})[status] ?? null;
}

/** Reject a stale projection from a different stage (e.g. during annual handoff). */
export function matchesDisplayStage(stage, displayStage, projection) {
  return stage !== "CEO" || projection?.review_display_stage === displayStage;
}

// Expected workflow restrictions are notices, not technical errors.
const info = (message, key) => ({ tone: "info", message, key });
const warning = message => ({ tone: "warning", message });
const error = message => ({ tone: "error", message });
const waitingForCfo = () => info("Waiting for CFO submission. Review actions will become available once the CFO submits the budget.", "waiting-for-cfo-submission");

/** A single preflight for clicking AND confirming finalization. Server validation is authoritative. */
export function getFinalizationBlocker({stage, year, canDecide, loading, loadingFailed, busy, annualFinalized, packages = [], loadedPackages = [], stageMismatch = false}) {
  if (!canDecide) return warning(`You do not have permission to finalize ${stage} review.`);
  if (busy) return info("A review action is in progress. Please try again when it finishes.");
  if (loadingFailed) return error("Could not load all budget packages. Refresh before finalizing.");
  if (loading || stageMismatch) return info("Budget review data is refreshing. Try again when it is ready.");
  if (!year?.id) return warning("Select a financial year first.");
  if (annualFinalized) return info(`The annual ${stage} review has already been finalized.`);
  if (year.status !== "OPEN") return info(`FY ${year.year} is ${year.status}. Only open financial years can be finalized.`);
  if (stage === "CEO" && !year.cfo_handoff_ready) return waitingForCfo();
  const required = Math.max(3, Number(year.package_count || 0));
  if (packages.length < required) return warning(`Only ${packages.length} of ${required} category packages have reached review. All categories must be submitted and completed before finalization.`);
  const detailById = new Map(loadedPackages.map(pkg => [Number(pkg.id), pkg]));
  if (packages.some(pkg => !detailById.has(Number(pkg.id)))) return info("Some category details are still loading. Refresh before finalizing.");
  const incomplete = packages.filter(pkg => {
    const detail = detailById.get(Number(pkg.id));
    return pkg.status !== "CFO_REVIEW_COMPLETED" || detail.status !== "CFO_REVIEW_COMPLETED" ||
      (stage === "CEO" && (pkg.review_display_stage !== "CEO" || detail.review_display_stage !== "CEO"));
  });
  if (!incomplete.length) return null;
  const details = incomplete.map(pkg => {
    const detail = detailById.get(Number(pkg.id));
    const items = detail?.items;
    const pending = items ? items.filter(i => !i.cfo_review_status || i.cfo_review_status === "PENDING_CFO_REVIEW").length : Number(pkg.summary?.pending_items || 0);
    const needs = items ? items.filter(i => i.cfo_review_status === "NEEDS_MODIFICATION").length : Number(pkg.summary?.needs_modification_items || 0);
    const reasons = [];
    if (pending) reasons.push(`${pending} pending`);
    if (needs) reasons.push(`${needs} need modification`);
    return `${pkg.category_name || "Category"} (${reasons.join(", ") || "review not completed"})`;
  });
  return warning(`Cannot finalize: ${details.join("; ")}. Complete all category reviews first.`);
}

/** Workflow restrictions are explained when an authorized reviewer attempts an
 * action. This preflight never grants permission; the API must still validate. */
export function getReviewActionBlocker({ action, stage, year, canDecide, loading, loadingFailed, busy, annualFinalized, pkg, item }) {
  if (!canDecide) return warning(`You do not have permission to make ${stage} review decisions.`);
  if (busy) return info("A review action is in progress. Please try again when it finishes.");
  if (loadingFailed) return error("Could not load all budget packages. Refresh and try again.");
  if (loading) return info("Budget review data is refreshing. Please try again.");
  if (!year?.id) return warning("Select a financial year first.");
  if (year.status !== "OPEN") return info(`FY ${year.year} is ${year.status}. Review actions are only available in open financial years.`);
  if (stage === "CEO" && !year.cfo_handoff_ready) return waitingForCfo();
  if (annualFinalized) return info(stage === "CFO" && year.ceo_review_required ? "The CFO review has already been finalized and submitted to the CEO." : `The annual ${stage} review has already been finalized.`);
  if (!pkg) return info("No category package is available for this action. Refresh or select another category.");
  const name = pkg.category_name || "This category";
  const e = getCfoPackageEligibility(pkg, {canDecide, executiveStage:stage});
  if (stage === "CEO" && pkg.review_display_stage !== "CEO") return waitingForCfo();
  if (action === "REOPEN") {
    if (e.canReopen) return null;
    if (pkg.status === "CFO_REVIEW_COMPLETED") return info(`${name} cannot be reopened in the current workflow stage.`);
    return info(`${name} review must be completed before it can be reopened.`);
  }
  if (!e.editable) {
    if (pkg.status === "CFO_REVIEW_COMPLETED") return info(`${name} review is completed. Reopen the category review first.`);
    if (pkg.status === "RETURNED_BY_CFO") return info(`${name} has been returned to the Category Manager. Wait for the corrected package to reach ${stage} review.`);
    return info(`${name} is not currently available for ${stage} review.`);
  }
  if (action === "ACCEPT" || action === "NEEDS_MODIFICATION") {
    if (!item) return info("This item is no longer available for review. Refresh the page.");
    if (action === "ACCEPT" && item.cfo_review_status === "CFO_ACCEPTED") return info("This item has already been accepted.");
    return null;
  }
  if (action === "BULK_REVIEW") return e.canBulkReview ? null : info(`${name} has no eligible items to review.`);
  if (action === "RETURN") {
    if (e.counts.pending) return warning(`${name}: decide all ${e.counts.pending} pending item(s) before returning the package.`);
    if (!e.counts.needs) return warning(`${name}: mark at least one item as Needs Modification before returning the package.`);
    return e.canReturn ? null : info(`${name} cannot be returned in its current state.`);
  }
  if (action === "COMPLETE") {
    if (e.counts.pending) return warning(`${name}: review all ${e.counts.pending} pending item(s) before completing the package.`);
    if (e.counts.needs) return warning(`${name}: ${e.counts.needs} item(s) require modification. Resolve them or return the package to the Category Manager.`);
    return e.canComplete ? null : warning(`${name} cannot be completed without eligible items or a valid purchasing exclusion.`);
  }
  return info("This review action is not available.");
}
