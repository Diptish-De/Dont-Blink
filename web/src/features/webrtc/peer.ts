// Peer-to-peer opponent video over WebRTC. Media is encrypted end to end
// (DTLS-SRTP) and flows directly between the two browsers; our server only
// relays the set-up messages.
//
// Negotiation is one-directional so offers can never collide: one side (the
// caller) always makes the offer and the other always answers. Every offer
// starts a fresh session (a new RTCPeerConnection on both sides, tagged with a
// session id) and anything addressed to an older session is dropped.
//
// The single video transceiver is negotiated as send-and-receive up front, so
// turning your video on or off later is only a track swap with no
// renegotiation. With no track attached, no video is sent.
import type { RtcSignal } from '#shared/protocol.ts';

export type PeerState = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';

export interface PeerLinkOptions {
  iceServers: RTCIceServer[];
  /** Exactly one side is the caller; it makes every offer. */
  caller: boolean;
  send: (signal: RtcSignal) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onState: (state: PeerState) => void;
}

/** Automatic rebuilds after a failed connection, before showing "video unavailable". */
const MAX_RETRIES = 2;

export class PeerLink {
  private readonly opts: PeerLinkOptions;
  private pc: RTCPeerConnection | null = null;
  private session: string | null = null;
  private track: MediaStreamTrack | null = null;
  private retries = 0;
  private closed = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(opts: PeerLinkOptions) {
    this.opts = opts;
  }

  /** The caller offers straight away; the answerer asks for an offer. */
  start(): void {
    if (this.opts.caller) void this.enqueue(() => this.offer());
    else this.opts.send({ kind: 'hello' });
  }

  /** Send (or stop sending) our camera video. */
  setLocalStream(stream: MediaStream | null): void {
    this.track = stream?.getVideoTracks()[0] ?? null;
    const sender = this.pc?.getTransceivers()[0]?.sender;
    sender?.replaceTrack(this.track).catch((err: unknown) => console.warn('[webrtc] track swap failed', err));
  }

  /** Signals are applied strictly in arrival order. */
  handleSignal(signal: RtcSignal): Promise<void> {
    return this.enqueue(() => this.process(signal));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.dropConnection();
    this.opts.onState('closed');
  }

  private async process(signal: RtcSignal): Promise<void> {
    const { caller } = this.opts;
    if (signal.kind === 'hello') {
      // The answerer has a fresh connection: start a new session for it.
      if (caller) await this.offer();
      return;
    }
    if (signal.kind === 'description') {
      const { type, sdp } = signal.description;
      if (type === 'offer' && !caller && signal.session !== this.session) await this.answer(signal.session, sdp);
      else if (type === 'answer' && caller && signal.session === this.session && this.pc?.signalingState === 'have-local-offer') {
        await this.pc.setRemoteDescription({ type, sdp });
      }
      return;
    }
    // Candidates from a session we've moved on from are useless.
    if (signal.session !== this.session || !this.pc?.remoteDescription) return;
    await this.pc.addIceCandidate(signal.candidate ?? undefined);
  }

  private async offer(): Promise<void> {
    const pc = this.newConnection(crypto.randomUUID().slice(0, 12));
    const transceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
    await transceiver.sender.replaceTrack(this.track);
    await pc.setLocalDescription(await pc.createOffer());
    this.sendDescription(pc);
  }

  private async answer(session: string, sdp: string): Promise<void> {
    const pc = this.newConnection(session);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    const transceiver = pc.getTransceivers()[0];
    if (transceiver) {
      transceiver.direction = 'sendrecv';
      await transceiver.sender.replaceTrack(this.track);
    }
    await pc.setLocalDescription(await pc.createAnswer());
    this.sendDescription(pc);
  }

  private newConnection(session: string): RTCPeerConnection {
    this.dropConnection();
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers });
    this.pc = pc;
    this.session = session;
    const current = () => this.pc === pc;

    pc.onicecandidate = ({ candidate }) => {
      if (!current()) return;
      const c = candidate?.toJSON();
      this.opts.send({
        kind: 'candidate',
        session,
        candidate: c
          ? { candidate: c.candidate ?? '', sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null, usernameFragment: c.usernameFragment ?? null }
          : null,
      });
    };
    pc.ontrack = ({ track }) => {
      const stream = new MediaStream([track]);
      // A remote track is muted until video actually arrives.
      track.onunmute = () => current() && this.opts.onRemoteStream(stream);
      track.onmute = () => current() && this.opts.onRemoteStream(null);
      if (!track.muted && current()) this.opts.onRemoteStream(stream);
    };
    pc.onconnectionstatechange = () => {
      if (!current()) return;
      const state = pc.connectionState as PeerState;
      this.opts.onState(state);
      if (state === 'connected') this.retries = 0;
      // A dead connection is rebuilt from scratch, a couple of times at most.
      if (state === 'failed' && this.opts.caller && this.retries < MAX_RETRIES) {
        this.retries++;
        void this.enqueue(() => this.offer());
      }
    };
    this.opts.onState('connecting');
    return pc;
  }

  private dropConnection(): void {
    const pc = this.pc;
    if (!pc) return;
    this.pc = null;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.close();
    this.opts.onRemoteStream(null);
  }

  private sendDescription(pc: RTCPeerConnection): void {
    const d = pc.localDescription;
    if (!d || !this.session || (d.type !== 'offer' && d.type !== 'answer')) return;
    this.opts.send({ kind: 'description', session: this.session, description: { type: d.type, sdp: d.sdp } });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      try {
        await task();
      } catch (err) {
        console.warn('[webrtc] negotiation step failed', err);
      }
    });
    return this.queue;
  }
}
