import { CheckCircle2, Clock3, ClipboardCheck, Lock, ChevronRight, RotateCcw } from "lucide-react";
import { getExecutiveWorkflowState } from "./executiveWorkflowState";

const stepStyles = {
  done: { text: "text-emerald-700", bar: "bg-emerald-500", icon: CheckCircle2 },
  current: { text: "text-amber-700", bar: "bg-amber-400", icon: Clock3 },
  returned: { text: "text-rose-700", bar: "bg-rose-500", icon: RotateCcw },
  upcoming: { text: "text-slate-500", bar: "bg-slate-200" },
  skipped: { text: "text-slate-500", bar: "bg-slate-200" },
};
const bannerStyles = {
  success: { background: "bg-emerald-50 text-emerald-900", icon: "text-emerald-700" },
  pending: { background: "bg-amber-50 text-amber-900", icon: "text-amber-700" },
  returned: { background: "bg-rose-50 text-rose-900", icon: "text-rose-700" },
};

export default function ExecutiveWorkflowIndicator({ year, stage, displayStage, progress }) {
  const workflow = getExecutiveWorkflowState(year, stage);
  if (!workflow) return null;
  const banner = bannerStyles[workflow.tone];
  const ceoActive = workflow.steps.some(step => step.key === "ceo" && step.state === "current");
  const Icon = year.status === "CLOSED" ? Lock : workflow.tone === "returned" ? RotateCcw
    : workflow.tone === "success" ? CheckCircle2 : ceoActive ? ClipboardCheck : Clock3;
  // Parallel category packages may have multiple active stages; aria-current
  // identifies the first active stage while every stage has a textual status.
  const currentIndex = workflow.steps.findIndex(step => step.state === "current" || step.state === "returned");
  return (
    <section className="mt-4 overflow-hidden rounded-xl border border-slate-200" aria-label="Budget review workflow">
      <div className={`flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 py-3 ${banner.background}`} role="status">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Icon size={23} className={`shrink-0 ${banner.icon}`} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-bold">{workflow.title}</p>
            <p className="mt-0.5 text-xs leading-5 text-slate-600">{workflow.description}</p>
          </div>
        </div>
        {progress?.all > 0 && <div className="shrink-0 text-right tabular-nums">
          <p className="text-sm font-bold">{progress.accepted.toLocaleString()} / {progress.all.toLocaleString()}</p>
          <p className="text-xs text-slate-600">{displayStage} accepted</p>
        </div>}
      </div>
      <ol className="grid grid-cols-2 gap-x-5 gap-y-4 bg-white px-4 py-3 sm:grid-cols-3 xl:grid-cols-6">
        {workflow.steps.map((step, index) => {
          const style = stepStyles[step.state];
          const StepIcon = style.icon;
          return <li key={step.key} aria-current={index === currentIndex ? "step" : undefined} className="relative flex min-w-0 flex-col">
            <div className={`flex items-start gap-1.5 text-xs font-bold leading-5 ${style.text}`}>
              {StepIcon && <StepIcon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
              <span>{step.label}</span>
            </div>
            <p className="mt-1 flex-1 text-xs leading-4 text-slate-600 tabular-nums">{step.detail}</p>
            <div className={`mt-2 h-1 rounded-full ${style.bar}`} aria-hidden="true" />
            {index < workflow.steps.length - 1 && <ChevronRight size={13} aria-hidden="true" className="absolute -right-4 top-2 hidden text-slate-300 xl:block" />}
          </li>;
        })}
      </ol>
    </section>
  );
}
