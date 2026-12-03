import api from "./api";
// Shared transport; public CFO exports remain backwards compatible.
export function createExecutiveReviewApi(stage = 'CFO') {
  const base = stage === 'CEO' ? '/ceo-package-review' : '/cfo-package-review';


async function getCfoFinancialYears() {
  const response = await api.get(`${base}/financial-years`);
  return response.data?.data || [];
}

async function getCfoPackages(financialYearId) {
  const response = await api.get(`${base}/packages`, {
    params: financialYearId ? { financialYearId } : undefined,
  });
  return response.data?.data || [];
}

async function getCfoPackage(packageId) {
  if (!packageId) return null;
  const response = await api.get(`${base}/packages/${packageId}`);
  return response.data?.data;
}

async function getCfoPackageDistribution({ packageId, packageItemId }) {
  if (!packageId) return null;
  const response = await api.get(
    `${base}/packages/${packageId}/distribution`,
    {
      params: packageItemId ? { packageItemId } : undefined,
    },
  );
  return response.data?.data;
}

async function getCfoFinancialYearDistribution(financialYearId) {
  if (!financialYearId) return null;
  const response = await api.get(
    `${base}/financial-years/${financialYearId}/distribution`,
  );
  return response.data?.data;
}

async function getCfoPackageTimeline(packageId) {
  if (!packageId) return [];
  const response = await api.get(
    `${base}/packages/${packageId}/timeline`,
  );
  return response.data?.data || [];
}

async function getCfoPackageItemComparison({ packageId, packageItemId }) {
  if (!packageId || !packageItemId) return null;
  const response = await api.get(
    `${base}/packages/${packageId}/items/${packageItemId}/comparison`,
  );
  return response.data?.data;
}

async function getCfoPackageItemDetail({ packageId, packageItemId }) {
  if (!packageId || !packageItemId) return null;
  const response = await api.get(
    `${base}/packages/${packageId}/items/${packageItemId}`,
  );
  return response.data?.data;
}

async function setCfoPackageItemDecision({
  packageId,
  packageItemId,
  payload,
}) {
  const response = await api.patch(
    `${base}/packages/${packageId}/items/${packageItemId}/decision`,
    payload,
  );
  return response.data?.data;
}

async function bulkReviewExecutiveItems({ packageId, payload }) {
  const response = await api.patch(`${base}/packages/${packageId}/items/bulk-review`, payload);
  return response.data?.data;
}

async function acceptPendingCfoPackageItems({ packageId, payload }) {
  const response = await api.patch(
    `${base}/packages/${packageId}/items/pending/accept`,
    payload,
  );
  return response.data?.data;
}

async function markAllCfoPackageItemsNeedModification({
  packageId,
  payload,
}) {
  const response = await api.patch(
    `${base}/packages/${packageId}/items/needs-modification`,
    payload,
  );
  return response.data?.data;
}

async function returnCfoPackageToCategoryManager({
  packageId,
  payload,
}) {
  const response = await api.patch(
    `${base}/packages/${packageId}/return`,
    payload,
  );
  return response.data?.data;
}

async function completeCfoPackageReview({ packageId, payload }) {
  const response = await api.patch(
    `${base}/packages/${packageId}/complete`,
    payload,
  );
  return response.data?.data;
}

async function reopenCfoPackageReview({ packageId, payload }) {
  const response = await api.patch(
    `${base}/packages/${packageId}/reopen`,
    payload,
  );
  return response.data?.data;
}

async function finalizeAnnualCfoPackageReview({
  financialYearId,
  payload,
}) {
  const response = await api.patch(
    `${base}/financial-years/${financialYearId}/finalize`,
    payload,
  );
  return response.data?.data;
}

async function getCfoPackageSubItemAttachments(packageSubItemId) {
  if (!packageSubItemId) return [];
  const response = await api.get(
    `${base}/sub-items/${packageSubItemId}/attachments`,
  );
  return response.data?.data || [];
}

async function downloadCfoPackageSubItemAttachment({
  packageSubItemId,
  attachmentId,
}) {
  const response = await api.get(
    `${base}/sub-items/${packageSubItemId}/attachments/${attachmentId}/download`,
    { responseType: "blob" },
  );

  const disposition = response.headers?.["content-disposition"] || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);

  return {
    blob: response.data,
    fileName: match?.[1] || "attachment",
  };
}


async function getCfoRevisionComparison(packageId) {
  const response = await api.get(`${base}/packages/${packageId}/revision-comparison`);
  return response.data?.data;
}


async function getExecutiveExclusions(financialYearId) {
  const response=await api.get(`${base}/financial-years/${financialYearId}/exclusions`);
  return response.data?.data || [];
}
return {bulkReviewExecutiveItems,getCfoFinancialYears,getCfoPackages,getCfoPackage,getCfoPackageDistribution,getCfoFinancialYearDistribution,getCfoPackageTimeline,getCfoPackageItemComparison,getCfoPackageItemDetail,setCfoPackageItemDecision,acceptPendingCfoPackageItems,markAllCfoPackageItemsNeedModification,returnCfoPackageToCategoryManager,completeCfoPackageReview,reopenCfoPackageReview,finalizeAnnualCfoPackageReview,getCfoPackageSubItemAttachments,downloadCfoPackageSubItemAttachment,getCfoRevisionComparison,getExecutiveExclusions};
}
export const {getCfoFinancialYears,getCfoPackages,getCfoPackage,getCfoPackageDistribution,getCfoFinancialYearDistribution,getCfoPackageTimeline,getCfoPackageItemComparison,getCfoPackageItemDetail,setCfoPackageItemDecision,acceptPendingCfoPackageItems,markAllCfoPackageItemsNeedModification,returnCfoPackageToCategoryManager,completeCfoPackageReview,reopenCfoPackageReview,finalizeAnnualCfoPackageReview,getCfoPackageSubItemAttachments,downloadCfoPackageSubItemAttachment,getCfoRevisionComparison} = createExecutiveReviewApi();
