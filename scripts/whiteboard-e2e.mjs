// Uses the online whiteboard the way a person does, in headless Chrome: real
// mouse, touch and key events through the DevTools protocol, then a look at the
// pixels. Zero dependencies (Node 22: fetch, WebSocket).
//
//   npm run build && node scripts/whiteboard-e2e.mjs            (tests dist)
//   node scripts/whiteboard-e2e.mjs --base https://cloudzeta.solutions
//
// The page promises that drawings are never uploaded or stored, so this also
// fails if drawing, opening or downloading makes a network request, or leaves
// anything in cookies, localStorage, sessionStorage or IndexedDB.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseArg = process.argv.indexOf('--base');
const only = process.argv.indexOf('--only') >= 0 ? process.argv[process.argv.indexOf('--only') + 1] : null;
let base = baseArg >= 0 ? process.argv[baseArg + 1] : null;
const PAGE = '/tools/online-whiteboard/';

// --- a static server for dist ------------------------------------------------
let server = null;
if (!base) {
  const dist = new URL('../dist', import.meta.url).pathname;
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
  server = createServer((req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    let f = join(dist, p);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

// --- Chrome ------------------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), 'cz-whiteboard-'));
const port = 9400 + Math.floor(Math.random() * 90);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { await sleep(200); }
}
if (!target) { console.error('Chrome did not start'); chrome.kill(); process.exit(2); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
let requests = [];
let errors = [];
let onLoad = null;
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
  if (m.method === 'Page.loadEventFired') onLoad?.();
  if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description?.split('\n')[0] || 'exception');
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(String(m.params.args?.[0]?.value ?? 'console.error').slice(0, 160));
});
const send = (method, params = {}) => new Promise((r) => { const n = ++seq; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
for (const d of ['Page', 'Runtime', 'Network', 'DOM']) await send(`${d}.enable`);

// --- helpers -----------------------------------------------------------------
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
  return r.result?.result?.value;
};
const HELPERS = `
  window.__board = () => document.querySelector('canvas[data-layer="drawing"]');
  window.__px = (x, y) => { const c = __board(); return [...c.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data]; };
  window.__ink = () => { const c = __board(); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; };
  window.__saved = [];
  if (!window.__patched) {
    window.__patched = true;
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) { __saved.push({ href: this.href, name: this.download, done: fetch(this.href).then((r) => r.blob()) }); return; } return click.call(this); };
  }
  window.__file = async (w, h, color, type = 'image/png') => { const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); return new File([await c.convertToBlob({ type })], 'shot.png', { type }); };
  window.__paste = async (file) => { const dt = new DataTransfer(); if (file) dt.items.add(file); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 250)); };
`;

// Tall enough for the board to open at 1600 by 1000, which the places used below rely on.
async function open({ width = 1280, height = 1300, phone = false } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
  await send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: 5 });
  errors = [];
  const loaded = new Promise((r) => { onLoad = r; });
  await send('Page.navigate', { url: base + PAGE });
  await Promise.race([loaded, sleep(15000)]);
  await sleep(1200); // let the island hydrate
  await js(HELPERS);
  await js(`document.querySelector('[data-whiteboard-view]')?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await sleep(150);
  requests = [];
}
const screen = async (x, y) => js(`(() => { const c = __board(); const r = c.getBoundingClientRect(); return [r.left + ${x} * r.width / c.width, r.top + ${y} * r.height / c.height]; })()`);
const SHIFT = 8, CTRL = 2;
async function drag(points, { button = 'left', modifiers = 0, steps = 6, hold = false } = {}) {
  const buttons = button === 'right' ? 2 : 1;
  const at = [];
  for (const [x, y] of points) at.push(await screen(x, y));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0][0], y: at[0][1], modifiers });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at[0][0], y: at[0][1], button, buttons, clickCount: 1, modifiers });
  for (let i = 1; i < at.length; i++) {
    for (let s = 1; s <= steps; s++) {
      const x = at[i - 1][0] + ((at[i][0] - at[i - 1][0]) * s) / steps;
      const y = at[i - 1][1] + ((at[i][1] - at[i - 1][1]) * s) / steps;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons, modifiers });
    }
  }
  if (!hold) {
    const end = at[at.length - 1];
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end[0], y: end[1], button, buttons: 0, clickCount: 1, modifiers });
    await sleep(60);
  }
}
const clickBoard = (x, y, o) => drag([[x, y]], o);
const press = async (label) => { await js(`(() => { const b = document.querySelector('[data-whiteboard] button[aria-label=${JSON.stringify(label)}]'); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click(); })()`); await sleep(60); };
const focusBoard = () => js(`document.querySelector('[data-whiteboard-view]').focus()`);
async function key(k, modifiers = 0) {
  const text = k.length === 1 && !(modifiers & (CTRL | 4)) ? k : undefined;
  const code = k.length === 1 ? (/[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : '') : k;
  const vk = { Enter: 13, Escape: 27, Delete: 46, Backspace: 8 }[k] || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, text, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(60);
}
const px = (x, y) => js(`__px(${x}, ${y})`);
const setInput = async (sel, value) => { await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const p = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p, 'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`); await sleep(60); };
const pressed = (label) => js(`document.querySelector('[data-whiteboard] button[aria-label=${JSON.stringify(label)}]')?.getAttribute('aria-pressed') === 'true'`);
const visibleText = () => js(`document.querySelector('[data-whiteboard]').innerText`);
/** Downloads in the given format and returns the file's name, type, size and the colours at some places. */
async function download(format, places = []) {
  if (format) await setInput('#wb-format', format);
  await js('__saved.length = 0');
  await press('Download');
  // Chrome encodes pictures when it is idle, which can take a moment.
  for (let i = 0; i < 60 && !(await js('__saved.length')); i++) await sleep(100);
  return js(`(async () => { const s = __saved[0]; if (!s) return null; const blob = await s.done; const bmp = await createImageBitmap(blob); const c = new OffscreenCanvas(bmp.width, bmp.height); const x = c.getContext('2d'); x.drawImage(bmp, 0, 0); return { name: s.name, type: blob.type, w: bmp.width, h: bmp.height, at: ${JSON.stringify(places)}.map(([a, b]) => [...x.getImageData(a, b, 1, 1).data]) }; })()`);
}
const same = (a, b, slack = 2) => Array.isArray(a) && a.length >= b.length && b.every((v, i) => Math.abs(a[i] - v) <= slack);
const EMPTY = [0, 0, 0, 0], BLACK = [0, 0, 0, 255], RED = [224, 36, 36, 255], BLUE = [37, 99, 235, 255];

