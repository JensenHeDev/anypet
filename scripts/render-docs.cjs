// Run after npm run icon:gen with Electron. Only the four bilingual graphics are regenerated.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const assets = path.join(root, 'docs', 'assets');
const version = require('../package.json').version;
const scratch = fs.mkdtempSync(path.join(root, 'build', 'anypet-docs-'));
app.setPath('appData', scratch);
app.setPath('sessionData', scratch);
app.setPath('userData', scratch);
app.disableHardwareAcceleration();

async function paint({ version, images, en, poster }, drawToy) {
  const [art, icon, profile, menu] = await Promise.all(images.map(async src => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }));
  const canvas = document.createElement('canvas');
  const scale = poster ? 1.5 : 1;
  canvas.width = 1280 * scale;
  canvas.height = (poster ? 3050 : 640) * scale;
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.imageSmoothingQuality = 'high';
  const t = (zh, english) => en ? english : zh;
  const white = '#f6faff', cyan = '#64edee', orange = '#ffac72', soft = '#bfd1e3';
  function text(str, x, y, size, max, color = white, weight = 600, font = 'Segoe UI') {
    c.font = weight + ' ' + size + 'px "' + font + '", "Microsoft YaHei", sans-serif';
    const w = c.measureText(str).width;
    if (w > max + 1) throw Error('Text exceeds column by ' + Math.ceil(w - max) + 'px: ' + str);
    c.fillStyle = color;
    c.fillText(str, x, y);
  }
  function fill(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function toy(kind, x, y, width) {
    const item = { kind, x, y, width, height: kind === 'box' ? width * 0.84 : width, rotation: -0.28 };
    drawToy(c, item, true);
    drawToy(c, item, false);
  }
  function screenshot(img, x, y, w, maxHeight) {
    const available = w;
    w = Math.min(w, maxHeight * img.width / img.height);
    x += (available - w) / 2;
    const h = w * img.height / img.width;
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, h, 17);
    c.clip();
    c.drawImage(img, x, y, w, h);
    c.restore();
    c.strokeStyle = '#375065';
    c.stroke();
  }
  fill(0, 0, 1280, canvas.height / scale, '#061221');
  c.drawImage(art, 171, 0, 1147, 640);
  const shade = c.createLinearGradient(170, 0, 709, 0);
  shade.addColorStop(0, '#061221');
  shade.addColorStop(0.53, '#061221f9');
  shade.addColorStop(0.71, '#061221ce');
  shade.addColorStop(1, '#06122100');
  fill(170, 0, 540, 640, shade);
  c.drawImage(icon, 56, 44, 67, 67);
  text('AnyPet  v' + version + t('  ·  源码版', '  ·  Source build'), 139, 76, 23, 350);
  text('WINDOWS 10 / 11   ·   x64', 139, 100, 15, 350, soft, 600, 'Consolas');
  text(t('万物桌宠', 'AnyPet'), 57, 242, en ? 98 : 80, 535, white, 800);
  text(t('把照片变成 2.5D 果冻桌宠', 'Turn a photo into a 2.5D pet'), 62, 304, en ? 35 : 39, 525, cyan, 700);
  text(t('让桌宠陪你专注，休息时提醒你。', 'Let your pet remind you to take a break.'), 64, 373, 26, 510, white);
  text(t('在设置中切换简体中文与英文。', 'Choose English or Simplified Chinese.'), 64, 413, 25, 520, soft, 400);
  ['ball', 'food', 'box'].forEach((kind, i) => toy(kind, 95 + 91 * i, 488, 60));
  text('github.com/JensenHeDev/anypet', 64, 588, 18, 450, soft, 500, 'Consolas');
  if (!poster) return canvas.toDataURL('image/png');

  function section(y, label, title) {
    fill(64, y, 1152, 1, '#2e485e');
    fill(64, y, 54, 4, cyan);
    text(label, 64, y + 52, 19, 620, cyan, 700, 'Consolas');
    text(title, 62, y + 115, 43, 1150, white, 700);
  }
  function paragraph(x, y, title, lines, width = 564) {
    text(title, x, y, 28, width, orange, 700);
    lines.forEach((line, i) => text(line, x, y + 40 + i * 33, 22, width, soft, 400));
  }
  section(640, '01  /  PROFILE', t('它会记得你们玩过什么', 'Look back at a week of play'));
  screenshot(profile, 64, 800, 507, 540);
  paragraph(628, 839, t('从「衣柜」打开「性格与档案」', 'Wardrobe → Personality & profile'), t([
    '开启「记录近期互动」，就能回看最近七天。',
    '接住才算一次。点「再玩一次」继续玩。'
  ], [
    'Turn on Record recent activity for a week of play.',
    'Only catches count. Choose Play again for more.'
  ]));
  paragraph(628, 1001, t('想让它主动问你吗？', 'Want an invitation?'), t([
    '再开启「主动邀玩」，它会提起昨天玩过的玩具。',
    '所有宠物每天合计最多问一次，8 秒不答就收起。'
  ], [
    'Choose Invite me to play for a game from yesterday.',
    'One invite a day across all pets. It lasts 8 seconds.'
  ]));
  paragraph(628, 1163, t('亲密度从初次见面到心有灵犀', 'Build a bond at your own pace'), t([
    '每天首次互动额外加 3 点。每种互动每 30 秒',
    '可得 1 点。离开几天也不会扣分，分身不计分。'
  ], [
    'Earn 3 extra points on the first interaction each day.',
    'Each activity earns 1 point per 30 seconds. No decay.'
  ]));
  const points = [0, 15, 35, 65, 100];
  fill(643, 1310, 512, 2, '#416076');
  points.forEach((p, i) => {
    const x = 643 + i * 128;
    c.beginPath();
    c.arc(x, 1311, 6, 0, Math.PI * 2);
    c.fillStyle = cyan;
    c.fill();
    c.textAlign = 'center';
    text(String(p), x, 1293, 20, 72, cyan, 700, 'Consolas');
    c.textAlign = 'left';
  });

  section(1370, '02  /  PLAY', t('右键桌宠，选一件玩具', 'Right-click your pet to play'));
  screenshot(menu, 870, 1515, 346, 575);
  const toys = t([
    ['弹力球', '等它把球传回来，点一下再扔。拖动松手可以瞄准。'],
    ['小零食', '把零食拖到它面前。它会追上去，吃完开心地跳起来。'],
    ['纸箱', '等它钻进纸箱，点一下箱子，它就会跳出来。']
  ], [
    ['Bouncy ball', 'Click the returned ball to throw again, or drag and release to aim.'],
    ['Snack', 'Move the snack closer. Your pet chases it and hops after eating.'],
    ['Cardboard box', 'Wait for your pet to hide, then click the box to coax it out.']
  ]);
  toys.forEach(([title, line], i) => {
    const y = 1551 + 115 * i;
    toy(['ball', 'food', 'box'][i], 102, y + 13, 68);
    paragraph(168, y, title, [line], 682);
  });
  paragraph(64, 1906, t('双宠接球', 'Play catch with a partner'), t([
    '右键收起玩具，再右键空闲主宠，点「双宠接球」选伙伴。',
    '接到回传才算一局。第 3 局结束时，两只会一起庆祝。',
    '点球或拖走任意一只可以中止。'
  ], [
    'Put toys away. Right-click an idle pet and choose Two-pet catch.',
    'Pick a partner. The pair celebrates after three round trips.',
    'Click the ball or drag either pet to stop.'
  ]), 752);

  section(2140, '03  /  STUDIO', t('从一张照片到桌面伙伴', 'From your camera roll to the desktop'));
  paragraph(64, 2317, t('用照片做桌宠', 'Create a pet'), t([
    '智能抠图首次需下载模型，纯色秒抠可离线用。',
    '在线重绘前请核对图片和接收方，可能收费。'
  ], [
    'Local AI cutout downloads its model on first use.',
    'Check the image and provider. Redraw may cost extra.'
  ]));
  paragraph(664, 2317, t('给四姿态桌宠换张睡姿图', 'Replace the sleeping pose'), t([
    '选中「睡觉」，点「替换此姿态」导入透明 PNG。',
    '打开「姿态对齐」，把脚底调到待机图的高度。'
  ], [
    'Pick Sleep → Replace this pose. Load a transparent PNG.',
    'Use Pose alignment to line up the feet with Idle.'
  ]), 550);
  paragraph(64, 2465, t('让桌宠待在指定区域', 'Choose a play area'), t([
    '右键打开「活动区域」，选靠底栏或自己画框。',
    '贴地时沿下边缘走，追球也不会跑出框。'
  ], [
    'Right-click and open Play area. Pick a bottom strip',
    'or draw a box. Even a game of fetch stays inside.'
  ]));
  paragraph(664, 2465, t('留到下次再修', 'Come back to a draft'), t([
    '离开前点「保存草稿」，下次从「草稿箱」打开。',
    '点「保存修改并同步到桌面」才会更新原宠。'
  ], [
    'Choose Save draft. Reopen it from Drafts later.',
    'Apply edits with Save changes and sync to desktop.'
  ]), 550);
  section(2600, '04  /  DESKTOP', t('按 Ctrl + Alt + H 收纳或恢复全体', 'Stow or restore all pets with Ctrl + Alt + H'));
  paragraph(64, 2776, t('在「提醒」里开始番茄钟', 'Start a Pomodoro in Reminders'), t([
    '每轮专注 25 分钟，轮间休息 5 分钟。',
    '时间和轮数都能改，托盘里可以提前结束。'
  ], [
    'Set focus minutes, breaks and rounds.',
    'End the timer early from the tray.'
  ]));
  paragraph(664, 2776, t('从托盘选屏和召回', 'Pin pets to a screen'), t([
    '拔掉固定屏，桌宠会暂回主屏。想重新排队，',
    '把指针移到目标屏，选「召回到当前屏」。'
  ], [
    'Unplug it and pets return to your main screen.',
    'Use Recall to current display to regroup your pets.'
  ]), 550);
  fill(64, 2935, 1152, 1, '#2e485e');
  text('AnyPet  v' + version + '   /   Windows x64', 64, 2997, 21, 501, cyan, 700, 'Consolas');
  c.textAlign = 'right';
  text(t('MIT 许可  ·  © 2026 JensenHeDev', 'MIT License  ·  © 2026 JensenHeDev'), 1216, 2997, 20, 635, soft, 400);
  return canvas.toDataURL('image/jpeg', 0.95);
}

