/** Stable notification identities and request error classification, independent of React. */
export function getNoticeId({ tone = "info", message, key }) {
  return `notice:${tone}:${key || message}`;
}

/** Rejected business requests are distinct from network/server failures. */
export function getReviewRequestNotice(error, fallback) {
  const status = error?.response?.status;
  const serverMessage = error?.response?.data?.message;
  const message = serverMessage && serverMessage !== "Something went wrong" ? serverMessage : null;
  if (status === 409) return { tone: "warning", message: message || "The review state has changed. Refresh and try again." };
  if (status === 400 || status === 422) return { tone: "warning", message: message || "The review requirements are not satisfied. Refresh and check the current review status." };
  if (status === 401 || status === 403) return { tone: "warning", message: message || "You are not authorized to perform this review action." };
  if (status === 404) return { tone: "warning", message: message || "This review record is no longer available. Refresh and try again." };
  return { tone: "error", message: message || fallback || "The request failed. Please try again." };
}
