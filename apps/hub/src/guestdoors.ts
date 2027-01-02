/**
 * The doors for guests of one library (design/34 §6): links to a deck, codes for room computers, drop-off links and the
 * passes of TVs. Whatever ends whoever opened them ends them all here, so that a new kind of door is not forgotten.
 */
import { Assistants } from './assistants/store.ts';
import { Casting } from './casting.ts';
import { Dropoffs } from './dropoffs.ts';
import type { Library } from './library.ts';
import { Pairing } from './pairing.ts';
import { Sharing } from './sharing.ts';

export class GuestDoors {
  readonly sharing: Sharing;
  readonly pairing: Pairing;
  readonly casting: Casting;
  private dropoffs: Dropoffs;
  private assistants: Assistants;
  constructor(lib: Library) {
    this.sharing = new Sharing(lib);
    this.pairing = new Pairing(lib, this.sharing);
    this.casting = new Casting(lib);
    this.dropoffs = new Dropoffs(lib);
    this.assistants = new Assistants(lib.db);
  }

  /** The edit PIN changed: what a PIN opened ends, as every phone does (ADR 0022). A person's own follow the person. */
  endOfPins(): void {
    this.sharing.endAllLinks();
    this.pairing.endOfPins();
    this.casting.endOfPins();
    this.dropoffs.endOfPins();
  }

  /** Someone was signed out everywhere, suspended or removed. */
  endOf(person: string): void {
    this.sharing.endLinksOf(person);
    this.pairing.endOf(person);
    this.casting.endOf(person);
    this.dropoffs.endOf(person);
    this.assistants.endOf(person);
  }
}

const doors = new WeakMap<Library, GuestDoors>();
/** One for a library: codes and passes are in memory, and more than one file of routes ends them. */
export function guestDoorsOf(lib: Library): GuestDoors {
  let d = doors.get(lib);
  if (!d) doors.set(lib, (d = new GuestDoors(lib)));
  return d;
}