async function main() {
  const source = name => 'data:image/' + (name.endsWith('png') ? 'png' : 'jpeg') +
    ';base64,' + fs.readFileSync(path.join(assets, name)).toString('base64');
  const artwork = ['anypet-hero-banner.jpg', '../../build/icon.png'].map(source);
  const toyScript = buildSync({ entryPoints: [path.join(root, 'src/stage/drawToy.ts')], bundle: true,
    format: 'iife', globalName: 'toys', write: false }).outputFiles[0].text;
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, offscreen: true } });
  await win.loadURL('about:blank');
  await win.webContents.executeJavaScript(toyScript);
  const files = [];
  for (const poster of [false, true]) for (const en of [false, true]) {
    const images = [...artwork];
    if (poster) {
      const suffix = en ? '-en.png' : '.png';
      for (const view of ['profile', 'play']) images.push(source('v' + version + '-' + view + suffix));
    }
    const args = JSON.stringify({ version, images, en, poster });
    const data = await win.webContents.executeJavaScript('(' + paint + ')(' + args + ', toys.drawToy)');
    const name = (poster ? 'anypet-promo-poster' : 'anypet-social-preview') +
      (en ? '-en' : '') + (poster ? '.jpg' : '.png');
    files.push([name, Buffer.from(data.split(',')[1], 'base64')]);
  }
  for (const [name, data] of files) {
    fs.writeFileSync(path.join(assets, name), data);
    console.log('Rendered', name, version);
  }
}
app.whenReady().then(main).then(() => app.exit(0), err => { console.error(err); app.exit(1); });