let failed = 0, passed = 0;
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail === undefined ? '' : `  (${JSON.stringify(detail)})`}`); } };
async function group(name, run) {
  if (only && !name.includes(only)) return;
  console.log(name);
  try { await run(); } catch (e) { failed++; console.log(`  FAIL  ${name} stopped: ${String(e.message).split('\n')[0]}`); }
}

// --- tests -------------------------------------------------------------------
await group('opening the page', async () => {
  await open();
  check('the board is there, 1600 by 1000 on a computer', same(await js('[__board().width, __board().height]'), [1600, 1000], 0), await js('document.title'));
  check('it starts with the pen', await pressed('Pen'));
  check('the board is empty', (await js('__ink()')) === 0);
  check('the whole board fits in view', await js(`(() => { const v = document.querySelector('[data-whiteboard-view]'); return v.scrollWidth <= v.clientWidth && v.scrollHeight <= v.clientHeight; })()`));
  check('nothing to undo yet', await js(`document.querySelector('button[aria-label="Undo"]').disabled`));
  check('no errors', errors.length === 0, errors);
  await js(`window.__cls = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) __cls += e.value; })).observe({ type: 'layout-shift', buffered: true })`);
  await sleep(200);
  check('the page does not jump while loading', (await js('__cls')) < 0.05, await js('__cls'));
  for (const [width, height] of [[1280, 720], [1536, 864], [1920, 1080], [820, 1180]]) {
    await open({ width, height });
    const used = await js(`(() => { const v = document.querySelector('[data-whiteboard-view]').getBoundingClientRect(); const c = __board().getBoundingClientRect(); return [c.width / v.width, c.height / v.height]; })()`);
    check(`the board fills its space on a ${width} by ${height} screen`, used[0] > 0.88 && used[1] > 0.88, used);
  }
});

await group('pen, undo and redo', async () => {
  await open();
  await drag([[200, 200], [600, 200]]);
  check('a drag draws a black line', same(await px(400, 200), BLACK), await px(400, 200));
  check('and nothing elsewhere', same(await px(400, 300), EMPTY, 0));
  await press('Undo');
  check('undo removes it', same(await px(400, 200), EMPTY, 0));
  await press('Redo');
  check('redo brings it back', same(await px(400, 200), BLACK));
  await clickBoard(700, 700);
  check('a single click leaves a dot', same(await px(700, 700), BLACK), await px(700, 700));
  await press('Red');
  await drag([[200, 400], [600, 400]]);
  check('the palette changes the colour', same(await px(400, 400), RED), await px(400, 400));
  await js(`document.querySelector('button[aria-label="Blue"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await drag([[200, 500], [600, 500]], { button: 'right' });
  check('the right mouse button draws with colour 2', same(await px(400, 500), BLUE), await px(400, 500));
  await setInput('#wb-size', 40);
  await drag([[200, 800], [600, 800]]);
  check('a bigger size draws a thicker line', same(await px(400, 815), RED), await px(400, 815));
  await drag([[1500, 100], [1700, 100]]);
  await drag([[1500, 300], [1590, 300]]);
  check('drawing off the edge is harmless', errors.length === 0, errors);
});

