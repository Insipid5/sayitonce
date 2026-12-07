// Project vs global scope.
import { basename } from 'node:path';
import { CONFIG } from '../cluster/config.js';

export function projectName(p) {
  if (!p) return 'unknown';
  if (/^gemini:/.test(p)) return p;
  return basename(String(p).replace(/[\\/]+$/, '')) || p;
}

export function scopeOf(signals) {
  const byProject = new Map();
  for (const s of signals) byProject.set(s.project, (byProject.get(s.project) || 0) + 1);
  const scope = byProject.size >= CONFIG.GLOBAL_PROJECTS ? 'global' : 'project';
  const projects = [...byProject.entries()]
    .map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count || (a.path < b.path ? -1 : 1));
  return { scope, projects };
}
