import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import axios from "axios";
import api from "../lib/api.js";

const POSTS_KEY = ["posts"];

export function usePosts(filters = {}) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.platform) params.set("platform", filters.platform);
  if (filters.limit) params.set("limit", filters.limit);
  if (filters.offset) params.set("offset", filters.offset);

  return useQuery({
    queryKey: [...POSTS_KEY, filters],
    queryFn: () =>
      api.get(`/posts?${params.toString()}`).then((r) => r.data),
    staleTime: 1000 * 30,
  });
}

export function usePost(id) {
  return useQuery({
    queryKey: [...POSTS_KEY, id],
    queryFn: () => api.get(`/posts/${id}`).then((r) => r.data),
    enabled: !!id,
  });
}

export function useCreatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data) => api.post("/posts", data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: POSTS_KEY }),
  });
}

export function useUpdatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }) =>
      api.put(`/posts/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: POSTS_KEY }),
  });
}

export function useDeletePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => api.delete(`/posts/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: POSTS_KEY }),
  });
}

// Only videos go direct: they are the big ones, and images still need sizing on the server.
const DIRECT_TYPES = /^video\/(mp4|quicktime)$/;

// Send one file straight to storage (no server hop), then tell the server about it.
// Returns null if storage refused the direct upload, so the caller can fall back.
async function uploadDirect(file, onProgress) {
  if (!DIRECT_TYPES.test(file.type)) return null;
  let target;
  try {
    target = (await api.post("/media/upload-url", { filename: file.name, contentType: file.type, size: file.size })).data;
  } catch {
    return null;
  }
  try {
    await axios.put(target.uploadUrl, file, {
      headers: { "Content-Type": file.type },
      withCredentials: false,
      onUploadProgress: (e) => onProgress(e.loaded),
    });
  } catch {
    return null; // usually storage CORS not set up yet
  }
  const r = await api.post("/media/register", { key: target.key, filename: file.name, contentType: file.type });
  return r.data.asset;
}

async function uploadViaServer(file, onProgress) {
  const form = new FormData();
  form.append("files", file);
  const r = await api.post("/media/upload", form, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 0,
    onUploadProgress: (e) => onProgress(e.loaded),
  });
  return r.data.assets;
}

export function useUploadMedia() {
  const [progress, setProgress] = useState(null);
  const mutation = useMutation({
    mutationFn: async (files) => {
      const total = files.reduce((n, f) => n + (f.size || 0), 0) || 1;
      let done = 0;
      const report = (loaded) => setProgress(Math.min(99, Math.round(((done + loaded) / total) * 100)));
      setProgress(0);
      try {
        const assets = [];
        for (const file of files) {
          const direct = await uploadDirect(file, report);
          if (direct) assets.push(direct);
          else assets.push(...(await uploadViaServer(file, report)));
          done += file.size || 0;
          report(0);
        }
        return assets;
      } finally {
        setProgress(null);
      }
    },
  });
  return { ...mutation, progress };
}

export function useCalendarPosts(year, month) {
  return useQuery({
    queryKey: ["calendarPosts", year, month],
    queryFn: () =>
      api.get(`/posts/calendar?year=${year}&month=${month}`).then((r) => r.data),
    staleTime: 1000 * 60,
  });
}

export function usePublishPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => api.post(`/posts/${id}/publish`).then((r) => r.data),
    onSuccess: () => {
      setTimeout(() => qc.invalidateQueries({ queryKey: POSTS_KEY }), 2000);
    },
  });
}

export function useAiSuggest() {
  return useMutation({
    mutationFn: (payload) =>
      api.post("/ai/suggest", payload).then((r) => r.data.suggestions),
  });
}
