/**
 * THE SOUND, over LiveKit: its library does the network, the echo and the way back after a break. The only file of the
 * app that knows it, and loaded by the first press on a room. Set as in the Party of lvlup, where these were tried.
 */
import { AudioPresets, ConnectionQuality, DisconnectReason, MediaDeviceFailure, Room, RoomEvent, Track, TrackEvent, type LocalAudioTrack, type Participant, type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication } from 'livekit-client';
import type { Engine, Other } from './engine';
import { watchMic, watchWay } from './mic-watch';

const MIC = 'tm8.voice.mic';
const keptMic = (): string | null => { try { return localStorage.getItem(MIC); } catch { return null; } };
const why = (error: unknown) => (MediaDeviceFailure.getFailure(error) === MediaDeviceFailure.PermissionDenied ? 'denied' : 'none');

const micOf = (one: Participant) => one.getTrackPublication(Track.Source.Microphone);

export const livekit: Engine = {
  async connect(pass, heard) {
    const kept = keptMic();
    const room = new Room({
      /* A chosen one that is not there any more is passed over. */
      audioCaptureDefaults: { ...(kept ? { deviceId: kept } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      /* For speech, and nearly nothing while nobody speaks. On mute the microphone itself is let go, so its light goes out. */
      publishDefaults: { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: true },
    });
    const hushed = new Set<string>();
    let unwatch: (() => void) | undefined;
    let stuck = false;
    const way = () => { const { connectionQuality: is } = room.localParticipant; heard.way(stuck ? 'none' : is === ConnectionQuality.Poor || is === ConnectionQuality.Lost ? 'weak' : 'good'); };
    const watch = () => {
      unwatch?.();
      unwatch = undefined;
      heard.silent(false);
      stuck = false;
      way();
      const track = micOf(room.localParticipant);
      const sound = track && !track.isMuted && !left ? track.track?.mediaStreamTrack : undefined;
      if (!sound) return;
      const offs = [watchMic(sound, heard.silent), watchWay(async () => (track?.audioTrack as LocalAudioTrack | undefined)?.getSenderStats(), (on) => { stuck = on; way(); })];
      unwatch = () => { for (const off of offs) off(); };
      /* Another device was taken, or the library put one in the place of one that went. */
      track!.track!.off(TrackEvent.Restarted, watch).on(TrackEvent.Restarted, watch);
    };
    let deaf = false;
    let left = false;
    let entered = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    /* The server is asked not to send. To turn the volume down does nothing on an iPhone. */
    const tune = (track: RemoteTrackPublication, from: Participant) => { if (track.isSubscribed) track.setEnabled(!deaf && !hushed.has(from.identity)); };
    const tuneAll = () => { for (const one of room.remoteParticipants.values()) for (const track of one.audioTrackPublications.values()) tune(track as RemoteTrackPublication, one); };
    const others = () => heard.others(new Map([...room.remoteParticipants.values()].map((one: RemoteParticipant): [string, Other] => [one.identity, { name: one.name || 'Someone', muted: micOf(one)?.isMuted ?? true }])));
    for (const event of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ParticipantNameChanged] as const) room.on(event, others);
    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, publication, from) => {
        if (track.kind !== Track.Kind.Audio) return;
        track.attach();
        tune(publication, from);
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => { for (const element of track.detach()) element.remove(); })
      .on(RoomEvent.ActiveSpeakersChanged, (who) => heard.talking(new Set(who.map((one) => one.identity))))
      .on(RoomEvent.ConnectionQualityChanged, (_, who) => { if (who === room.localParticipant) way(); })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => heard.tapToHear(!room.canPlaybackAudio))
      .on(RoomEvent.DataReceived, (_, from, __, topic) => { if (!from && topic) heard.told(topic); })
      /* Often only the line beside the sound broke, and it is back in a moment. */
      .on(RoomEvent.SignalReconnecting, () => { clearTimeout(soon); soon = setTimeout(() => heard.dropped(), 3_000); })
      .on(RoomEvent.Reconnecting, () => { clearTimeout(soon); heard.dropped(); })
      .on(RoomEvent.Reconnected, () => { clearTimeout(soon); others(); heard.back(); })
      .on(RoomEvent.Disconnected, (why) => {
        clearTimeout(soon);
        unwatch?.();
        /* While they are not in yet, `connect` says how it went. */
        if (left || !entered) return;
        heard.ended(why === DisconnectReason.DUPLICATE_IDENTITY ? 'elsewhere' : why === DisconnectReason.PARTICIPANT_REMOVED || why === DisconnectReason.ROOM_DELETED ? 'out' : 'lost');
      });
    try {
      await room.connect(pass.url, pass.token);
      entered = true;
    } catch (error) {
      left = true;
      void room.disconnect();
      /* The voice server answered, and then no sound got through: the network lets neither of its two ports pass. */
      throw error instanceof Error && /pc connection/i.test(error.message) ? Object.assign(error, { code: 'no_sound' }) : error;
    }
    others();
    heard.tapToHear(!room.canPlaybackAudio);
    return {
      async mic(open) {
        try {
          await room.localParticipant.setMicrophoneEnabled(open);
          watch();
          /* An iPhone holds sound back until the page may listen. Now it may. */
          if (open && !room.canPlaybackAudio) void room.startAudio().catch(() => undefined);
          return 'on';
        } catch (error) {
          return why(error);
        }
      },
      async mics() {
        const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        const now = micOf(room.localParticipant)?.track?.mediaStreamTrack.getSettings().deviceId ?? null;
        return { all: all.filter((one) => one.kind === 'audioinput' && one.deviceId && one.label).map((one) => ({ id: one.deviceId, name: one.label })), now };
      },
      async take(id) {
        try {
          /* The browser may give another one than was asked for. It is open, so it is not called missing. */
          await room.switchActiveDevice('audioinput', id);
          try { localStorage.setItem(MIC, id); } catch { /* It stands until they leave. */ }
          return 'on';
        } catch (error) {
          /* The old one was let go already. To close it is what makes the next press open one again. */
          await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
          return why(error);
        } finally { watch(); }
      },
      hush(id, off) { if (off) hushed.add(id); else hushed.delete(id); tuneAll(); },
      deaf(off) { deaf = off; tuneAll(); },
      sound: () => { const track = micOf(room.localParticipant); return track && !track.isMuted ? track.track?.mediaStreamTrack ?? null : null; },
      hear() { void room.startAudio().catch(() => undefined); },
      leave() { left = true; clearTimeout(soon); unwatch?.(); void room.disconnect(); },
    };
  },
};
