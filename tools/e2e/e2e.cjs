// Usage: e2e.cjs [show|practice|film]. With no part it runs all three side by side against one dev server.
// Drives the app in a real browser with the real bridge and a fake controller. No real devices are touched.
//   PLAYWRIGHT=/path/to/node_modules/playwright SHOTS=/some/dir node tools/e2e/e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { spawn } = require('child_process'), http = require('http'), dgram = require('dgram'), path = require('path'), fs = require('fs'), os = require('os');
const root = path.resolve(__dirname, '../..'), shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'garage-e2e-'));
const net = require('net'), part = process.argv[2];
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log(`ok  [${part}] ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function clickTrack() { // 16 s at 125 bpm
  const rate = 22050, n = rate * 16, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = (i / rate) % 0.48; b.writeInt16LE(Math.round(26000 * Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t * 25)), 44 + i * 2); }
  return b;
}

const startWeb = (port) => spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: path.join(root, 'web'), stdio: 'ignore' });
const up = async (url) => { for (let i = 0; ; i++) { try { await fetch(url); return; } catch { if (i > 80) throw new Error(url + ' did not start'); await sleep(200); } } };

async function all() {
  const port = await freePort(), web = startWeb(port), site = `http://127.0.0.1:${port}`;
  try {
    await up(site);
    const codes = await Promise.all(['show', 'practice', 'film'].map((p) => new Promise((r) => spawn(process.execPath, [__filename, p], { stdio: 'inherit', env: { ...process.env, SITE: site, SHOTS: shots } }).on('exit', r))));
    process.exitCode = codes.some(Boolean) ? 1 : 0;
  } finally { web.kill(); }
}

