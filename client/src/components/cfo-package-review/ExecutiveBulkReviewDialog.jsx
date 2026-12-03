import { useState } from "react";
import { AlertTriangle, CheckCheck, ListChecks } from "lucide-react";
import ConfirmModal from "../ConfirmModal";
import Input from "../Input";
import SearchableMultiSelect from "../SearchableMultiSelect";
import { scopedReviewItems } from "./cfoBulkReviewHelpers";
import { cfoItemCounts } from "./cfoTableSelectors";

const decisions = [
  { value: "ACCEPT", label: "Accept items", Icon: CheckCheck, tone: "text-emerald-700" },
  { value: "MODIFY", label: "Needs modification", Icon: ListChecks, tone: "text-amber-700" },
];
const optionClass = (selected) => [
  "flex cursor-pointer items-center gap-2 rounded-xl border p-3 transition",
  "focus-within:ring-2 focus-within:ring-blue-200",
  selected ? "border-blue-500 bg-blue-50/50" : "border-slate-200 hover:bg-slate-50",
].join(" ");

/** One category-scoped dialog for both executive reviewers. The package snapshot
 * is captured by the caller when opening, not silently replaced by refetches. */
export default function ExecutiveBulkReviewDialog({
  packages, initialPackageId, loading, onCancel, onConfirm,
}) {
  const [packageId, setPackageId] = useState(String(initialPackageId || (packages.length === 1 ? packages[0].id : "")));
  const [decision, setDecision] = useState("ACCEPT");
  const [scope, setScope] = useState("PENDING");
  const [note, setNote] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const pkg = packages.find(p => String(p.id) === packageId);
  const counts = cfoItemCounts(pkg?.items);
  const items = scopedReviewItems(pkg, scope);
  const reviewedCount = counts.accepted + counts.needs;
  const overwrite = scope === "ALL" && reviewedCount > 0;
  const modifying = decision === "MODIFY";
  const valid = Boolean(pkg && items.length &&
    (!modifying || (note.trim() && note.trim().length <= 1000)) &&
    (!overwrite || acknowledged));
  const selectScope = value => { setScope(value); setAcknowledged(false); };
  const scopes = [
    { value: "PENDING", label: "Pending items only", count: counts.pending, description: "Keep previous decisions" },
    { value: "ALL", label: "All eligible items", count: counts.all, description: "Replace previous decisions" },
  ];

  return (
    <ConfirmModal
      open
      title="Bulk review"
      message="Apply one decision to eligible items in a single category."
      loading={loading}
      confirmDisabled={!valid}
      confirmText={`${modifying ? "Mark for modification" : "Accept"} (${items.length})`}
      manageFocus
      onCancel={onCancel}
      onConfirm={() => valid && onConfirm({ pkg, decision, scope, note: note.trim() })}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-slate-700">Category</p>
          {initialPackageId || packages.length === 1 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900">
              {pkg?.category_name}
            </div>
          ) : (
            <SearchableMultiSelect
              name="bulkCategory" multiple={false} disableClear value={packageId}
              options={packages} getOptionLabel={p => p.category_name} getOptionValue={p => p.id}
              placeholder="Select a category" disabled={loading} usePortal={false}
              onChange={e => { setPackageId(String(e.target.value)); selectScope("PENDING"); }}
            />
          )}
        </div>

        <fieldset disabled={loading}>
          <legend className="mb-2 text-sm font-semibold text-slate-700">Decision</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {decisions.map(({ value, label, Icon, tone }) => (
              <label key={value} className={`${optionClass(decision === value)} text-sm font-semibold`}>
                <input type="radio" name="bulk-decision" checked={decision === value}
                  onChange={() => { setDecision(value); setAcknowledged(false); }} className="accent-blue-600" />
                <Icon size={18} className={tone} />{label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={loading || !pkg}>
          <legend className="mb-2 text-sm font-semibold text-slate-700">Apply to</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {scopes.map(option => (
              <label key={option.value} className={`${optionClass(scope === option.value)} !items-start`}>
                <input type="radio" name="bulk-scope" checked={scope === option.value}
                  onChange={() => selectScope(option.value)} className="mt-1 accent-blue-600" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                    {option.label}<span className="tabular-nums">{pkg ? option.count : "—"}</span>
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
          {pkg && scope === "PENDING" && !counts.pending && (
            <p className="mt-2 text-xs text-slate-500">No pending items remain. Choose All eligible items to change earlier decisions.</p>
          )}
        </fieldset>

        {overwrite && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle size={17} className="shrink-0" />
              <p>{reviewedCount} previously reviewed items are included. Their decisions and notes may be replaced; the old decisions remain in history.</p>
            </div>
            <label className="mt-2 flex cursor-pointer items-center gap-2 font-semibold">
              <input type="checkbox" checked={acknowledged} disabled={loading} onChange={e => setAcknowledged(e.target.checked)} />
              Replace previous decisions
            </label>
          </div>
        )}

        {modifying && (
          <div>
            <Input label="Reason for modification" multiline rows={3} maxLength={1000}
              aria-label="Reason for modification" value={note} disabled={loading}
              onChange={e => setNote(e.target.value)} placeholder="Explain what needs to change across these items." required />
            <p className="mt-1 text-right text-xs text-slate-500">{note.length}/1000</p>
          </div>
        )}

        {pkg && (
          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex items-center justify-between gap-2" aria-live="polite">
              <span className="font-semibold text-slate-700">{items.length} items affected</span>
              <span className="text-xs text-slate-500">{counts.all - items.length} unchanged</span>
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Applies across the selected category, regardless of table filters or pagination. Exclusions are not affected. This does not complete or return the package.
            </p>
            {items.length > 0 && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer font-semibold text-blue-700">Preview affected items</summary>
                <ul className="mt-2 max-h-28 list-disc space-y-1 overflow-y-auto pl-5 text-slate-600">
                  {items.map(item => <li key={item.id}>{item.catalog_item_name}</li>)}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </ConfirmModal>
  );
}
