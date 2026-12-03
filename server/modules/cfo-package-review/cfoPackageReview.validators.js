import { ApiError } from "../../utils/apiError.js";
import { CFO_PACKAGE_REVIEW_DECISIONS } from "./cfoPackageReview.constants.js";

function positiveId(value, fieldName) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new ApiError(400, `${fieldName} is invalid`, "INVALID_ID");
  }
  return numeric;
}

function optionalText(value, maxLength, fieldName) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > maxLength) {
    throw new ApiError(
      400,
      `${fieldName} must be ${maxLength} characters or fewer`,
      "TEXT_TOO_LONG",
    );
  }
  return text;
}

function requiredText(value, maxLength, fieldName, errorCode) {
  const text = optionalText(value, maxLength, fieldName);
  if (!text) {
    throw new ApiError(400, `${fieldName} is required`, errorCode);
  }
  return text;
}

function rowVersion(value, fieldName = "row_version") {
  if (!value || typeof value !== "string") {
    throw new ApiError(400, `${fieldName} is required`, "ROW_VERSION_REQUIRED");
  }
  return Buffer.from(value, "base64");
}

export function validatePackageId(value) {
  return positiveId(value, "Package id");
}

export function validatePackageItemId(value) {
  return positiveId(value, "Package item id");
}

export function validateFinancialYearId(value) {
  return positiveId(value, "Financial year id");
}

export function validateOptionalFinancialYearId(value) {
  if (value === undefined || value === null || value === "") return null;
  return validateFinancialYearId(value);
}

export function validateCfoDecisionPayload(body = {}) {
  const decision = String(body.decision || body.cfo_review_status || "").trim();
  if (!Object.values(CFO_PACKAGE_REVIEW_DECISIONS).includes(decision)) {
    throw new ApiError(
      400,
      "CFO decision must be CFO_ACCEPTED or NEEDS_MODIFICATION",
      "INVALID_CFO_DECISION",
    );
  }

  return {
    decision,
    note:
      decision === CFO_PACKAGE_REVIEW_DECISIONS.NEEDS_MODIFICATION
        ? requiredText(
            body.note ?? body.cfo_review_note,
            1000,
            "CFO note",
            "CFO_REVIEW_NOTE_REQUIRED",
          )
        : optionalText(body.note ?? body.cfo_review_note, 1000, "CFO note"),
    row_version: rowVersion(body.row_version ?? body.rowVersion),
  };
}

/** Full scoped item snapshot prevents stale bulk review from replacing another user's work. */
function validateScopedBulkItemsPayload(body = {}, { requireNote = false } = {}) {
  const scope = body.scope ?? "PENDING";
  if (!["PENDING", "ALL"].includes(scope)) throw new ApiError(400, "Invalid bulk review scope", "INVALID_BULK_SCOPE");
  // ALL must be explicit and carry the new full snapshot; legacy requests stay pending-only.
  const expected = body.expected_items ?? (scope === "PENDING" ? body.expected_pending_items : undefined);
  if (!Array.isArray(expected) || expected.length === 0 || expected.length > 3000) {
    throw new ApiError(400, "A nonempty item snapshot is required. Refresh and try again.", "CFO_BULK_SNAPSHOT_REQUIRED");
  }
  const seen = new Set();
  const expected_items = expected.map(entry => {
    const id = positiveId(entry?.id, "Item id");
    if (seen.has(id)) throw new ApiError(400, "Duplicate item in bulk snapshot", "CFO_BULK_DUPLICATE_ITEM");
    seen.add(id);
    const version = rowVersion(entry?.row_version);
    if (version.length !== 8) throw new ApiError(400, "Item version is invalid", "CFO_BULK_INVALID_VERSION");
    return { id, row_version: version.toString("base64") };
  });
  const packageVersion = rowVersion(body.row_version ?? body.rowVersion);
  if (packageVersion.length !== 8) throw new ApiError(400, "Package version is invalid", "CFO_BULK_INVALID_VERSION");
  return {
    row_version: packageVersion,
    note: requireNote
      ? requiredText(body.note, 1000, "CFO note", "CFO_REVIEW_NOTE_REQUIRED")
      : optionalText(body.note, 1000, "CFO note"),
    scope,
    expected_items,
    expected_pending_items: expected_items, // legacy caller compatibility
  };
}

// Original pending routes remain pending-only even when a caller supplies scope.
export function validateBulkPendingItemsPayload(body = {}, options = {}) {
  if (body.scope != null && body.scope !== "PENDING") throw new ApiError(400, "Use bulk-review for all-item decisions", "INVALID_BULK_SCOPE");
  return validateScopedBulkItemsPayload(body, options);
}

export function validateExecutiveBulkReviewPayload(body = {}) {
  if (!["ACCEPT", "NEEDS_MODIFICATION"].includes(body.decision)) throw new ApiError(400, "Invalid bulk review decision", "INVALID_BULK_DECISION");
  if (!["PENDING", "ALL"].includes(body.scope)) throw new ApiError(400, "Select a bulk review scope", "INVALID_BULK_SCOPE");
  if (!Array.isArray(body.expected_items)) throw new ApiError(400, "An item snapshot is required", "CFO_BULK_SNAPSHOT_REQUIRED");
  return { ...validateScopedBulkItemsPayload(body, { requireNote: body.decision === "NEEDS_MODIFICATION" }), decision: body.decision };
}

export function validateMarkAllNeedsModificationPayload(body = {}) {
  return validateBulkPendingItemsPayload(body, { requireNote: true });
}

export function validateReturnPackagePayload(body = {}) {
  return {
    reason: requiredText(
      body.reason ?? body.return_reason,
      1000,
      "Return reason",
      "CFO_RETURN_REASON_REQUIRED",
    ),
    row_version: rowVersion(body.row_version ?? body.rowVersion),
  };
}

export function validateReopenPackagePayload(body = {}) {
  return {
    reason: requiredText(
      body.reason ?? body.reopen_reason,
      1000,
      "Reopen reason",
      "CFO_REOPEN_REASON_REQUIRED",
    ),
    row_version: rowVersion(body.row_version ?? body.rowVersion),
  };
}

export function validateCompletePackagePayload(body = {}) {
  return {
    note: optionalText(body.note, 1000, "Completion note"),
    row_version: rowVersion(body.row_version ?? body.rowVersion),
  };
}

export function validateFinalizeAnnualReviewPayload(body = {}) {
  return {
    note: optionalText(body.note, 1000, "Finalization note"),
  };
}
