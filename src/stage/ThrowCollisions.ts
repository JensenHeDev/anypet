import type { PetEntity } from './PetEntity';
import type { ParticleSystem } from './ParticleSystem';

type SizeGetter = (pet: PetEntity) => { width: number; height: number };
type Flight = { x: number; y: number; touched: Set<PetEntity>; remaining: number };

// Only deliberate throws and their direct impacts can start a chain. Passive walkers pass freely.
export class ThrowCollisions {
  private flights = new Map<PetEntity, Flight>();

  public clear() { this.flights.clear(); }
  public cancel(pet: PetEntity) { this.flights.delete(pet); }

  public launch(pet: PetEntity) {
    this.flights.set(pet, { x: pet.x, y: pet.toPose().y, touched: new Set([pet]), remaining: 1.5 });
  }

  public update(dt: number, pets: Map<string, PetEntity>, getSize: SizeGetter, particles: ParticleSystem,
    cancelInteraction: (id: string) => void) {
    if (!this.flights.size) return;
    for (const [source, flight] of [...this.flights]) {
      const speed = Math.hypot(source.vx, source.vy);
      flight.remaining -= dt;
      if (pets.get(source.profile.id) !== source || source.reserved || !['falling', 'knocked'].includes(source.state) ||
          flight.remaining <= 0 || speed < 115) {
        this.cancel(source);
        continue;
      }
      const a = getSize(source);
      const y = source.toPose().y;
      let first: PetEntity | undefined;
      let earliest = Infinity;
      for (const target of pets.values()) {
        if (flight.touched.has(target) || target.reserved || target.state === 'dragged') continue;
        const b = getSize(target);
        const rx = Math.max(16, (a.width + b.width) * 0.36);
        const ry = Math.max(16, (a.height + b.height) * 0.37);
        // Sweep the segment between frames in normalized ellipse space to catch fast throws.
        const dx = (source.x - flight.x) / rx;
        const dy = (y - flight.y) / ry;
        const tx = (target.x - flight.x) / rx;
        const ty = (target.toPose().y - b.height * 0.5 - flight.y + a.height * 0.5) / ry;
        const dot = tx * dx + ty * dy;
        if (dot <= 0) continue;
        const u = Math.min(1, dot / (dx * dx + dy * dy));
        if (Math.hypot(tx - u * dx, ty - u * dy) < 1 && u < earliest) {
          first = target;
          earliest = u;
        }
      }
      // A wall may already have reflected the velocity this frame. Transfer
      // momentum along the actual swept segment inside the activity area.
      const sweptX = source.x - flight.x;
      const sweptY = y - flight.y;
      flight.x = source.x;
      flight.y = y;
      if (!first) continue;
      const target = first;
      const dir = (sweptX || source.vx) >= 0 ? 1 : -1;
      const slope = Math.max(-2, Math.min(2, sweptY / Math.max(0.01, Math.abs(sweptX))));
      cancelInteraction(target.profile.id);
      target.receiveHit(dir, Math.min(1.5, speed / 680), particles, getSize(target).height, slope);
      const transfer = Math.min(1, speed * 0.82 / Math.max(1, Math.hypot(target.vx, target.vy)));
      target.vx *= transfer;
      target.vy *= transfer;
      source.finishAttackBounce(dir === 1 ? -1 : 1, -slope * 0.4);
      this.cancel(source);
      flight.touched.add(target);
      if (flight.touched.size < pets.size) {
        this.flights.set(target, { ...flight, x: target.x, y: target.toPose().y });
      }
    }
  }
}