async function one() {
  const ddp = []; let last = Buffer.alloc(0), buf = Buffer.alloc(12000);
  const udp = dgram.createSocket('udp4'); udp.on('message', (m) => { const off = m.readUInt32BE(4), len = m.readUInt16BE(8); m.copy(buf, off, 10); if (m[0] & 1) { last = Buffer.from(buf.subarray(0, off + len)); ddp.push(Date.now()); } });
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  const wled = http.createServer((_, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ name: 'FakeWLED', ver: '0.15.4', leds: { count: 450 } })); });
  await new Promise((r) => wled.listen(0, '127.0.0.1', r));
  const webPort = await freePort(), bridgePort = await freePort(), songPort = await freePort(), site = process.env.SITE || `http://127.0.0.1:${webPort}`;
  const kids = [
    spawn(path.join(root, 'tools/bridge/.venv/bin/python'), [path.join(root, 'tools/bridge/bridge.py')], { stdio: 'inherit', env: { ...process.env, GARAGE_TEST: '1', GARAGE_TEST_HTTP: String(wled.address().port), GARAGE_TEST_UDP: String(udp.address().port), GARAGE_CONFIG: '/nonexistent', GARAGE_SONG_PORT: String(songPort), GARAGE_BRIDGE_PORT: String(bridgePort), GARAGE_ORIGINS: site } }),
    ...(process.env.SITE ? [] : [startWeb(webPort)]),
  ];
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  try {
    await up(site); await up(`http://127.0.0.1:${bridgePort}/app/status`);
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), errors = [];
    page.setDefaultTimeout(10000); await page.addInitScript((p) => localStorage.setItem('garage-party:bridge-port', String(p)), bridgePort);
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('dialog', (d) => d.accept());
    await page.goto(site); await page.waitForSelector('canvas');
    ok((await page.title()) === 'New Year 2027 garage', 'the right page is open');
    if (part === 'show') {
    await sleep(2500);
    await page.screenshot({ path: shots + '/1-street.png' });
    await page.getByRole('button', { name: 'Look up' }).click(); await sleep(1200); await page.screenshot({ path: shots + '/2-lookup.png' });
    await page.getByRole('button', { name: 'Ceiling plan' }).click(); // keeps the software renderer from hogging the CPU

    await page.getByRole('button', { name: 'Music', exact: true }).click(); await page.getByRole('button', { name: 'Ceiling plan' }).click();
    await page.setInputFiles('[data-testid=add-songs]', { name: 'Click track.wav', mimeType: 'audio/wav', buffer: clickTrack() });
    await page.waitForSelector('text=125 bpm', { timeout: 15000 }); ok(true, 'song added and tempo found (125 bpm)');
    await page.getByRole('button', { name: 'Play', exact: true }).click(); await sleep(1500);
    const beat = await page.evaluate(async () => { const { engine } = await import('/src/sim/engine.ts'); return [engine.songTime(), engine.sound(performance.now()).beat]; });
    ok(beat[0] > 0.5 && Math.abs(beat[1] - beat[0] / 0.48) < 1.2, `lights follow the song (${beat[0].toFixed(2)} s, beat ${beat[1].toFixed(2)})`);
    await page.getByRole('button', { name: 'Pause' }).click();

    }
    const connect = async () => {
    await page.getByRole('button', { name: 'Connect', exact: true }).first().click(); await page.getByRole('button', { name: 'Ceiling plan' }).click();
    await page.waitForSelector('text=Running'); await page.getByLabel('Controller address').fill('127.0.0.1'); await page.locator('form button').click(); await page.waitForSelector('text=set up for 450 LEDs');
    await page.getByLabel('Send to the real lights').check(); await sleep(2500);
    };
    if (part !== 'practice') await connect();
    if (part === 'show') {
    const recent = ddp.filter((t) => t > Date.now() - 1000).length;
    ok(last.length === 1350, 'controller receives 450 LEDs per frame'); ok(recent >= 30, `steady live stream (${recent} frames a second)`); ok(last.some((v) => v > 20), 'frames carry light');
    await page.getByTestId('blackout').click(); await sleep(300); ok(last.every((v) => v === 0), 'blackout turns every LED off'); await page.getByTestId('blackout').click();

    await page.getByRole('button', { name: 'Show', exact: true }).click(); await page.getByTestId('rehearse').click(); await sleep(6500);
    ok((await page.getByTestId('scene').textContent()) === 'Countdown', 'rehearsal reaches the countdown'); await page.screenshot({ path: shots + '/3-countdown.png' });
    await sleep(9500); ok((await page.getByTestId('scene').textContent()) === 'Fireworks', 'midnight brings fireworks'); await page.screenshot({ path: shots + '/4-midnight.png' });
    await page.getByTestId('rehearse').click();

    }
    const scan = async () => { await page.getByRole('button', { name: 'Lights', exact: true }).click(); await page.getByTestId('open-scan').click(); };
    const markCorners = async () => {
      const pic = page.getByTestId('scan-picture'), b = await pic.boundingBox();
      for (const [x, y] of [[915, 45], [45, 45], [190, 490], [770, 490]]) await page.mouse.click(b.x + (x / 960) * b.width, b.y + (y / 540) * b.height);
    };
    const check = async (what, truth) => {
      const found = Number(/Found (\d+)/.exec(await page.getByTestId('scan-found').textContent())[1]);
      await markCorners(); await page.waitForSelector('[data-testid=scan-placed]'); await page.screenshot({ path: `${shots}/5-${what}.png` });
      await page.getByTestId('scan-save').click(); await sleep(300);
      const err = await page.evaluate((t) => { const m = JSON.parse(localStorage.getItem('garage-party:project')).mapped; return Object.entries(m).map(([k, p]) => { const [r, i] = k.split(':'); const g = (Number(r.slice(3)) - 1) * 150 + Number(i); return Math.hypot(p[0] - t[g][0], p[1] - t[g][1]); }); }, truth);
      err.sort((a, b) => a - b);
      ok(found > 380, `${what}: found ${found} of 450`); ok(err[Math.floor(err.length * 0.95)] < 0.3, `${what}: 95% within ${(err[Math.floor(err.length * 0.95)] * 12).toFixed(1)} inches, worst ${(err.at(-1) * 12).toFixed(1)}`);
    };
    const truth = await page.evaluate(async () => { const { practicePositions } = await import('/src/map/scan.ts'); const { useApp } = await import('/src/state/store.ts'); return practicePositions(useApp.getState().map); });
    if (part === 'practice') {
    await scan(); await page.getByText('Practice run').click(); await page.getByTestId('practice-scan').click(); await page.waitForSelector('[data-testid=scan-found]', { timeout: 30000 }); await check('practice scan', truth);
    await page.screenshot({ path: shots + '/6-plan-mapped.png' });

    }
    if (part === 'film') {
    // A "phone" films what the app is really sending: a small canvas redraws the LEDs from each frame.
    await page.evaluate(async () => { const { useApp } = await import('/src/state/store.ts'); useApp.getState().setMapped({}); });
    await scan(); await page.getByText('Film with a phone').click();
    await page.evaluate(async () => {
      const { engine } = await import('/src/sim/engine.ts'), { practicePositions } = await import('/src/map/scan.ts'), { useApp } = await import('/src/state/store.ts'), { apply, fitHomography } = await import('/src/map/homography.ts');
      const H = fitHomography([[0, 0], [30, 0], [30, 22], [0, 22]], [[915, 45], [45, 45], [190, 490], [770, 490]]), pts = practicePositions(useApp.getState().map).map((p) => apply(H, p));
      const c = document.createElement('canvas'); c.width = 960; c.height = 540; const x = c.getContext('2d');
      window.__t = setInterval(() => { x.fillStyle = '#101010'; x.fillRect(0, 0, 960, 540); pts.forEach((p, i) => { const v = Math.min(255, engine.frame[i * 3] * 3); if (v) { x.fillStyle = `rgb(${v},${v},${v})`; x.beginPath(); x.arc(p[0], p[1], 2.2, 0, 7); x.fill(); } }); }, 33);
      const r = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm', videoBitsPerSecond: 12e6 }), parts = []; r.ondataavailable = (e) => parts.push(e.data); window.__film = new Promise((res) => { r.onstop = () => res(new Blob(parts, { type: 'video/webm' })); }); window.__rec = r; r.start();
    });
    await sleep(1700); await page.getByRole('dialog').getByRole('button', { name: 'Play', exact: true }).click(); await sleep(16500);
    const film = await page.evaluate(async () => { window.__rec.stop(); clearInterval(window.__t); const b = new Uint8Array(await (await window.__film).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); });
    await page.setInputFiles('input[accept="video/*"]', { name: 'film.webm', mimeType: 'video/webm', buffer: Buffer.from(film, 'base64') });
    await page.waitForSelector('[data-testid=scan-found], [role=dialog] [role=alert]', { timeout: 90000 });
    const alert = page.locator('[role=dialog] [role=alert]'); if (await alert.count()) throw new Error('film: ' + (await alert.textContent()));
    await check('phone film', truth);

    }
    if (part === 'show') {
    await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Show', exact: true }).click(); await sleep(1500); await page.screenshot({ path: shots + '/7-phone.png' });
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone screen');
    }
    ok(!errors.length, 'no page errors ' + errors.join(' | '));
    console.log('screenshots in ' + shots);
  } finally { await browser.close(); kids.forEach((k) => k.kill()); udp.close(); wled.close(); }
}
(part ? one() : all()).catch((e) => { console.error(e.message); process.exit(1); });
