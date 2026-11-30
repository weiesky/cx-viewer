/**
 * Thinking-block merging helper.
 *
 * 同一条 assistant message 内的多个 thinking 块合并为普通文本，段间用空行连接。
 *
 * mergeThinkingBlocks(content) 返回 { text, isEmpty, count }：
 *   - count   : content 中 type==='thinking' 的块数（含空/redacted/非字符串）。
 *   - text    : 各非空、且非纯 '---' 的 thinking 文本 trim 后用 '\n\n' 连接；
 *               无可用段时为 ''。
 *   - isEmpty : 无任何可用 thinking 文本时为 true（全部为空/redacted/非字符串）。
 *
 * 注意：count > 0 不蕴含 isEmpty === false——存在 thinking 块但全为空/redacted 时
 * count>0 且 isEmpty===true。caller 需同时判断:count>0 才渲染、isEmpty 决定
 * 显示空提示还是合并文本（见 ChatMessage 两个渲染器）。
 *
 * 设计上故意做成纯 JS（无 React 依赖），让 Node test runner 能直接 import。
 */

export function mergeThinkingBlocks(content) {
  if (!Array.isArray(content)) {
    return { text: '', isEmpty: true, count: 0 };
  }

  let count = 0;
  const segments = [];

  for (const block of content) {
    if (!block || typeof block !== 'object' || block.type !== 'thinking') continue;
    count++;
    const raw = typeof block.thinking === 'string' ? block.thinking : '';
    const trimmed = raw.trim();
    if (trimmed && trimmed !== '---') segments.push(trimmed);
  }

  return {
    text: segments.join('\n\n'),
    isEmpty: segments.length === 0,
    count,
  };
}
