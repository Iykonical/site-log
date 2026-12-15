import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Entry, ProjectDetail, ProjectSummary } from "./types";

export const projectsKey = ["projects"] as const;
export const projectKey = (id: string) => ["project", id] as const;
export const entriesKey = (id: string) => ["entries", id] as const;

export function useProjects() {
  return useQuery({
    queryKey: projectsKey,
    queryFn: () => api<{ projects: ProjectSummary[] }>("/projects").then((r) => r.projects),
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: projectKey(id),
    queryFn: () => api<{ project: ProjectDetail }>(`/projects/${id}`).then((r) => r.project),
  });
}

// For now the timeline reads the whole change feed each time. Milestone 3 keeps a local
// copy on the phone and fetches only what changed after the saved cursor.
export function useEntries(projectId: string) {
  return useQuery({
    queryKey: entriesKey(projectId),
    queryFn: async () => {
      const byId = new Map<string, Entry>();
      let since = 0;
      for (;;) {
        const page = await api<{ entries: Entry[]; cursor: number; hasMore: boolean }>(
          `/projects/${projectId}/changes?since=${since}&limit=500`,
        );
        for (const e of page.entries) byId.set(e.id, e);
        since = page.cursor;
        if (!page.hasMore) break;
      }
      return [...byId.values()]
        .filter((e) => !e.deletedAt)
        .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
    },
  });
}
