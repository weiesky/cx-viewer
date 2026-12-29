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
  const light = svg.match(/\[data-theme="light"\] \.cxv-chatgpt-loading \.cxv-eye\s*\{([^}]+)\}/)?.[1];
  assert.ok(light);
  for (const part of ['red', 'purple', 'center']) assert.match(light, new RegExp(`--cxv-${part}: #fff;`));
  assert.match(light, /--cxv-track: #000;/);
  assert.match(svg, /--cxv-red: url\(#cxv-iris-red\) #b20000; --cxv-purple: #90829b; --cxv-track: #820000; --cxv-center: #a00000/);
  assert.match(svg, /stroke="currentColor"/);
  assert.doesNotMatch(svg, /opacity|rgba\(/i);
  const viewCss = readFileSync(new URL('../src/components/chat/ChatView.module.css', import.meta.url), 'utf8');
  const spinnerRules = viewCss.match(/\.streamingSpinner(?:Wrap|Hidden)[^{]*\{[^}]*\}/g).join('\n');
  assert.match(spinnerRules, /visibility:\s*hidden/);
  assert.doesNotMatch(spinnerRules, /opacity/);
  assert.match(svg, /@media \(prefers-reduced-motion: no-preference\)[\s\S]*?animation:/);
  const knot = svg.match(/<g class="cxv-knot">([\s\S]*?)<\/g>/)[1];
  const strands = [...knot.matchAll(/<path [^>]*\bd="([^"]+)"/g)].map(match => match[1]);
  assert.equal(strands.length, 6);
  const poses = [...svg.matchAll(/d: path\("([^"]+)"\);/g)].map(match => match[1]);
  assert.ok(new Set(poses).size > 1, 'the knot changes shape');
  // CSS can only interpolate matching path commands. The first pose also
  // provides the static logo when motion or CSS path animation is unavailable.
  const commands = d => d.match(/[a-z]/gi);
  for (const pose of poses) assert.deepEqual(commands(pose), commands(strands[0]));
  for (const strand of strands) assert.equal(strand, poses[0]);
  assert.doesNotMatch(svg, /<script|<foreignObject|\shref=/i);
});

const weaveMs = 2900;
const repeatAt = t => weaveMs + t * 2 / 3;
const eyeStartMs = repeatAt(weaveMs);

test('each eye follows a 2900ms GPT weave and a repeat lasting two thirds as long', () => {
  const svg = readFileSync(new URL('../src/img/chatgpt-loading.svg', import.meta.url), 'utf8');
  const pairMs = Number(svg.match(/--cxv-pair: ([\d.]+)s/)[1]) * 1000;
  assert.match(svg, /animation: cxv-weave var\(--cxv-pair\)/);
  assert.match(svg, /animation: cxv-bloom var\(--cxv-pair\)/);
  assert.match(svg, /animation: cxv-iris calc\(5 \* var\(--cxv-pair\)\)/);
  const delay = svg.match(/animation-delay: calc\(var\(--cxv-slot\) \* var\(--cxv-pair\) \+ ([\d.]+)s\)/);
  assert.ok(Math.abs(Number(delay[1]) * 1000 - eyeStartMs) < .001);
  const weave = svg.split('@keyframes cxv-weave')[1].split('@keyframes cxv-bloom')[0];
  const turns = [...weave.matchAll(/([\d.]+)% \{ transform: rotate\((-?\d+)deg\)/g)];
  const ms = p => Math.round(parseFloat(p) * pairMs / 100);
  assert.deepEqual(turns.map(m => ms(m[1])), [0, 667, 2233, weaveMs, repeatAt(667), repeatAt(2233), eyeStartMs, 8255].map(Math.round));
  assert.deepEqual(turns.map(m => Number(m[2])), [0, -7, 63, 60, 53, 123, 120, 60]);
  const poses = [...svg.matchAll(/([\d.,% ]+)\{\s*d: path\(/g)].map(m => m[1].split(',').map(ms));
  assert.deepEqual(poses[0], [0, 2610, 2900, 4640, 4891, 8197, 8255]);
  assert.deepEqual(poses.slice(1, 4), [522, 1276, 2030].map(t => [t, Math.round(repeatAt(t))]));
  const eyes = [...svg.matchAll(/class="cxv-eye cxv-(\w+)" transform="scale\(0\)" style="--cxv-slot: (\d+)"/g)];
  assert.deepEqual(eyes.map(m => m[1]), ['tomoe', 'itachi', 'star', 'ripples', 'koto']);
  eyes.forEach((m, i) => assert.equal(Number(m[2]), i));
  assert.equal(svg.match(/rotate\(\d+\) translate\(0 -3\.35\)/g).length, 3);
  assert.equal(svg.match(/rotate\(\d+\) translate\(0 -6\.6\)/g).length, 3);
});

test('each eye takes 1566ms to turn once at full size and keeps both 928ms transitions', () => {
  const svg = readFileSync(new URL('../src/img/chatgpt-loading.svg', import.meta.url), 'utf8');
  const pairMs = Number(svg.match(/--cxv-pair: ([\d.]+)s/)[1]) * 1000;
  const iris = svg.split('@keyframes cxv-iris')[1];
  const [start, end] = [...iris.matchAll(/([\d.]+)% \{ transform: rotate\(-?\d+deg\) scale\(1\)/g)]
    .map(m => Math.round(Number(m[1]) * 5 * pairMs / 100));
  assert.deepEqual([start, end - start, Math.round(pairMs - eyeStartMs - end)], [928, 1566, 928]);
  const poses = [...iris.matchAll(/rotate\((-?\d+)deg\) scale\(([\d.]+)\)/g)];
  assert.deepEqual(poses.map(m => Number(m[2])), [0, .36, 1, 1, .36, 0]);
  assert.deepEqual(poses.map(m => Number(m[1])), [0, 0, 0, -360, -360, -360]);
});

test('both strand ends stay on their neighbours throughout each morph', () => {
  const svg = readFileSync(new URL('../src/img/chatgpt-loading.svg', import.meta.url), 'utf8');
  const knot = svg.match(/<g class="cxv-knot">([\s\S]*?)<\/g>/)[1];
  assert.doesNotMatch(knot, /animation-delay/);
  const poses = [...svg.matchAll(/d: path\("([^"]+)"\);/g)];
  assert.ok(poses.length > 1);
  // Rotation commutes with linear interpolation, so these two joins hold
  // between keyframes as long as all six strands use the same clock.
  for (const [, d] of poses) {
    const p = d.match(/[-.\d]+/g).map(Number);
    for (const [from, to] of [[0, 6], [24, 36]]) {
      const x = (p[from] - Math.sqrt(3) * p[from + 1]) / 2;
      const y = (Math.sqrt(3) * p[from] + p[from + 1]) / 2;
      assert.ok(Math.hypot(x - p[to], y - p[to + 1]) < .001, 'misaligned join at ' + d);
    }
  }
});

test('the hexagon rounds before each eye opens and stays round until it closes', () => {
  const svg = readFileSync(new URL('../src/img/chatgpt-loading.svg', import.meta.url), 'utf8');
  const [, stops, arc] = svg.match(/([\d.,%\s]+)\{\s*d: path\("(M0 4\.45 C[^C]+)C/);
  const [x, y, x1, y1, x2, y2, x3, y3] = arc.match(/[-.\d]+/g).map(Number);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16, u = 1 - t;
    const cubic = (a, b, c, d) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
    const radius = Math.hypot(cubic(x, x1, x2, x3), cubic(y, y1, y2, y3));
    assert.ok(Math.abs(radius - y) < .001);
  }
  const [a, b, c, d] = stops.split(',').map(parseFloat);
  const [, open, close] = svg.match(/@keyframes cxv-iris\s*\{\s*0%, ([\d.]+)%[\s\S]*?([\d.]+)%, 100%/);
  // Eye percentages span five pairs and start after both GPT weaves.
  const offset = 100 * eyeStartMs / (Number(svg.match(/--cxv-pair: ([\d.]+)s/)[1]) * 1000);
  const start = offset + 5 * Number(open);
  const end = offset + 5 * Number(close);
  assert.ok(a < start && start < b);
  assert.ok(c < end && end < d);
});
