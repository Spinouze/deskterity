import type { Notice } from './notices.ts';

/** Low, short and few: heard from the next room, never in the way. In hertz. */
const NOTES: Record<Notice, number[]> = {
  noticeDone: [523, 784],
  noticeWaiting: [659, 659],
  noticeFailed: [440, 330],
  noticeAsleep: [440, 330],
};
const STEP = 0.16;
const LENGTH = 0.5;
const LOUD = 0.12;

let audio: AudioContext | null = null;

/** Plays the few notes of a notice. The browser may refuse before the first click. */
export async function chime(notice: Notice): Promise<void> {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') await audio.resume();
  for (const [index, note] of NOTES[notice].entries()) {
    const start = audio.currentTime + index * STEP;
    const sound = audio.createOscillator();
    const volume = audio.createGain();
    sound.frequency.value = note;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(LOUD, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + LENGTH);
    sound.connect(volume).connect(audio.destination);
    sound.start(start);
    sound.stop(start + LENGTH);
  }
}
