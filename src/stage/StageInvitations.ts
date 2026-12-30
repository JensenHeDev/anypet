import { personality } from '../shared/companion';
import { allowInvitations, invitationDuration, type PlayInvitation } from '../shared/invitations';
import { localDay } from '../shared/memory';
import type { AnyPetBridge, GlobalSettings } from '../shared/types';
import type { PetEntity } from './PetEntity';

interface InvitationStage {
  bridge: Pick<AnyPetBridge, 'requestInvitation' | 'answerInvitation'>;
  pets: Map<string, PetEntity>;
  settings(): GlobalSettings;
  blocked(): boolean;
  busy(id: string): boolean;
  show(pet: PetEntity, offer: PlayInvitation): void;
  hide(offer: PlayInvitation): void;
  play(id: string, toy: PlayInvitation['toy']): void;
}

type Visible = { pet: PetEntity; offer: PlayInvitation; deadline: number; answering: boolean };

export function inviteGesture(pet: PetEntity, cursorX: number, toyX: number, toyY: number) {
  const near = cursorX >= 0 && Math.abs(cursorX - pet.x) > 110;
  switch (personality(pet.profile)) {
    case 'clingy':
      if (near) pet.steerWalkToward(cursorX + (cursorX < pet.x ? 80 : -80), 0.7, pet.y);
      else pet.stretch();
      break;
    case 'proud':
      pet.facing = (cursorX >= 0 ? cursorX : toyX) < pet.x ? 1 : -1;
      break;
    case 'timid': break;
    case 'playful': pet.celebrate(); break;
    case 'lazy': pet.stretch(); break;
    case 'curious':
      pet.facing = toyX < pet.x ? -1 : 1;
      pet.setLookTarget({ x: toyX, y: toyY });
      break;
  }
}

// Runs on the existing stage frames. No polling timer survives a stow.
export class StageInvitations {
  private active?: Visible;
  private generation = 0;
  private revision = 0;
  private requesting = false;
  private nextCheck = 0;
  private skippedDay?: string;

  constructor(private readonly stage: InvitationStage) {}

  private blocked() {
    return !allowInvitations(this.stage.settings()) || this.stage.blocked();
  }

  private idle(pet: PetEntity) {
    return !pet.profile.clonedFrom && pet.profile.active && pet.state === 'idle' &&
      pet.isAvailableForInteraction() && !this.stage.busy(pet.profile.id);
  }

  private valid({ offer, pet, deadline }: Visible, now: number) {
    const wall = Date.now();
    return now < deadline && wall < offer.expiresAt && localDay(wall) === offer.day &&
      !this.blocked() && this.stage.pets.get(offer.petId) === pet && pet.profile.active &&
      !pet.profile.clonedFrom && pet.reserved && !this.stage.busy(offer.petId) &&
      (pet.state === 'idle' || pet.state === 'walk' || pet.state === 'petted');
  }

  refresh() {
    this.revision++;
    this.skippedDay = undefined;
    this.nextCheck = 0;
    if (this.active && !this.valid(this.active, performance.now())) this.cancel();
  }

  cancel() {
    this.generation++;
    const current = this.active;
    if (!current) return;
    this.active = undefined;
    const { pet, offer } = current;
    if (pet.reserved) {
      pet.reserved = false;
      if (pet.state === 'idle' || pet.state === 'walk' || pet.state === 'petted') pet.rest();
    }
    this.stage.hide(offer);
    if (!current.answering) void this.answer(offer, false);
  }

  private answer(offer: PlayInvitation, accept: boolean) {
    return this.stage.bridge.answerInvitation(offer.petId, offer.day, accept).catch(() => false);
  }

  async respond(offer: PlayInvitation, accept: boolean) {
    const current = this.active;
    if (!current || current.offer !== offer || current.answering) return;
    if (!accept || !this.valid(current, performance.now())) return this.cancel();
    current.answering = true;
    const allowed = await this.answer(offer, true);
    // A reminder, menu, drag or another toy may arrive during the round trip.
    if (this.active !== current) return;
    const play = allowed && this.valid(current, performance.now());
    this.cancel();
    if (play) this.stage.play(offer.petId, offer.toy);
  }

  tick(now: number) {
    if (this.active) {
      if (!this.valid(this.active, now)) this.cancel();
      return;
    }
    if (this.requesting || now < this.nextCheck) return;
    this.nextCheck = now + 1000;
    const day = localDay(Date.now());
    if (this.skippedDay === day || this.blocked()) return;
    const ids = Array.from(this.stage.pets.values()).filter(p => this.idle(p)).map(p => p.profile.id);
    if (!ids.length) return;
    this.requesting = true;
    const generation = this.generation;
    const revision = this.revision;
    void this.stage.bridge.requestInvitation(ids).then(result => {
      if (generation !== this.generation) {
        if (result && 'petId' in result) void this.answer(result, false);
        return;
      }
      if (result && 'retryMs' in result) {
        this.nextCheck = performance.now() + result.retryMs;
        return;
      }
      // A newer wardrobe broadcast may have enabled an eligible pet while
      // this empty reply was in flight. A real offer already spent the day.
      if (result || revision === this.revision) this.skippedDay = day;
      if (!result) return;
      const pet = this.stage.pets.get(result.petId);
      if (!pet || !this.idle(pet) || this.blocked() || result.day !== localDay(Date.now()) ||
          Date.now() >= result.expiresAt) {
        void this.answer(result, false);
        return;
      }
      // Only the inviting pet pauses its autonomous actions. The toy slot
      // stays free, and direct user interaction always wins.
      pet.reserved = true;
      this.active = { offer: result, pet, answering: false, deadline: performance.now() + invitationDuration };
      this.stage.show(pet, result);
    }).catch(() => { this.nextCheck = performance.now() + 30_000; })
      .finally(() => { this.requesting = false; });
  }
}
