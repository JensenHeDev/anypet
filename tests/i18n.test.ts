import test from 'node:test';
import assert from 'node:assert/strict';
import { formatText, isAppLanguage, languageForLocale, translateText } from '../src/shared/i18n';

test('language values are restricted to the supported locales', () => {
  assert.equal(isAppLanguage('zh-CN'), true);
  assert.equal(isAppLanguage('en-US'), true);
  assert.equal(isAppLanguage('en'), false);
  assert.equal(isAppLanguage(undefined), false);
});

test('English translation keeps Chinese copy unchanged and handles dynamic UI text', () => {
  assert.equal(translateText('衣柜', 'zh-CN'), '衣柜');
  assert.equal(translateText('衣柜', 'en-US'), 'Wardrobe');
  assert.equal(translateText('共 2 只宠物 · 桌面活跃 1 只', 'en-US'), 'Total 2 pets · 1 active on desktop');
  assert.equal(translateText('已投放 3 只', 'en-US'), 'Deployed 3');
  assert.equal(translateText('第 2/4 轮 · 休息', 'en-US'), 'Round 2/4 · Break');
});

test('user-authored text is not translated unless it is product copy', () => {
  assert.equal(translateText('Mochi says hello', 'en-US'), 'Mochi says hello');
  assert.equal(translateText('今天要完成 API 设计', 'en-US'), '今天要完成 API 设计');
});

test('first run uses English only for English locales', () => {
  for (const locale of ['en', 'en-US', 'en_GB', 'EN-CA']) assert.equal(languageForLocale(locale), 'en-US');
  for (const locale of ['', 'zh-CN', 'zh-TW', 'fr', 'unknown']) assert.equal(languageForLocale(locale), 'zh-CN');
});

test('product templates preserve user data even on exact matches or placeholder-like input', () => {
  for (const name of ['衣柜', '设置', '选择任意内容', '{0}$&{1}', '  🐾  ']) {
    assert.equal(formatText('en-US', '为{0}补主图', name), 'Repair the main image for ' + name);
    assert.equal(formatText('zh-CN', '为{0}补主图', name), '为' + name + '补主图');
  }
  assert.equal(translateText('选择任意内容', 'en-US'), '选择任意内容');
  assert.equal(translateText('constructor', 'en-US'), 'constructor');
  assert.equal(translateText('  ', 'en-US'), '  ');
  assert.equal(translateText('主图超过单张 16 MiB 上限。', 'en-US'), 'Main image exceeds the 16 MiB image limit.');
  assert.equal(translateText('AI 服务请求失败 (500)', 'en-US'), 'AI request failed (500)');
});
