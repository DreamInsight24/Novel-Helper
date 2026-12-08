// Cover cropper geometry: the 3:4 frame is always fully covered by the photo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({ i18n: { t: key => key }, window: { addEventListener() {} } });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/core.js'), 'utf8'), context);
const run = code => vm.runInContext(code, context);

const stage = run('COVER_CROP_SIZE');
assert.deepEqual(JSON.parse(JSON.stringify(stage)), { width: 252, height: 336 });
assert.ok(run('COVER_CROP_MAX_ZOOM') >= 3);

const fit = (natural, zoom, dx, dy) => JSON.parse(run(
  `JSON.stringify(coverCropFit(${JSON.stringify(natural)}, ${JSON.stringify(stage)}, ${zoom}, ${dx}, ${dy}))`));

const covers = (g, natural) => {
  assert.ok(g.x <= 1e-6 && g.y <= 1e-6, 'image starts at or before the frame origin');
  assert.ok(g.x + g.width >= stage.width - 1e-6, 'image covers the right edge');
  assert.ok(g.y + g.height >= stage.height - 1e-6, 'image covers the bottom edge');
  assert.ok(g.source.x >= -1e-6 && g.source.y >= -1e-6, 'source rect starts inside the image');
  assert.ok(g.source.x + g.source.width <= natural.width + 1e-6, 'source rect ends inside the image');
  assert.ok(g.source.y + g.source.height <= natural.height + 1e-6, 'source rect ends inside the image');
  assert.ok(Math.abs(g.source.width / g.source.height - 3 / 4) < 1e-6, 'crop keeps the 3:4 aspect ratio');
};

for (const natural of [
  { width: 400, height: 400 }, { width: 4000, height: 1000 }, { width: 1000, height: 4000 },
  { width: 3, height: 4000 }, { width: 1200, height: 900 }
]) {
  for (const zoom of [1, 1.4, 2, 4, 9]) {
    for (const [dx, dy] of [[0, 0], [9999, 0], [-9999, 0], [0, 9999], [0, -9999], [40, -30]]) {
      const g = fit(natural, zoom, dx, dy);
      covers(g, natural);
      assert.ok(g.zoom >= 1 && g.zoom <= run('COVER_CROP_MAX_ZOOM'), 'zoom stays in range');
    }
  }
}

// zoom = 1 shows the centered cover crop: no black bars, image fills the frame.
const square = fit({ width: 400, height: 400 }, 1, 0, 0);
assert.equal(square.zoom, 1);
assert.equal(square.source.height, 400);
assert.equal(square.source.width, 300);
assert.equal(square.source.x, 50);
assert.equal(square.source.y, 0);

// Zooming in halves the visible source area around the same center.
const zoomed = fit({ width: 400, height: 400 }, 2, 0, 0);
assert.equal(zoomed.source.width, 150);
assert.equal(zoomed.source.height, 200);
assert.equal(zoomed.source.x, 125);
assert.equal(zoomed.source.y, 100);

// Panning clamps at the image edges instead of exposing blank space.
const panned = fit({ width: 400, height: 400 }, 1, 9999, 0);
assert.equal(panned.x, 0);
assert.equal(panned.source.x, 0);
assert.equal(panned.dx, 42);

// ── 人物肖像：同一套取景几何，3:4，框小一点、输出小一点 ──────────────
const portraitStage = JSON.parse(run('JSON.stringify(PORTRAIT_CROP_SIZE)'));
const portraitOutput = JSON.parse(run('JSON.stringify(PORTRAIT_CROP_OUTPUT)'));
assert.ok(portraitStage.width < stage.width, 'the portrait frame is smaller than the cover frame');
assert.ok(Math.abs(portraitStage.width / portraitStage.height - 3 / 4) < 1e-6,
  'the portrait frame is 3:4 as well (the profile previews are 3 / 4)');
assert.ok(Math.abs(portraitOutput.width / portraitOutput.height - 3 / 4) < 1e-6,
  'and the portrait output keeps the same ratio');
const portraitFit = (natural, zoom, dx, dy) => JSON.parse(run(
  `JSON.stringify(coverCropFit(${JSON.stringify(natural)}, ${JSON.stringify(portraitStage)}, ${zoom}, ${dx}, ${dy}))`));
for (const natural of [{ width: 400, height: 400 }, { width: 4000, height: 1000 }, { width: 1000, height: 4000 }]) {
  for (const zoom of [1, 2, 4]) {
    const g = portraitFit(natural, zoom, 60, -40);
    assert.ok(g.x <= 1e-6 && g.y <= 1e-6, 'portrait: image starts at or before the frame origin');
    assert.ok(g.x + g.width >= portraitStage.width - 1e-6, 'portrait: image covers the right edge');
    assert.ok(g.y + g.height >= portraitStage.height - 1e-6, 'portrait: image covers the bottom edge');
    assert.ok(Math.abs(g.source.width / g.source.height - 3 / 4) < 1e-6, 'portrait: crop keeps 3:4');
  }
}

// 取景框与输出尺寸都从参数来，肖像走自己的那一组，封面不受影响。
const coreSource = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/core.js'), 'utf8');
assert.match(coreSource, /function cropImage\(file, options\)[\s\S]{0,400}?const stageSize = opts\.stage \|\| COVER_CROP_SIZE/,
  'the cropper is parameterised by stage / output size');
assert.match(coreSource, /function cropPortraitImage\(file\) \{\s*\n\s*return cropImage\(file, \{[\s\S]{0,400}?stage: PORTRAIT_CROP_SIZE, output: PORTRAIT_CROP_OUTPUT/,
  'portraits reuse the same cropper with their own frame and output');
assert.match(coreSource, /style: 'width: ' \+ stageSize\.width \+ 'px; height: ' \+ stageSize\.height \+ 'px'/,
  'the stage element takes its size from the options (the CSS default is the cover frame)');

// 人物肖像选图后必须先取景再上传：直接读原图上传就退回「不能调整」的老样子。
const recordsSource = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/records.js'), 'utf8');
assert.match(recordsSource, /const dataUrl = await cropPortraitImage\(picked\);[\s\S]{0,400}?api\('\/api\/media\/upload'/,
  'the portrait is framed before it is uploaded');
assert.match(recordsSource, /if \(!dataUrl\) \{ hint\.textContent = profile\[key\]/,
  'cancelling the frame keeps the previous image');
assert.ok(!/readImageDataUrl/.test(recordsSource), 'the raw-file shortcut is gone');

console.log('PASS: cover crop always fills the 3:4 frame, keeps its aspect, clamps pan/zoom and maps the source rect');
console.log('PASS: portraits use the same cropper (3:4, smaller frame) before uploading');
