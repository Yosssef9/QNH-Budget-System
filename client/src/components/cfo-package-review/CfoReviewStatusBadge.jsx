import { useExecutiveReview } from "./ExecutiveReviewContext";
import { compactExecutiveItemStatusLabel } from "./executiveReviewPresentation";
import { MessageSquareWarning } from "lucide-react";
import CfoActionTooltip from "./CfoActionTooltip";

const STATUS_STYLES = {
  DRAFT: "border-slate-200 bg-slate-50 text-slate-700",
  IN_PURCHASING_REVIEW: "border-blue-200 bg-blue-50 text-blue-700",
  IN_CFO_REVIEW: "border-blue-200 bg-blue-50 text-blue-700",
  RETURNED_BY_CFO: "border-amber-200 bg-amber-50 text-amber-700",
  CFO_REVIEW_COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  PENDING_CFO_REVIEW: "border-amber-200 bg-amber-50 text-amber-700",
  CFO_ACCEPTED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  NEEDS_MODIFICATION: "border-amber-200 bg-amber-50 text-amber-700",
  RECONCILED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  SHORT: "border-amber-200 bg-amber-50 text-amber-700",
  EXCESS: "border-red-200 bg-red-50 text-red-700",
  NEEDS_RECONCILIATION: "border-amber-200 bg-amber-50 text-amber-700",
  NOT_CONFIGURED: "border-slate-200 bg-slate-50 text-slate-700",
};

const STATUS_LABELS = {
  DRAFT: "Draft",
  IN_PURCHASING_REVIEW: "In Purchasing review",
  WAITING_FOR_CFO: "Waiting for CFO",
  IN_CFO_REVIEW: "In CFO review",
  RETURNED_BY_CFO: "Returned to Category Manager",
  CFO_REVIEW_COMPLETED: "CFO review completed",
  PENDING_CFO_REVIEW: "Pending CFO review",
  CFO_ACCEPTED: "Accepted",
  NEEDS_MODIFICATION: "Needs modification",
  RECONCILED: "Reconciled",
  SHORT: "Short",
  EXCESS: "Excess",
  NEEDS_RECONCILIATION: "Needs reconciliation",
  NOT_CONFIGURED: "Not configured",
};

const COMPACT_STATUS_LABELS = {
  IN_CFO_REVIEW: "In review",
  RETURNED_BY_CFO: "Returned",
  CFO_REVIEW_COMPLETED: "Completed",
};

export default function CfoReviewStatusBadge({ status, note, compact = false }) {
  const {displayStage,reviewText}=useExecutiveReview();
  const normalized = status || "PENDING_CFO_REVIEW";
  const needsModification = normalized === "NEEDS_MODIFICATION";
  const itemLabel = compactExecutiveItemStatusLabel(normalized);
  const badge = (
    <span
      tabIndex={needsModification ? 0 : undefined}
      aria-label={needsModification ? reviewText("Needs modification. Hover or focus to read the CFO reason.") : itemLabel ? `${displayStage} status: ${itemLabel}` : undefined}
      className={`inline-flex items-center rounded-full border font-bold ${
        compact
          ? "whitespace-nowrap px-2 py-0.5 text-[10px] normal-case tracking-normal"
          : itemLabel ? "whitespace-nowrap px-2.5 py-1 text-xs normal-case tracking-normal" : "px-2.5 py-1 text-xs uppercase tracking-wide"
      } ${STATUS_STYLES[normalized] || "border-slate-200 bg-slate-50 text-slate-700"} ${
        needsModification ? "cursor-help focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500" : ""
      }`}
    >
      {itemLabel || (compact && COMPACT_STATUS_LABELS[normalized]) || (STATUS_LABELS[normalized] && (normalized === "WAITING_FOR_CFO" ? STATUS_LABELS[normalized] : reviewText(STATUS_LABELS[normalized]))) || String(normalized).replaceAll("_", " ")}
    </span>
  );
  if (!needsModification) return badge;
  return (
    <CfoActionTooltip
      label={reviewText("CFO modification reason")}
      description={String(note || "").trim() || "No modification reason recorded."}
      Icon={MessageSquareWarning}
      variant="warning"
      wide
    >
      {badge}
    </CfoActionTooltip>
  );
}
