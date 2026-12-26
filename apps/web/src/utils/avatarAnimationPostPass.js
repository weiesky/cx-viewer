import React from 'react';
import { shouldAnimateTeammateAvatar, pickAvatarAnimationTargets } from './teammateAvatars';

/**
 * Avatar animation loading strategy — post-pass applied at the end of
 * ChatView.buildAllItems, once every item is known. Portrait rows animate
 * their one-shot draw-in only when within the 60s window of the newest item's
 * timestamp; the single newest teammate row always animates ("welcome flourish"
 * on historic logs). Losers get cloneElement({ animateAvatar: false }) —
 * winners keep their original element reference so cached elements skip
 * reconciliation entirely.
 *
 * The flags are frozen per build: the window is measured against the newest
 * item's timestamp, NOT wall clock (do not "fix" with Date.now()); they
 * refresh whenever new data rebuilds the list.
 *
 * @param {Array} items - freshly built ChatMessage element array; mutated in place
 * @returns {Array} the same array, with stale portrait rows cloned to static
 */
export function applyAvatarAnimationTargets(items) {
  const scanEntries = items.map((item) => ({
    ts: item?.props?.timestamp,
    isTeammateAvatar: isTeammateAvatarItem(item?.props),
  }));
  const { latestMs, newestTeammateIdx } = pickAvatarAnimationTargets(scanEntries);
  for (let i = 0; i < items.length; i++) {
    const props = items[i]?.props;
    if (!props || props.animateAvatar === false || i === newestTeammateIdx) continue;
    // Even a custom user photo may fail and show the fallback after mount.
    if (!scanEntries[i].isTeammateAvatar && props.role !== 'user') continue;
    if (!shouldAnimateTeammateAvatar(props.timestamp, latestMs)) {
      items[i] = React.cloneElement(items[i], { animateAvatar: false });
    }
  }
  return items;
}

export function isTeammateAvatarItem(props) {
  if (!props) return false;
  return props.role === 'sub-agent-chat' || props.role === 'sub-agent'
    || props.role === 'teammate-message' || (props.role === 'assistant' && !!props.isTeammate);
}
