export const workspaces = Object.freeze({
  superadmin: { path: '/admin', title: 'Access administration' },
  'technical-owner': { path: '/technical-owner', title: 'Technical operations' },
  'qc-head': { path: '/qc', title: 'Quality control' },
  supervisor: { path: '/supervisor', title: 'Production supervision' },
  operator: { path: '/operator', title: 'Operator inspections' },
  qa: { path: '/qa', title: 'QA verification' },
  'process-engineer': { path: '/process-engineering', title: 'Process engineering' },
  'production-engineer': { path: '/production-engineering', title: 'Production engineering' },
  'tool-room': { path: '/tool-room', title: 'Tool room' },
});
export function destination(member) {
  if (!member) return '/login';
  if (member.status !== 'active') return '/access-status';
  return Object.hasOwn(workspaces, member.role) ? workspaces[member.role].path : '/access-status';
}
