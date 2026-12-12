import test from 'node:test';
import assert from 'node:assert/strict';

import { getSubAgentFilterRole, isConversationItemVisibleForRoles, subAgentAvatarType } from '../src/utils/conversationRoleFilter.js';

test('context compaction boundaries remain visible for every role selection', () => {
  for (const selected of [new Set(['user']), new Set(['assistant']), new Set(['sub:sub-plan'])]) {
    assert.equal(isConversationItemVisibleForRoles({ role: 'context-compaction' }, selected), true);
  }
});

test('speaker rows follow their selected role and sub-agent subtype', () => {
  const selected = new Set(['user', 'sub:sub-plan', 'tm:reviewer']);
  assert.equal(isConversationItemVisibleForRoles({ role: 'user' }, selected), true);
  assert.equal(isConversationItemVisibleForRoles({ role: 'plan-prompt' }, selected), true);
  assert.equal(isConversationItemVisibleForRoles({ role: 'assistant' }, selected), false);
  for (const label of ['SubAgent: Review changes', 'SubAgent: Inspect tests']) {
    const props = { role: 'sub-agent-chat', label, avatarType: subAgentAvatarType('plan') };
    assert.deepEqual(getSubAgentFilterRole(props), { key: 'sub:sub-plan', name: 'Plan', avatarType: 'sub-plan' });
    assert.equal(isConversationItemVisibleForRoles(props, selected), true);
  }
  assert.equal(isConversationItemVisibleForRoles({ role: 'sub-agent-chat', avatarType: subAgentAvatarType('explorer') }, selected), false);
  assert.equal(isConversationItemVisibleForRoles({ role: 'sub-agent-chat', label: 'reviewer', isTeammate: true }, selected), true);
  assert.equal(isConversationItemVisibleForRoles({ role: 'sub-agent-chat', label: 'other', isTeammate: true }, selected), false);
});
