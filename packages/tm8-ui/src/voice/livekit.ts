/**
 * THE SOUND, over LiveKit: its library does the network, the echo and the way back after a break. The only file of the
 * app that knows it, and loaded by the first press on a room. Set as in the Party of lvlup, where these were tried.
 */
import { AudioPresets, DisconnectReason, MediaDeviceFailure, Room, RoomEvent, Track, type Participant, type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication } from 'livekit-client';
import type { Engine, Other } from './engine';

const micOf = (one: Participant) => one.getTrackPublication(Track.Source.Microphone);

export const livekit: Engine = {
  async connect(pass, heard) {
    const room = new Room({
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      /* For speech, and nearly nothing while nobody speaks. On mute the microphone itself is let go, so its light goes out. */
      publishDefaults: { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: true },
    });
    const hushed = new Set<string>();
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
      .on(RoomEvent.AudioPlaybackStatusChanged, () => heard.tapToHear(!room.canPlaybackAudio))
      .on(RoomEvent.DataReceived, (_, from, __, topic) => { if (!from && topic) heard.told(topic); })
      /* Often only the line beside the sound broke, and it is back in a moment. */
      .on(RoomEvent.SignalReconnecting, () => { clearTimeout(soon); soon = setTimeout(() => heard.dropped(), 3_000); })
      .on(RoomEvent.Reconnecting, () => { clearTimeout(soon); heard.dropped(); })
      .on(RoomEvent.Reconnected, () => { clearTimeout(soon); others(); heard.back(); })
      .on(RoomEvent.Disconnected, (why) => {
        clearTimeout(soon);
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
          /* An iPhone holds sound back until the page may listen. Now it may. */
          if (open && !room.canPlaybackAudio) void room.startAudio().catch(() => undefined);
          return 'on';
        } catch (error) {
          return MediaDeviceFailure.getFailure(error) === MediaDeviceFailure.PermissionDenied ? 'denied' : 'none';
        }
      },
      hush(id, off) { if (off) hushed.add(id); else hushed.delete(id); tuneAll(); },
      deaf(off) { deaf = off; tuneAll(); },
      sound: () => { const track = micOf(room.localParticipant); return track && !track.isMuted ? track.track?.mediaStreamTrack ?? null : null; },
      hear() { void room.startAudio().catch(() => undefined); },
      leave() { left = true; clearTimeout(soon); void room.disconnect(); },
    };
  },
};
