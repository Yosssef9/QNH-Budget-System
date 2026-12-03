// Read access is independent of the annual executive handoff.
const CFO_VISIBLE_STATUSES = Object.freeze(["IN_CFO_REVIEW", "RETURNED_BY_CFO", "CFO_REVIEW_COMPLETED"]);
export function isCeoPackageVisible(pkg) {
  return Boolean(pkg?.ceo_review_required && (pkg.ceo_submitted_at || CFO_VISIBLE_STATUSES.includes(pkg.status)));
}
export function canMutateCeoPackage(pkg, year, cfoFinalized, allowedState = "IN_REVIEW") {
  return Boolean(year?.ceo_review_required && year.status === "OPEN" && !year.ceo_review_finalized_at &&
    pkg?.ceo_submitted_at && pkg.status === "CFO_REVIEW_COMPLETED" && pkg.ceo_review_state === allowedState && cfoFinalized);
}
export function ceoVisiblePackageSql(alias) {
  return `(${alias}.ceo_submitted_at IS NOT NULL OR ${alias}.status IN (${CFO_VISIBLE_STATUSES.map(s => `'${s}'`).join(", ")}))`;
}
export function bulkScopeItems(items, scope, statusField, pendingStatus) {
  if (scope !== "ALL" && scope !== "PENDING") throw new Error("Invalid bulk review scope");
  return scope === "ALL" ? items : items.filter(item => item[statusField] === pendingStatus);
}
export function matchesBulkSnapshot(items, snapshot) {
  if (!Array.isArray(snapshot) || !items.length || items.length !== snapshot.length) return false;
  const expected = new Map(snapshot.map(item => [Number(item.id), item.row_version]));
  return expected.size === items.length && items.every(item => expected.get(Number(item.id)) === item.row_version);
}

/** A valid annual CFO handoff determines the review being presented, not who may mutate it. */
export function ceoDisplayStage(cfoFinalized) {
  return cfoFinalized ? "CEO" : "CFO";
}

/** The shared UI consumes legacy CFO-shaped fields. Never persist this projection. */
export function projectExecutiveItem(item, review, displayStage) {
  const cfo = {
    cfo_review_status: review?.cfo_review_status ?? item.cfo_review_status,
    cfo_review_note: review ? review.cfo_review_note : item.cfo_review_note,
    cfo_reviewed_at: review ? review.cfo_reviewed_at : item.cfo_reviewed_at,
    cfo_reviewed_by: review ? review.cfo_reviewed_by : item.cfo_reviewed_by,
    cfo_reviewed_by_name: review ? review.cfo_reviewed_by_name : item.cfo_reviewed_by_name,
  };
  const ceo = {
    cfo_review_status: ({PENDING: 'PENDING_CFO_REVIEW', ACCEPTED: 'CFO_ACCEPTED', NEEDS_MODIFICATION: 'NEEDS_MODIFICATION'})[review?.ceo_review_status] || 'PENDING_CFO_REVIEW',
    cfo_review_note: review?.ceo_review_note ?? null,
    cfo_reviewed_at: review?.ceo_reviewed_at ?? null,
    cfo_reviewed_by: review?.ceo_reviewed_by ?? null,
    cfo_reviewed_by_name: review?.ceo_reviewed_by_name ?? null,
  };
  return {...item, upstream_cfo_review_status:cfo.cfo_review_status, upstream_cfo_review_note:cfo.cfo_review_note,
    ...(displayStage === 'CFO' ? cfo : ceo), review_display_stage:displayStage};
}
