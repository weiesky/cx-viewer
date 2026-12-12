export function subAgentAvatarType(subType) {
  const role = String(subType || '').trim().toLowerCase();
  if (role === 'explore' || role === 'explorer' || role === 'search') return 'sub-search';
  if (role === 'plan' || role === 'planner') return 'sub-plan';
  return 'sub';
}

export function getSubAgentFilterRole({ label, isTeammate, avatarType }) {
  if (isTeammate) return { key: `tm:${label || 'Teammate'}`, name: label || 'Teammate', avatarType: 'teammate' };
  const type = avatarType || 'sub';
  const names = { 'sub-search': 'Search', 'sub-plan': 'Plan', sub: 'SubAgent' };
  return { key: `sub:${type}`, name: names[type], avatarType: type };
}

/** Structural conversation boundaries remain visible independently of role selection. */
export function isConversationItemVisibleForRoles(props, selectedRoles) {
  const { role } = props;
  if (role === 'context-compaction') return true;
  if (role === 'user' || role === 'plan-prompt') return selectedRoles.has('user');
  if (role === 'assistant') return selectedRoles.has('assistant');
  if (role === 'sub-agent-chat') return selectedRoles.has(getSubAgentFilterRole(props).key);
  return false;
}
