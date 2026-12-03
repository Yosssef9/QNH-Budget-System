import toast from "react-hot-toast";
import { createElement } from "react";
import { Info, AlertTriangle } from "lucide-react";
import { getNoticeId, getReviewRequestNotice } from "./toastNoticePolicy.js";

const noticeStyles = {
  info: { borderLeft: "4px solid #2563eb", background: "#eff6ff", color: "#1e3a8a" },
  warning: { borderLeft: "4px solid #d97706", background: "#fffbeb", color: "#92400e" },
};

/** Render through the existing Toaster. Reusing an id replaces the visible
 * toast and refreshes its lifetime instead of stacking identical messages. */
export function showNotice({ tone = "info", message, key }, options = {}) {
  const durations = { info: 4500, warning: 5500, success: 2500, error: 4000 };
  const settings = { duration: durations[tone] ?? durations.info, ...options,
    id: getNoticeId({ tone, message, key }) };
  if (tone === "success") return toast.success(message, settings);
  if (tone === "error") return toast.error(message, settings);
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return toast(message, { ...settings,
    icon: createElement(Icon, { size: 20, "aria-hidden": true, color: tone === "warning" ? "#d97706" : "#2563eb" }),
    style: noticeStyles[tone] || noticeStyles.info,
    ariaProps: { role: "status", "aria-live": "polite" },
  });
}

export const notify = {
  info: message => showNotice({ tone: "info", message }),
  warning: message => showNotice({ tone: "warning", message }),
  success: message => showNotice({ tone: "success", message }),
  error: message => showNotice({ tone: "error", message }),
};

export function notifyReviewRequestError(error, fallback) {
  return showNotice(getReviewRequestNotice(error, fallback));
}

/**
 * Extract API error message safely
 */
export function getErrorMessage(error, fallback = "Something went wrong") {
  return error?.response?.data?.message || error?.message || fallback;
}

/**
 * Promise-based toast handler
 */
export function toastPromise(promise, messages) {
  const id = toast.loading(messages.loading || "Loading...");

  return promise
    .then((res) => {
      toast.success(messages.success || "Success", { id });
      return res;
    })
    .catch((err) => {
      toast.error(getErrorMessage(err, messages.error), { id });
      throw err;
    });
}
