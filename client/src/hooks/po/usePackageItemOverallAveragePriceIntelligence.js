import { useAuth } from "../../context/AuthContext";
import { useQuery } from "@tanstack/react-query";

import { getPackageItemOverallAveragePriceIntelligence } from "../../api/po.api";

export default function usePackageItemOverallAveragePriceIntelligence(
  packageSubItemId,
  enabled = true,
) {
  const {selectedWorkspaceId}=useAuth();
  return useQuery({
    queryKey: [
      "po-links",
      "package-item-overall-average-price-intelligence",
      packageSubItemId, selectedWorkspaceId,
    ],
    queryFn: () =>
      getPackageItemOverallAveragePriceIntelligence(
        packageSubItemId,
      ),
    enabled: Boolean(enabled && packageSubItemId),
  });
}

