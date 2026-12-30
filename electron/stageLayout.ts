import path from 'node:path';
import type { Display, Rectangle } from 'electron';
import { parseArea, workArea, type StageArea, type StagePosition } from '../src/shared/stageLayout';
import type { PetProfile } from '../src/shared/types';
import { entry, readRegular, writeVerified } from './storeFiles';

type ScreenArea = Pick<Display, 'id' | 'bounds' | 'workArea'>;
type Choice = { displayId: number; pinned: boolean };

// Electron screen rectangles and BrowserWindow bounds are already in DIP.
// In particular, multiplying a negative origin by scaleFactor moves it off-screen.
export function stageBounds({ workArea, bounds }: ScreenArea): Rectangle {
  const full = workArea.width === bounds.width && workArea.height === bounds.height;
  // Leave a DIP for DWM when the taskbar is auto-hidden.
  return { ...workArea, height: Math.max(1, workArea.height - (full ? 1 : 0)) };
}

export function chooseDisplay<T extends ScreenArea>(
  displays: T[], primary: T, preferredId: number | undefined
): T | undefined {
  const usable = (d: T) => d.workArea.width > 0 && d.workArea.height > 0 &&
    [d.workArea.x, d.workArea.y, d.workArea.width, d.workArea.height].every(Number.isFinite);
  return displays.find(d => d.id === preferredId && usable(d)) ??
    (usable(primary) ? primary : displays.find(usable));
}

function validPosition(value: unknown): value is StagePosition {
  const p = value as StagePosition;
  return !!p && typeof p.id === 'string' && !!p.id.trim() &&
    [p.x, p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

function parseLayout(bytes: Buffer): Choice & { positions: StagePosition[]; area?: StageArea } {
  const data = JSON.parse(bytes.toString('utf8'));
  if (data?.schemaVersion !== 1 || !Number.isSafeInteger(data.displayId) || typeof data.pinned !== 'boolean' ||
      (data.area !== undefined && !parseArea(data.area)) ||
      !Array.isArray(data.positions) || !data.positions.every(validPosition) ||
      new Set(data.positions.map((p: StagePosition) => p.id)).size !== data.positions.length) {
    throw new Error('Invalid stage layout');
  }
  return data;
}

// Machine-local preferences are independent of wardrobe snapshots and exports.
// An unavailable layout must never block access to the pets or the tray.
export class StageLayout {
  private readonly file: string;
  private original?: Buffer;
  private positions = new Map<string, StagePosition>();
  private blocked = false;
  private dirty = false;
  private activity: StageArea = workArea;
  choice?: Choice;

  constructor(directory: string) {
    this.file = path.join(directory, 'stage-layout.json');
    try {
      if (!entry(this.file)) return;
      this.original = readRegular(this.file);
      const data = parseLayout(this.original);
      this.choice = { displayId: data.displayId, pinned: data.pinned };
      this.activity = parseArea(data.area) ?? workArea;
      for (const { id, x, y } of data.positions) this.positions.set(id, { id, x, y });
    } catch {
      // Preserve malformed and newer files verbatim.
      this.blocked = true;
    }
  }

  get unsaved() { return this.blocked || this.dirty; }
  get area() { return this.activity; }

  setArea(value: unknown): boolean {
    const area = parseArea(value);
    if (!area) return false;
    if (JSON.stringify(area) !== JSON.stringify(this.activity)) {
      this.activity = area;
      this.dirty = true;
    }
    this.flush();
    return true;
  }

  select(displayId: number, pinned: boolean) {
    if (!Number.isSafeInteger(displayId)) return;
    if (this.choice?.displayId !== displayId || this.choice.pinned !== pinned) {
      this.choice = { displayId, pinned };
      this.dirty = true;
    }
    this.flush();
  }

  forStage(pets: PetProfile[]): StagePosition[] {
    const known = new Set(pets.map(p => p.id));
    for (const id of this.positions.keys()) {
      if (!known.has(id)) {
        this.positions.delete(id);
        this.dirty = true;
      }
    }
    this.flush();
    return pets.flatMap(p => {
      const pos = this.positions.get(p.id);
      return p.active && p.imageDataUrl && pos ? [pos] : [];
    });
  }

  remember(pets: PetProfile[], incoming: unknown): boolean {
    if (!Array.isArray(incoming) || !incoming.length || incoming.length > pets.length) return false;
    const active = new Set(pets.filter(p => p.active && p.imageDataUrl).map(p => p.id));
    for (const p of incoming) {
      if (!validPosition(p) || !active.delete(p.id)) return false;
    }
    for (const { id, x, y } of incoming) {
      const old = this.positions.get(id);
      if (old?.x !== x || old?.y !== y) {
        this.positions.set(id, { id, x, y });
        this.dirty = true;
      }
    }
    this.flush();
    return true;
  }

  flush() {
    if (!this.choice || !this.dirty || this.blocked) return;
    try {
      const current = entry(this.file) ? readRegular(this.file) : undefined;
      if (current ? !this.original?.equals(current) : this.original !== undefined) {
        this.blocked = true;
        return;
      }
      const bytes = Buffer.from(JSON.stringify({
        schemaVersion: 1, ...this.choice, positions: [...this.positions.values()],
        area: this.activity.mode === 'work' ? undefined : this.activity,
      }));
      writeVerified(this.file, bytes, parseLayout);
      this.original = bytes;
      this.dirty = false;
    } catch {
      // Keep this session usable and retry transient failures on the next change.
      console.warn('[AnyPet] 无法保存舞台位置，本次设置仍然有效。');
    }
  }
}