await group('highlighter and eraser', async () => {
  await open();
  await press('Highlighter');
  await setInput('#wb-size', 40);
  await drag([[200, 200], [600, 200], [200, 200], [600, 200]]);
  const a = (await px(400, 200))[3];
  check('going back and forth does not get darker', a > 60 && a < 120, a);
  await press('Pen');
  await drag([[200, 500], [600, 500]]);
  await press('Eraser');
  await drag([[400, 400], [400, 600]]);
  check('the eraser rubs out', same(await px(400, 500), EMPTY, 0), await px(400, 500));
  check('only where it went', (await px(220, 500))[3] > 200, await px(220, 500));
  await press('Undo');
  check('erasing can be undone', (await px(400, 500))[3] > 200);
});

await group('shapes', async () => {
  await open();
  await press('Rectangle');
  await drag([[100, 100], [300, 250]]);
  check('rectangle: an outline', same(await px(200, 100), BLACK), await px(200, 100));
  check('rectangle: empty inside', same(await px(200, 175), EMPTY, 0));
  await drag([[700, 100], [900, 150]], { modifiers: SHIFT });
  check('Shift makes a square', same(await px(800, 300), BLACK), await px(800, 300));
  await press('Ellipse');
  await drag([[100, 400], [300, 600]]);
  check('ellipse: touches the top of its box', same(await px(200, 400), BLACK), await px(200, 400));
  check('ellipse: not the corner', same(await px(104, 404), EMPTY, 0));
  await press('Triangle');
  await drag([[400, 400], [600, 600]]);
  check('triangle: a base along the bottom', same(await px(500, 600), BLACK), await px(500, 600));
  await press('Line');
  await drag([[100, 700], [500, 720]], { modifiers: SHIFT });
  check('Shift makes a line level', same(await px(300, 700), BLACK), await px(300, 700));
  await press('Arrow');
  await drag([[700, 700], [1100, 700]]);
  check('arrow: a shaft', same(await px(900, 700), BLACK));
  check('arrow: a head', (await js(`(() => { const c = __board(); const d = c.getContext('2d').getImageData(1060, 660, 60, 80).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })()`)) > 400);
  await press('Rectangle');
  await js(`document.querySelector('#wb-fill-shapes').click()`);
  await js(`document.querySelector('button[aria-label="Blue"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await press('Rectangle');
  await drag([[1200, 100], [1400, 250]]);
  check('filled shapes use colour 2 inside', same(await px(1300, 175), BLUE), await px(1300, 175));
  check('and colour 1 for the outline', same(await px(1300, 100), BLACK), await px(1300, 100));
  const before = await js('__ink()');
  await clickBoard(1000, 900);
  check('a click without a drag leaves no shape', (await js('__ink()')) === before);
  await drag([[100, 850], [300, 950]], { hold: true });
  await key('Escape');
  check('Escape drops a shape half way', (await js('__ink()')) === before, (await js('__ink()')) - before);
});

await group('fill and colour picker', async () => {
  await open();
  await press('Rectangle');
  await drag([[200, 200], [600, 500]]);
  await press('Fill');
  await press('Red');
  await clickBoard(400, 350);
  check('fills the area clicked', same(await px(400, 350), RED), await px(400, 350));
  check('right up to the line, with no pale ring', same(await px(210, 350), RED), await px(210, 350));
  check('and does not leak out', same(await px(900, 350), EMPTY, 0));
  await press('Undo');
  check('fill can be undone', same(await px(400, 350), EMPTY, 0));
  await press('Redo');
  await press('Black');
  await press('Colour picker');
  await clickBoard(400, 350);
  check('the picker takes the colour under it', await js(`!!document.querySelector('button[aria-label="Colour 1: #e02424"]')`));
  const t = await js(`(async () => { const t0 = performance.now(); return t0; })()`);
  await press('Fill');
  await press('Blue');
  await clickBoard(1400, 900);
  const took = (await js('performance.now()')) - t;
  check('filling a whole board is quick', took < 1500 && same(await px(1500, 950), BLUE), took);
});

await group('text', async () => {
  await open();
  await press('Text');
  await clickBoard(300, 600);
  check('a click opens a text box, ready to type', await js(`document.activeElement?.tagName === 'TEXTAREA'`));
  await send('Input.insertText', { text: 'Hello' });
  await key('e');
  check('typing a letter does not switch tools', await pressed('Text'));
  await clickBoard(1200, 900);
  const ink = await js(`(() => { const d = __board().getContext('2d').getImageData(290, 590, 300, 120).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })()`);
  check('clicking away puts the text on the board', ink > 200, ink);
  check('and closes the box', await js(`!document.querySelector('[data-whiteboard] textarea')`));
  await press('Undo');
  check('text can be undone', (await js('__ink()')) === 0);
  await clickBoard(300, 300);
  await send('Input.insertText', { text: 'No' });
  await key('Escape');
  check('Escape throws the text away', (await js('__ink()')) === 0 && (await js(`!document.querySelector('[data-whiteboard] textarea')`)));
  await clickBoard(300, 300);
  await send('Input.insertText', { text: 'Kept' });
  await press('Pen');
  check('changing tools keeps the text', (await js('__ink()')) > 200);
});

await group('select, move, copy and delete', async () => {
  await open();
  await press('Red');
  await setInput('#wb-size', 60);
  await clickBoard(150, 850);
  const whole = await js('__ink()');
  await press('Select');
  await drag([[100, 800], [200, 900]]);
  await drag([[150, 850], [450, 850]]);
  await key('Enter');
  check('a selection moves', same(await px(450, 850), RED), await px(450, 850));
  check('and leaves nothing behind', same(await px(150, 850), EMPTY, 0), await px(150, 850));
  check('without losing or adding pixels', Math.abs((await js('__ink()')) - whole) < 4, (await js('__ink()')) - whole);
  await press('Undo');
  check('one undo puts it back', same(await px(150, 850), RED) && same(await px(450, 850), EMPTY, 0));
  await drag([[100, 800], [200, 900]]);
  await drag([[150, 850], [450, 850]]);
  await key('Escape');
  check('Escape cancels the move', same(await px(150, 850), RED) && same(await px(450, 850), EMPTY, 0), [await px(150, 850), await px(450, 850)]);
  await drag([[100, 800], [200, 900]]);
  await drag([[200, 900], [300, 1000]]);
  await key('Enter');
  check('dragging a corner makes it bigger', (await js('__ink()')) > whole * 3, (await js('__ink()')) / whole);
  await press('Undo');
  await drag([[100, 800], [200, 900]]);
  await focusBoard();
  await key('c', CTRL);
  await key('Escape');
  await js('__paste(null)');
  await key('Enter');
  check('copy and paste makes a second one', Math.abs((await js('__ink()')) - 2 * whole) < 8, (await js('__ink()')) / whole);
  await press('Undo');
  await drag([[100, 800], [200, 900]]);
  await focusBoard();
  await key('Delete');
  check('Delete removes it', (await js('__ink()')) === 0, await js('__ink()'));
  await press('Undo');
  check('and undo returns it', (await js('__ink()')) === whole);
  await drag([[100, 800], [200, 900]]);
  await press('Pen');
  check('changing tools keeps the selected part', (await js('__ink()')) === whole);
  await press('Select');
  await drag([[100, 800], [200, 900]]);
  await press('Crop to selection');
  check('crop cuts the board to the selection', same(await js('[__board().width, __board().height]'), [100, 100], 1), await js('[__board().width, __board().height]'));
  check('and keeps what was in it', same(await px(50, 50), RED), await px(50, 50));
  await press('Undo');
  check('crop can be undone', same(await js('[__board().width, __board().height]'), [1600, 1000], 0) && same(await px(150, 850), RED));
});

await group('pictures', async () => {
  await open();
  await js(`(async () => { await __paste(await __file(320, 240, '#16a34a')); })()`);
  check('a screenshot pasted on an empty board sets the board size', same(await js('[__board().width, __board().height]'), [320, 240], 0), await js('[__board().width, __board().height]'));
  check('and shows the picture', same(await px(160, 120), [22, 163, 74, 255]), await px(160, 120));
  await open();
  await drag([[200, 200], [600, 200]]);
  await js(`(async () => { await __paste(await __file(300, 200, '#16a34a')); })()`);
  check('on a board with a drawing, it arrives as a piece to place', await js(`!!document.querySelector('button[aria-label="Delete selection"]')`));
  check('and the board keeps its size', same(await js('[__board().width, __board().height]'), [1600, 1000], 0));
  await key('Enter');
  check('Enter sets it down', (await js('__ink()')) > 300 * 200, await js('__ink()'));
  check('and the drawing is still there', same(await px(400, 200), BLACK));
  await press('Undo');
  check('placing can be undone', (await js('__ink()')) < 10000);
  await open();
  const png = await js(`(async () => { const f = await __file(200, 100, '#2563eb'); return btoa(String.fromCharCode(...new Uint8Array(await f.arrayBuffer()))); })()`);
  const file = join(profile, 'open me.png');
  writeFileSync(file, Buffer.from(png, 'base64'));
  const doc = await send('DOM.getDocument');
  const node = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '[data-whiteboard] input[type=file]' });
  await send('DOM.setFileInputFiles', { files: [file], nodeId: node.result.nodeId });
  await sleep(400);
  check('Open image works', same(await js('[__board().width, __board().height]'), [200, 100], 0) && same(await px(100, 50), BLUE), await js('[__board().width, __board().height]'));
  const svg = join(profile, 'bad.svg');
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  await send('DOM.setFileInputFiles', { files: [svg], nodeId: node.result.nodeId });
  await sleep(300);
  check('an SVG is turned down with a reason', /SVG/i.test(await visibleText()));
  await js(`(async () => { const dt = new DataTransfer(); dt.items.add(await __file(64, 64, '#e02424')); const v = document.querySelector('[data-whiteboard-view]'); v.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  await sleep(400);
  check('dropping a picture on the board works', await js(`!!document.querySelector('button[aria-label="Delete selection"]')`));
});

await group('download', async () => {
  await open();
  await drag([[200, 200], [600, 200]]);
  const png = await download('png', [[400, 200], [400, 600]]);
  check('PNG: right type and size', png?.type === 'image/png' && png.w === 1600 && png.h === 1000, png);
  check('PNG: drawing on a white background', same(png?.at[0], BLACK) && same(png?.at[1], [255, 255, 255, 255]), png?.at);
  check('the file name says when it was made', /^whiteboard-\d{4}-\d\d-\d\d-\d{6}\.png$/.test(png?.name || ''), png?.name);
  const clear = await download('png-clear', [[400, 200], [400, 600]]);
  check('clear PNG: nothing where nothing was drawn', same(clear?.at[0], BLACK) && same(clear?.at[1], EMPTY, 0), clear?.at);
  const jpg = await download('jpg', [[400, 600]]);
  check('JPG: right type, white background', jpg?.type === 'image/jpeg' && /\.jpg$/.test(jpg.name) && same(jpg.at[0], [255, 255, 255, 255], 4), jpg);
  const webp = await download('webp', []);
  check('WebP: right type', webp?.type === 'image/webp' && /\.webp$/.test(webp.name), webp);
  await press('Select');
  await drag([[100, 150], [300, 250]]);
  await drag([[200, 200], [200, 700]]);
  const floating = await download('png', [[250, 700]]);
  check('a piece still being moved is in the download too', same(floating?.at[0], BLACK), floating?.at);
});

await group('nothing leaves the browser', async () => {
  await open();
  await drag([[200, 200], [600, 200]]);
  await press('Fill');
  await clickBoard(900, 900);
  await js(`(async () => { await __paste(await __file(100, 100, '#16a34a')); })()`);
  await key('Enter');
  await press('Text');
  await clickBoard(300, 600);
  await send('Input.insertText', { text: 'private' });
  await press('Pen');
  await download('png');
  await download('jpg');
  // On the live site Cloudflare adds its analytics script at the edge (a dashboard setting, not this repo).
  const sent = requests.filter((u) => !/^(blob|data):/.test(u) && !/cloudflareinsights|\/cdn-cgi\/rum/.test(u));
  check('no network request while drawing, opening or downloading', sent.length === 0, sent);
  const left = await js(`(async () => ({ local: localStorage.length, session: sessionStorage.length, cookies: document.cookie, db: (await indexedDB.databases()).length }))()`);
  check('nothing stored in the browser', left.local === 0 && left.session === 0 && left.cookies === '' && left.db === 0, left);
});

await group('without a connection', async () => {
  await open();
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await drag([[200, 200], [600, 200]]);
  await press('Text');
  await clickBoard(300, 600);
  await send('Input.insertText', { text: 'offline' });
  const png = await download('png', [[400, 200]]);
  check('drawing, writing and downloading still work', same(png?.at[0], BLACK) && errors.length === 0, [png, errors]);
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
});

await group('names for screen readers', async () => {
  await open();
  await press('Select');
  await drag([[100, 100], [300, 300]]);
  const bad = await js(`[...document.querySelectorAll('[data-whiteboard] button')].filter((b) => b.innerText.trim() && b.offsetParent && b.getAttribute('aria-label')).map((b) => [b.getAttribute('aria-label'), b.innerText.replace(/\\s+/g, ' ').trim()]).filter(([name, shown]) => !name.toLowerCase().includes(shown.toLowerCase()))`);
  check('every button is called what it says on it', bad.length === 0, bad);
  const nameless = await js(`[...document.querySelectorAll('[data-whiteboard] button, [data-whiteboard] input, [data-whiteboard] select, [data-whiteboard] textarea')].filter((e) => !(e.getAttribute('aria-label') || e.labels?.length || e.innerText?.trim())).map((e) => e.outerHTML.slice(0, 80))`);
  check('every control has a name', nameless.length === 0, nameless);
});

await group('leaving the page', async () => {
  const asks = () => js(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`);
  await open();
  check('no warning on an untouched board', !(await asks()));
  await drag([[200, 200], [600, 200]]);
  check('a warning once something is drawn', await asks());
  await download('png');
  check('no warning after downloading', !(await asks()));
  await drag([[200, 300], [600, 300]]);
  check('a warning again after more drawing', await asks());
});

await group('keyboard', async () => {
  await open();
  await focusBoard();
  await key('e');
  check('a letter picks a tool', await pressed('Eraser'));
  await key('p');
  const size = await js(`Number(document.querySelector('#wb-size').value)`);
  await key(']');
  check('] makes the brush bigger', (await js(`Number(document.querySelector('#wb-size').value)`)) > size);
  await drag([[200, 200], [600, 200]]);
  await key('z', CTRL);
  check('Ctrl+Z undoes', (await js('__ink()')) === 0);
  await key('y', CTRL);
  check('Ctrl+Y redoes', (await js('__ink()')) > 0);
  await js('__saved.length = 0');
  await key('s', CTRL);
  for (let i = 0; i < 60 && !(await js('__saved.length')); i++) await sleep(100);
  check('Ctrl+S downloads', (await js('__saved.length')) === 1);
  await key('a', CTRL);
  await key('Delete');
  check('Ctrl+A then Delete clears the board', (await js('__ink()')) === 0);
  await js('document.activeElement.blur()');
  await key('e');
  check('keys do nothing while the board is not in use', !(await pressed('Eraser')));
});

await group('zoom, board size and clear', async () => {
  await open();
  const width = () => js('__board().getBoundingClientRect().width');
  const fit = await width();
  await press('Zoom in');
  check('zoom in makes the board bigger', (await width()) > fit);
  const spot = await js(`(() => { const v = document.querySelector('[data-whiteboard-view]').getBoundingClientRect(); const c = __board(); const r = c.getBoundingClientRect(); return [(v.left + v.width / 2 - r.left) * c.width / r.width, (v.top + v.height / 2 - r.top) * c.height / r.height].map(Math.round); })()`);
  await drag([[spot[0] - 50, spot[1]], [spot[0] + 50, spot[1]]]);
  check('drawing lands under the pointer when zoomed', same(await px(spot[0], spot[1]), BLACK), await px(spot[0], spot[1]));
  await press('Fit to screen');
  check('fit shows the whole board again', Math.abs((await width()) - fit) < 2, [await width(), fit]);
  await press('Board size');
  await setInput('#wb-w', 2000);
  await setInput('#wb-h', 1200);
  await press('Apply size');
  check('the board can be made bigger', same(await js('[__board().width, __board().height]'), [2000, 1200], 0), await js('[__board().width, __board().height]'));
  check('and the drawing stays', same(await px(spot[0], spot[1]), BLACK));
  await press('Undo');
  check('which can be undone', same(await js('[__board().width, __board().height]'), [1600, 1000], 0));
  await press('Board size');
  await setInput('#wb-w', 99999);
  await press('Apply size');
  check('a silly size is refused with a reason', /4096/.test(await visibleText()) && (await js('__board().width')) === 1600);
  await press('Clear board');
  check('clear empties the board', (await js('__ink()')) === 0);
  await press('Undo');
  check('and can be undone', (await js('__ink()')) > 0);
  await press('Move view');
  for (let i = 0; i < 4; i++) await press('Zoom in');
  const scroll = () => js(`document.querySelector('[data-whiteboard-view]').scrollLeft`);
  const was = await scroll();
  const mid = spot;
  await drag([[mid[0], mid[1]], [mid[0] - 60, mid[1]]]);
  check('the hand moves the view, and draws nothing', (await scroll()) !== was, [was, await scroll()]);
});

await group('on a phone', async () => {
  await open({ width: 375, height: 812, phone: true });
  check('a tall board that fills the width', same(await js('[__board().width, __board().height]'), [900, 1100], 0) && (await js(`__board().getBoundingClientRect().width / document.querySelector('[data-whiteboard-view]').clientWidth`)) > 0.9, await js('[__board().width, __board().height]'));
  check('no sideways scrolling', await js('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
  check('tool buttons are big enough for a thumb', await js(`[...document.querySelectorAll('[data-whiteboard] button[aria-pressed]')].filter((b) => b.closest('[aria-label="Tools"]')).every((b) => { const r = b.getBoundingClientRect(); return r.width >= 40 && r.height >= 40; })`));
  const y = await js('window.scrollY');
  const a = await screen(200, 300), b = await screen(600, 900);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0], y: a[1], id: 1 }] });
  for (let s = 1; s <= 10; s++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a[0] + ((b[0] - a[0]) * s) / 10, y: a[1] + ((b[1] - a[1]) * s) / 10, id: 1 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(200);
  check('a finger draws', same(await px(400, 600), BLACK), await px(400, 600));
  check('and does not scroll the page', (await js('window.scrollY')) === y);
  const ink = await js('__ink()');
  const w = await js('__board().getBoundingClientRect().width');
  const c = await screen(450, 600);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0] - 30, y: c[1], id: 1 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0] - 30, y: c[1], id: 1 }, { x: c[0] + 30, y: c[1], id: 2 }] });
  for (let s = 1; s <= 8; s++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c[0] - 30 - s * 8, y: c[1], id: 1 }, { x: c[0] + 30 + s * 8, y: c[1], id: 2 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(250);
  check('two fingers zoom', (await js('__board().getBoundingClientRect().width')) > w * 1.3, [w, await js('__board().getBoundingClientRect().width')]);
  check('and leave no mark', (await js('__ink()')) === ink, (await js('__ink()')) - ink);
  check('no errors', errors.length === 0, errors);
});

console.log(`\n${passed} passed, ${failed} failed`);
ws.close();
chrome.kill();
server?.close();
await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still be writing */ }
process.exit(failed ? 1 : 0);
