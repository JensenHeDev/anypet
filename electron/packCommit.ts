import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { PetProfile } from '../src/shared/types';
import { assetName, decodeImageDataUrl, managedImage } from './petImages';
import { cleanInterruptedWrites, entry, readRegular, StoreError, writeVerified } from './storeFiles';
import { isRecord, previousName, type WardrobeIndex } from './wardrobe';

const marker = (dir: string) => path.join(dir, 'pending-pack.json');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const fingerprint = (index: WardrobeIndex) => digest(json(index));

// Record only locally generated names and fingerprints. state.json is the
// commit point. A crash before its rename must not leave an orphaned photo
// or a growth record for a pet that never reached the wardrobe.
export function prepareImport(dir: string, index: WardrobeIndex, pet: PetProfile, previous?: Buffer) {
  const file = marker(dir);
  if (entry(file)) throw new StoreError('changed');
  const images = path.join(dir, 'pets');
  const existing = entry(images);
  if (existing && !existing.isDirectory()) throw new StoreError('io');
  const assets: string[] = [];
  for (const url of new Set([pet.imageDataUrl, ...Object.values(pet.poses ?? {}), pet.originalImageDataUrl])) {
    if (!url) continue;
    const { bytes, ext } = decodeImageDataUrl(url);
    const name = assetName(bytes, ext);
    const target = path.join(images, name);
    const stat = entry(target);
    if (!stat) assets.push(name);
    else if (stat.size !== bytes.length || !readRegular(target).equals(bytes)) throw new StoreError('invalid-image');
  }
  // Leave any batched interactions with existing pets on their usual timer.
  // This publication changes only the new ID in the verified disk document.
  const growth = pet.progress ? json({
    ...(previous && JSON.parse(new TextDecoder().decode(previous))), [pet.id]: pet.progress,
  }) : undefined;
  const intent = {
    version: 1, id: pet.id, index: fingerprint(index), assets, newDirectory: !existing,
    ...(growth && { after: digest(growth), before: previous ? digest(previous) : null }),
  };
  const save = (snapshot?: string) => writeVerified(file, json({ ...intent, snapshot }), bytes => JSON.parse(bytes.toString()));
  save();
  return { growth, beforeSnapshot: save, finish: () => fs.unlinkSync(file) };
}

export function finishImport(dir: string, index: WardrobeIndex, previous?: Buffer) {
  const file = marker(dir);
  if (!entry(file)) return;
  const intent: unknown = JSON.parse(readRegular(file).toString());
  if (!isRecord(intent) || intent.version !== 1 || typeof intent.id !== 'string' ||
      !/^pet-pack-[0-9a-f-]{36}$/.test(intent.id) || !Array.isArray(intent.assets) ||
      intent.assets.some(name => typeof name !== 'string' || !managedImage.test(name)) ||
      (intent.snapshot !== undefined && (typeof intent.snapshot !== 'string' || !previousName.test(intent.snapshot)))) {
    throw new StoreError('changed');
  }
  if (index.pets.some(p => p.id === intent.id)) {
    fs.unlinkSync(file);
    return;
  }
  if (fingerprint(index) !== intent.index) throw new StoreError('changed');
  // Reclaim a half-written state file and our new assets before attempting
  // to restore growth on a nearly full disk. Existing shared files are never
  // candidates. Do not run general snapshot rotation on a failed save.
  cleanInterruptedWrites(dir);
  const images = path.join(dir, 'pets');
  const stat = entry(images);
  if (stat) {
    if (!stat.isDirectory()) throw new StoreError('io');
    cleanInterruptedWrites(images);
    for (const name of intent.assets) {
      const target = path.join(images, name);
      if (entry(target) && assetName(readRegular(target), path.extname(name).slice(1)) === name) fs.unlinkSync(target);
    }
    if (intent.newDirectory === true && !fs.readdirSync(images).length) fs.rmdirSync(images);
  }
  if (intent.snapshot) {
    const target = path.join(dir, intent.snapshot);
    if (entry(target) && 'previous-' + digest(readRegular(target)) + '.json' === intent.snapshot) fs.unlinkSync(target);
  }
  if (intent.after) {
    const target = path.join(dir, 'progress.json');
    const bytes = entry(target) ? readRegular(target) : undefined;
    if (bytes && digest(bytes) === intent.after) {
      const records = JSON.parse(bytes.toString());
      if (!isRecord(records) || !Object.hasOwn(records, intent.id)) throw new StoreError('changed');
      delete records[intent.id];
      if (intent.before === null && !Object.keys(records).length) fs.unlinkSync(target);
      else {
        const restored = previous && digest(previous) === intent.before ? previous : json(records);
        writeVerified(target, restored, data => JSON.parse(data.toString()));
      }
    }
  }
  fs.unlinkSync(file);
}
