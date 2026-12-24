import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const helpers = readFileSync(new URL('../src/utils/helpers.js', import.meta.url), 'utf8');
const globalCss = readFileSync(new URL('../src/global.css', import.meta.url), 'utf8');
const chatCss = readFileSync(new URL('../src/components/chat/ChatMessage.module.css', import.meta.url), 'utf8');
const roleFilter = readFileSync(new URL('../src/components/chat/RoleFilterBar.jsx', import.meta.url), 'utf8');
const roleFilterCss = readFileSync(new URL('../src/components/chat/RoleFilterBar.module.css', import.meta.url), 'utf8');

test('OpenAI model SVG inherits the theme monochrome color', () => {
  const provider = helpers.match(/match: \/gpt\|o1\|o3\|o4\/i,[\s\S]*?\n  \},/)?.[0];
  assert.ok(provider, 'expected the OpenAI model provider');
  assert.match(provider, /monochrome: true/);
  assert.match(helpers, /provider\.svg\.replace\(\/\\sfill="\[\^"\]\*"\/g, ' fill="currentColor"'\)/);

  assert.match(globalCss, /--model-logo-mono:\s*#fff/);
  assert.match(globalCss, /--model-logo-mono:\s*#000/);
  assert.match(chatCss, /\.avatar\s*\{[\s\S]*?color:\s*var\(--model-logo-mono\)/);
});

test('conversation role filter preserves theme-aware OpenAI logo color', () => {
  assert.match(roleFilter, /data-model-monochrome=\{r\.avatarMonochrome \? 'true' : undefined\}/);
  assert.match(roleFilterCss, /\[data-model-monochrome="true"\][\s\S]*?color:\s*var\(--model-logo-mono\)/);
});

test('waiting and streaming share a theme-aware ChatGPT logo with a static reduced-motion fallback', () => {
  const view = readFileSync(new URL('../src/components/chat/ChatView.jsx', import.meta.url), 'utf8');
  const svg = readFileSync(new URL('../src/img/chatgpt-loading.svg', import.meta.url), 'utf8');
  assert.match(view, /chatgpt-loading\.svg\?raw/);
  assert.doesNotMatch(view, /codex\/(orbiting|shimmer)\.svg/);
  for (const name of ['OpenAI', 'Codex']) {
    const provider = helpers.split(`name: '${name}',`)[1].split('\n  },')[0];
    assert.match(provider, /svgAnimated: chatGptLoadingSvg/);
  }
  assert.match(svg, /stroke="currentColor"/);
  assert.doesNotMatch(svg, /opacity|rgba\(/i);
  const viewCss = readFileSync(new URL('../src/components/chat/ChatView.module.css', import.meta.url), 'utf8');
  const spinnerRules = viewCss.match(/\.streamingSpinner(?:Wrap|Hidden)[^{]*\{[^}]*\}/g).join('\n');
  assert.match(spinnerRules, /visibility:\s*hidden/);
  assert.doesNotMatch(spinnerRules, /opacity/);
  assert.match(svg, /@media \(prefers-reduced-motion: no-preference\)[\s\S]*?animation:/);
  const strands = [...svg.matchAll(/<path [^>]*\bd="([^"]+)"/g)].map(match => match[1]);
  assert.equal(strands.length, 6);
  const poses = [...svg.matchAll(/d: path\("([^"]+)"\)/g)].map(match => match[1]);
  assert.ok(new Set(poses).size > 1, 'the knot changes shape');
  // CSS can only interpolate matching path commands. The first pose also
  // provides the static logo when motion or CSS path animation is unavailable.
  const commands = d => d.match(/[a-z]/gi);
  for (const pose of poses) assert.deepEqual(commands(pose), commands(strands[0]));
  for (const strand of strands) assert.equal(strand, poses[0]);
  assert.doesNotMatch(svg, /<script|<foreignObject|\shref=/i);
});
