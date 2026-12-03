export function scopedReviewItems(pkg, scope = "PENDING") {
  return (pkg?.items || []).filter(item => scope === "ALL" || item.cfo_review_status === "PENDING_CFO_REVIEW");
}
export function reviewSnapshot(pkg, scope = "PENDING") {
  return scopedReviewItems(pkg, scope).map(item => ({ id: Number(item.id), row_version: item.row_version }));
}
export const pendingCfoSnapshot = pkg => reviewSnapshot(pkg);

/** Editable draft of the category return reason based on already recorded item notes. */
export function suggestCfoReturnReason(pkg, stage = "CFO") {
  const flagged = (pkg?.items || []).filter(item => item.cfo_review_status === "NEEDS_MODIFICATION");
  if (!flagged.length) return "";
  const category = String(pkg?.category_name || "Category").trim();
  return `${category} package returned for revision. ${flagged.length} item${flagged.length === 1 ? " requires" : "s require"} modification; see the saved ${stage} feedback for the affected items.`;
}
