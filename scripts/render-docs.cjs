// Run after npm run icon:gen with Electron. Only the four bilingual graphics are regenerated.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const assets = path.join(root, 'docs', 'assets');
const version = require('../package.json').version;
const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'anypet-docs-'));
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
  function screenshot(img, x, y, w) {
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
  text('AnyPet  v' + version, 139, 76, 23, 350);
  text('WINDOWS 10 / 11   ·   x64', 139, 100, 15, 350, soft, 600, 'Consolas');
  text(t('万物桌宠', 'AnyPet'), 57, 242, en ? 98 : 80, 535, white, 800);
  text(t('把照片变成 2.5D 果冻桌宠', 'Turn a photo into a 2.5D pet'), 62, 304, en ? 35 : 39, 525, cyan, 700);
  text(t('六种性格，五级亲密度。', 'Six personalities. Five bond levels.'), 64, 373, 26, 510, white);
  text(t('右键桌宠，陪它接球、吃零食或躲猫猫。', 'Right-click your pet to pick a toy.'), 64, 413, 25, 520, soft, 400);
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
  section(640, '01  /  PROFILE', t('它会记得你们玩过什么', 'A personality for every pet'));
  screenshot(profile, 64, 800, 507);
  paragraph(628, 839, t('从「衣柜」打开「性格与档案」', 'Open 衣柜 → 性格与档案'), t([
    '黏人、傲娇、调皮、胆小、慵懒、好奇，任选一种。',
    '旧宠物按活泼度获得初始性格，之后可单独更换。'
  ], [
    'Choose clingy, proud, playful, timid, lazy or curious.',
    'You can change personality and activity separately.'
  ]));
  paragraph(628, 1001, t('写几句它才会说的话', 'Give your pet a voice'), t([
    '每行一句，最多 10 句，每句不超过 60 字。',
    '戳戳、抚摸、抱抱时，它会穿插说出这些台词。'
  ], [
    'Write up to 10 lines of 60 characters each.',
    'Your pet mixes them into greetings, pats and hugs.'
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
  screenshot(menu, 870, 1515, 346);
  const toys = t([
    ['弹力球', '等它把球传回来，点一下再扔。拖动松手可以瞄准。'],
    ['小零食', '把零食拖到它面前。它会追上去，吃完开心地跳起来。'],
    ['纸箱', '等它钻进纸箱，点一下箱子，它就会跳出来。']
  ], [
    ['Fetch  /  弹力球', 'Click the returned ball to throw again, or drag and release to aim.'],
    ['Snack  /  小零食', 'Move the snack closer. Your pet chases it and hops after eating.'],
    ['Hide-and-seek  /  纸箱', 'Wait for your pet to hide, then click the box to coax it out.']
  ]);
  toys.forEach(([title, line], i) => {
    const y = 1551 + 115 * i;
    toy(['ball', 'food', 'box'][i], 102, y + 13, 68);
    paragraph(168, y, title, [line], 682);
  });
  paragraph(64, 1906, t('抱抱、连跳和连锁碰撞', 'Hugs, hops and chain collisions'), t([
    '双击连跳，按住约 0.6 秒抱抱。把桌宠用力抛向伙伴，',
    '还能撞到第三只。右键玩具可收起，换玩具也会收起旧的。'
  ], [
    'Double-click for two hops or hold for 0.6 seconds for a hug.',
    'Toss a pet into a group to start a chain reaction.',
    'Right-click a toy to put it away. Only one toy is active at a time.'
  ]), 752);

  section(2140, '03  /  STUDIO', t('从一张照片到桌面伙伴', 'From your camera roll to the desktop'));
  paragraph(64, 2317, t('用照片做桌宠', 'Create a pet'), t([
    '粘贴照片后在本机抠图，首次使用需下载模型。',
    '转卡通会把原照发送给你选择的在线服务。'
  ], [
    'Local AI cutout downloads its model on first use.',
    'Cartoon generation sends a photo to your provider.'
  ]));
  paragraph(664, 2317, t('做成贴纸或四姿态精灵图', 'Make a sticker or four poses'), t([
    '选贴纸、黏土、日漫或像素风格。静物也能加上',
    '跟随光标的眼睛。拖动预览里的眼睛调整位置。'
  ], [
    'Try sticker, clay, anime or pixel art. Place animated',
    'eyes on a mug and watch them follow the cursor.'
  ]), 550);
  paragraph(64, 2465, t('切换漫游方式', 'Pick a movement mode'), t([
    '全屏漫游或沿底栏走动。24 条带果冻形变让',
    '桌宠随拖拽拉伸、落地回弹。快速摇晃会晕。'
  ], [
    'Roam freely or walk along the taskbar. Drag to',
    'stretch, release to bounce or shake for dizzy eyes.'
  ]));
  paragraph(664, 2465, t('让伙伴们一起玩', 'Put two pets together'), t([
    '桌宠会跟随、贴贴、同步跳跃，偶尔互相偷袭。',
    '右键可分别关闭自动打闹、主动问候和碰撞。'
  ], [
    'Pets follow, cuddle, jump together and play pranks.',
    'Turn off social play, greetings or collisions separately.'
  ]), 550);
  section(2600, '04  /  DESKTOP', t('忙的时候，按 Ctrl + Alt + H', 'Busy? Press Ctrl + Alt + H'));
  paragraph(64, 2776, t('一键收纳与提醒', 'Focus and reminders'), t([
    '按一次收纳，再按一次恢复。开启防误触后，',
    '鼠标会穿透桌宠。顶栏可设定点或间隔提醒。'
  ], [
    'Press again to restore your pets. Enable click-through',
    'to work, or schedule daily and interval reminders.'
  ]));
  paragraph(664, 2776, t('衣柜分享与版本更新', 'Sharing and updates'), t([
    '原照、台词和成长记录分别勾选才会导出。',
    '点击顶栏版本号检查更新，确认后开始安装。'
  ], [
    'Originals, dialogue and progress are opt-in on export.',
    'Click the version to check for updates and install.'
  ]), 550);
  fill(64, 2935, 1152, 1, '#2e485e');
  text('AnyPet  v' + version + '   /   Windows x64', 64, 2997, 21, 501, cyan, 700, 'Consolas');
  c.textAlign = 'right';
  text(t('个人非商用  ·  保留所有权利', 'Personal non-commercial use  ·  All rights reserved'), 1216, 2997, 20, 635, soft, 400);
  return canvas.toDataURL('image/jpeg', 0.95);
}

async function main() {
  const images = ['../../build/icon.png', 'v' + version + '-profile.png', 'v' + version + '-play.png'];
  images.unshift('anypet-hero-banner.jpg');
  const sources = images.map(name => 'data:image/' + (name.endsWith('png') ? 'png' : 'jpeg') +
    ';base64,' + fs.readFileSync(path.join(assets, name)).toString('base64'));
  const toyScript = buildSync({ entryPoints: [path.join(root, 'src/stage/drawToy.ts')], bundle: true,
    format: 'iife', globalName: 'toys', write: false }).outputFiles[0].text;
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, offscreen: true } });
  await win.loadURL('about:blank');
  await win.webContents.executeJavaScript(toyScript);
  const files = [];
  for (const poster of [false, true]) for (const en of [false, true]) {
    const args = JSON.stringify({ version, images: sources, en, poster });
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
