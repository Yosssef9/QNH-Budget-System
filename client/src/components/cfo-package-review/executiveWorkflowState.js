/** Read-only projection of persisted workflow state, shared by both executive roles.
 * Upstream packages progress independently. Annual CFO/CEO finalization is
 * distinct from completing individual categories, and is never inferred from
 * item acceptance counts.
 */
export function getExecutiveWorkflowState(year, role) {
  if (!year) return null;
  const required = Boolean(year.ceo_review_required);
  const cfoSubmitted = Boolean(year.cfo_handoff_ready);
  const ceoFinalized = required && Boolean(year.ceo_review_finalized_at);
  const closed = year.status === 'CLOSED';
  const preClosed = closed || year.status === 'PRE_CLOSING';
  const total = Number(year.package_count || 0);
  const cfoCompleted = Number(year.cfo_completed_package_count || 0);
  const cfoInReview = Number(year.cfo_in_review_package_count || 0);
  const cmCompleted = Number(year.category_manager_completed_package_count || 0);
  const cmReturned = Number(year.category_manager_returned_package_count || 0);
  const purchasingCompleted = Number(year.purchasing_completed_package_count || 0);
  const purchasingInReview = Number(year.purchasing_in_review_package_count || 0);
  const correction = required && !cfoSubmitted && Number(year.ceo_returned_package_count || 0) > 0;
  const upstreamKnown = total > 0 && year.category_manager_completed_package_count != null && year.purchasing_completed_package_count != null;
  const upstreamFinal = cfoSubmitted || preClosed;
  const allComplete = count => total > 0 && count === total;
  const readyForCfoHandoff = total >= 3 && allComplete(cfoCompleted);
  const cmDone = upstreamFinal || (upstreamKnown && allComplete(cmCompleted));
  const purchasingDone = upstreamFinal || (upstreamKnown && allComplete(purchasingCompleted));
  const cfoStarted = cfoCompleted > 0 || cfoInReview > 0 || purchasingDone;
  const step = (key, label, state, detail) => ({ key, label, state, detail });
  const countLabel = count => `${count}/${total} completed`;
  // In legacy closed years, an actual closure is sufficient evidence of
  // upstream completion, but don't invent a category count if unavailable.
  const completedLabel = count => upstreamKnown && allComplete(count) ? countLabel(count) : 'Completed';
  const cmState = cmDone ? 'done' : cmReturned > 0 ? 'returned' : upstreamKnown ? 'current' : 'upcoming';
  const cmDetail = cmDone ? completedLabel(cmCompleted)
    : cmReturned > 0 ? `${cmReturned} returned · ${countLabel(cmCompleted)}`
    : upstreamKnown ? countLabel(cmCompleted) : 'Progress unavailable';
  const purchasingState = purchasingDone ? 'done' : upstreamKnown && (purchasingInReview > 0 || purchasingCompleted > 0) ? 'current' : 'upcoming';
  const purchasingDetail = purchasingDone ? completedLabel(purchasingCompleted)
    : purchasingState === 'current' ? countLabel(purchasingCompleted)
    : upstreamKnown ? 'Awaiting categories' : 'Progress unavailable';
  const steps = [
    step('category-manager', 'Category Manager Review', cmState, cmDetail),
    step('purchasing', 'Purchasing Review', purchasingState, purchasingDetail),
    step('cfo', 'CFO Review', upstreamFinal ? 'done' : cfoStarted ? 'current' : 'upcoming',
      upstreamFinal ? (required ? 'Submitted' : 'Completed')
        : readyForCfoHandoff ? 'Awaiting submission'
        : cfoInReview > 0 ? countLabel(cfoCompleted)
        : cmReturned > 0 || correction ? 'Awaiting corrections'
        : purchasingDone ? 'In progress' : 'Awaiting packages'),
    step('ceo', 'CEO Review', !required ? 'skipped' : ceoFinalized ? 'done' : cfoSubmitted && !preClosed ? 'current' : 'upcoming',
      !required ? 'Not required' : ceoFinalized ? 'Completed' : preClosed ? 'Approval not recorded' : correction ? 'Awaiting resubmission' : cfoSubmitted ? 'In progress' : 'Not started'),
    step('preclose', 'Financial Year Pre-Close', preClosed ? 'done' : cfoSubmitted && (!required || ceoFinalized) ? 'current' : 'upcoming',
      preClosed ? 'Completed' : cfoSubmitted && (!required || ceoFinalized) ? 'Awaiting CFO' : 'Upcoming'),
    step('close', 'Financial Year Close', closed ? 'done' : preClosed ? 'current' : 'upcoming', closed ? 'Completed' : preClosed ? 'Awaiting CFO' : 'Upcoming'),
  ];
  const state = (title, description, tone) => ({ title, description, tone, steps });
  if (closed) return state('Financial year closed', 'The financial year is closed. Budget review is read-only.', 'success');
  if (preClosed) return state('Financial year pre-closed — Awaiting closure', 'The CFO manages the remaining financial year closure requirements. Budget review is read-only.', 'pending');
  if (cfoSubmitted && (!required || ceoFinalized)) return state(required ? 'CEO review completed' : 'CFO review completed', 'Awaiting financial year Pre-Close by the CFO, subject to the remaining closure requirements.', 'success');
  if (required && cfoSubmitted) return role === 'CEO'
    ? state('Your review is now required', 'The CFO has submitted the budget. You can now review eligible items.', 'pending')
    : state('Currently with CEO — Awaiting final review', 'The budget has been submitted. CFO review is read-only unless the CEO requests corrections.', 'pending');
  if (correction) return state('Budget under correction — Awaiting CFO resubmission', role === 'CEO'
    ? 'The correction cycle is in progress. CEO review actions become available after the CFO resubmits the budget.'
    : 'The Category Manager, Purchasing and CFO must complete the correction cycle before resubmitting the budget to the CEO.', cmReturned > 0 ? 'returned' : 'pending');
  if (cmReturned > 0) return state('Budget returned for correction', 'Returned categories must complete Category Manager and Purchasing review again before CFO submission.', 'returned');
  if (upstreamKnown && !purchasingDone) return state('Budget reviews in progress', role === 'CEO'
    ? 'Category packages progress independently. Your review begins after CFO submission.'
    : 'Category packages move through Category Manager and Purchasing review independently. Review each package as it reaches the CFO.', 'pending');
  if (role === 'CEO') return state('Currently with CFO — Awaiting submission', 'You can view the budget. Your review begins after the CFO submits it.', 'pending');
  return state(readyForCfoHandoff ? (required ? 'Ready to submit to CEO' : 'Ready to finalize CFO review') : 'CFO review in progress',
    readyForCfoHandoff ? (required ? 'All category reviews are completed. Finalize and submit the budget to the CEO.' : 'All category reviews are completed. Finalize the annual review.') : 'Complete all category reviews before finalizing the annual review.', 'pending');
}
