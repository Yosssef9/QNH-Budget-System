export function cfoAnnualPackageReviewFinalizedTemplate(payload = {}) {
  const financialYear = payload.financialYear || payload.year || "-";

  return {
    subject: `Annual package review finalized - FY ${financialYear}`,
    status: "APPROVED",
    recipientName: payload.recipientName,
    title: "Annual package review finalized",
    message:
      "All category packages have completed CFO review. The annual budget is now submitted for CEO review. Pre-Close requires CEO annual approval.",
    actionText: "Open Budget System",
    actionUrl: process.env.APP_URL,
    details: {
      "Financial Year": financialYear,
      "Finalized By": payload.finalizedByName || payload.finalizedBy || "-",
      "Completed Packages": payload.completedPackageCount ?? "-",
      "Total Packages": payload.totalPackageCount ?? "-",
    },
  };
}

