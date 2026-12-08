import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../lib/api.js";

const KEY = ["analytics"];

export function useAnalyticsOverview(days = 30) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: [...KEY, "overview", days],
    queryFn: async () => {
      const data = (await api.get(`/analytics/overview?days=${days}`)).data;
      // When a sync finishes, refresh the post list and charts too
      const syncing = Object.values(data.syncStatuses ?? {}).some((s) => s.status === "syncing");
      const prev = qc.getQueryData([...KEY, "overview", days]);
      const wasSyncing = Object.values(prev?.syncStatuses ?? {}).some((s) => s.status === "syncing");
      if (wasSyncing && !syncing) {
        qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "analytics" && q.queryKey[1] !== "overview" });
      }
      return data;
    },
    staleTime: 1000 * 60 * 5,
    // While a sync runs in the background, check its progress every few seconds
    refetchInterval: (query) =>
      Object.values(query.state.data?.syncStatuses ?? {}).some((s) => s.status === "syncing") ? 3000 : false,
  });
}

export function useAnalyticsPosts(filters = {}) {
  const { days = 30, platform = "all", limit = 50, offset = 0 } = filters;
  return useQuery({
    queryKey: [...KEY, "posts", filters],
    queryFn: () =>
      api
        .get(`/analytics/posts?days=${days}&platform=${platform}&limit=${limit}&offset=${offset}`)
        .then((r) => r.data),
    staleTime: 1000 * 60 * 5,
  });
}

export function useAnalyticsPost(postId) {
  return useQuery({
    queryKey: [...KEY, "post", postId],
    queryFn: () => api.get(`/analytics/posts/${postId}`).then((r) => r.data),
    enabled: !!postId,
    staleTime: 1000 * 60 * 5,
  });
}

export function useAccountMetrics(days = 90, platform = "all") {
  return useQuery({
    queryKey: [...KEY, "account", days, platform],
    queryFn: () =>
      api.get(`/analytics/account?days=${days}&platform=${platform}`).then((r) => r.data),
    staleTime: 1000 * 60 * 5,
  });
}

export function useTriggerAnalyticsSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/analytics/sync"),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "overview"] }),
  });
}
