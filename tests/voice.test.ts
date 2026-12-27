import { describe, expect, it } from 'vitest';
import { LINES, pickVoice, QUIET_GAP, REPEAT_GAP, Voice, VoiceSchedule, type VoiceLine } from '../src/systems/voice';

describe('VoiceSchedule', () => {
  it('says a line when all is quiet', () => {
    expect(new VoiceSchedule().offer('cruise-on', 10, false)).toBe('say');
  });

  it('does not repeat itself', () => {
    const schedule = new VoiceSchedule();
    expect(schedule.offer('shields-down', 0, false)).toBe('say');
    expect(schedule.offer('shields-down', REPEAT_GAP - 1, false)).toBe('drop');
    expect(schedule.offer('shields-down', REPEAT_GAP + 0.1, false)).toBe('say');
  });

  it('leaves a pause after speaking, for anything no more urgent', () => {
    const schedule = new VoiceSchedule();
    schedule.offer('cruise-on', 0, false);
    expect(schedule.offer('discovery', QUIET_GAP - 0.5, false)).toBe('drop');
    expect(schedule.offer('discovery', QUIET_GAP + 0.1, false)).toBe('say');
  });

  it('lets a warning cut in on small talk, but not the other way round', () => {
    const schedule = new VoiceSchedule();
    schedule.offer('discovery', 0, false);
    expect(schedule.offer('hull-critical', 0.5, true)).toBe('interrupt');
    expect(schedule.offer('contract', 1, true)).toBe('drop');
    expect(schedule.offer('hostiles', 1.2, true)).toBe('drop');
    // A warning in the pause after a line, with nothing being said, simply follows on.
    const other = new VoiceSchedule();
    other.offer('discovery', 0, false);
    expect(other.offer('shields-down', 1, false)).toBe('say');
  });

  it('never talks over a line of the same weight', () => {
    const schedule = new VoiceSchedule();
    schedule.offer('shields-down', 0, false);
    expect(schedule.offer('hull-critical', 0.3, true)).toBe('drop');
  });

  it('starts afresh after a reset', () => {
    const schedule = new VoiceSchedule();
    schedule.offer('clear', 0, false);
    schedule.reset();
    expect(schedule.offer('clear', 0.1, false)).toBe('say');
  });
});

describe('lines', () => {
  it('are short enough to say in a breath, and warnings outrank the rest', () => {
    for (const [id, line] of Object.entries(LINES)) {
      expect(line.text.split(' ').length, id).toBeLessThanOrEqual(6);
      expect(line.text.endsWith('.'), id).toBe(true);
      expect(line.priority).toBeGreaterThanOrEqual(1);
    }
    expect(LINES['hull-critical'].priority).toBeGreaterThan(LINES.discovery.priority);
    expect(LINES['shields-down'].priority).toBeGreaterThan(LINES['cruise-on'].priority);
  });
});

describe('pickVoice', () => {
  const voice = (lang: string, localService = true, isDefault = false) => ({ lang, localService, default: isDefault });

  it('wants English, on the device, British for preference', () => {
    expect(pickVoice([voice('fr-FR'), voice('en-US'), voice('en-GB')])!.lang).toBe('en-GB');
    expect(pickVoice([voice('en-GB', false), voice('en-US', true)])!.lang).toBe('en-US');
    expect(pickVoice([voice('de-DE'), voice('en_AU')])!.lang).toBe('en_AU');
    expect(pickVoice([voice('en-US'), voice('en-US', true, true)])!.default).toBe(true);
  });

  it('gives up politely when there is no English voice', () => {
    expect(pickVoice([voice('fr-FR'), voice('ja-JP')])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });
});

describe('Voice without a browser', () => {
  it('is simply silent where there is no speech synthesis', () => {
    const voice = new Voice();
    expect(voice.available).toBe(false);
    voice.unlock();
    const lines: VoiceLine[] = ['hostiles', 'clear'];
    for (const line of lines) voice.say(line);
    voice.hush();
    expect(voice.log).toEqual([]);
  });
});
