import { useAuth } from "../../context/AuthContext";
import { useQuery } from "@tanstack/react-query";

import { getPackageSubItemPriceIntelligence } from "../../api/po.api";

export default function usePackageSubItemPriceIntelligence(
  packageSubItemId,
  enabled = true,
) {
  const {selectedWorkspaceId}=useAuth();
  return useQuery({
    queryKey: ["po-links", "package-sub-item-price-intelligence", packageSubItemId, selectedWorkspaceId],
    queryFn: () => getPackageSubItemPriceIntelligence(packageSubItemId),
    enabled: Boolean(enabled && packageSubItemId),
  });
}

