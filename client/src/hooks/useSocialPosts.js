import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../lib/api.js";

const KEY = ["social-posts"];

// Everything published on the connected accounts, wherever it was made
export function useSocialPosts({ platform = "all", source = "all", limit = 50, offset = 0 } = {}) {
  return useQuery({
    queryKey: [...KEY, { platform, source, limit, offset }],
    queryFn: () =>
      api.get(`/social-posts?platform=${platform}&source=${source}&limit=${limit}&offset=${offset}`).then((r) => r.data),
    staleTime: 1000 * 60,
    // While posts are being pulled in, check back every few seconds
    refetchInterval: (query) => (query.state.data?.syncing ? 4000 : false),
  });
}

export function useRefreshSocialPosts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/analytics/sync"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}
