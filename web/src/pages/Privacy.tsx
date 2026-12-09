import type { ReactNode } from 'react';
import { Page } from '../components/layout/AppShell.tsx';

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t hairline pt-6">
      <h2 className="text-lg font-semibold text-fog-50">{title}</h2>
      <div className="mt-3 space-y-3 leading-relaxed text-fog-400 [&_li]:ml-5 [&_li]:list-disc [&_strong]:font-medium [&_strong]:text-fog-200">{children}</div>
    </section>
  );
}

export default function Privacy() {
  return (
    <Page className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="font-display text-6xl">Privacy</h1>
      <p className="mt-4 text-lg text-fog-300">
        Your camera is processed in your browser. It is never recorded and never uploaded to our servers. If you allow it, your live video goes straight to your opponent.
      </p>

      <div className="mt-10 space-y-8">
        <Block title="Blink detection runs on your device">
          <p>
            We use the open-source <strong>MediaPipe Face Landmarker</strong>, served from this site. It runs in your browser tab and turns each frame into eye measurements, then throws the frame away.
          </p>
          <p>The camera only turns on in screens that need it (matchmaking, rooms, practice and the settings preview) and turns off when you leave them.</p>
        </Block>

        <Block title="Opponent video (optional)">
          <p>
            Your video is sent <strong>peer-to-peer over WebRTC</strong>, encrypted between the two browsers. Our server only passes along the connection setup messages, never the video.
          </p>
          <p>
            If a direct connection isn’t possible and a TURN relay is configured, the encrypted video may pass through that relay, which can’t decrypt it. Turn off <strong>Show my video to opponents</strong> and your camera
            sends nothing to anyone. Your opponent sees your avatar instead.
          </p>
          <p>We can’t control what your opponent does on their own screen, such as taking a screenshot.</p>
        </Block>

        <Block title="What your browser sends to our server">
          <ul className="space-y-1.5">
            <li>Game events: blinked (with a 0–1 confidence), eyes closed, tracking lost, ready, and whether your camera is on.</li>
            <li>A rough tracking status (good, unsure or lost) a few times per second during a match.</li>
            <li>Video connection setup, which includes network addresses. It is passed only to your opponent.</li>
            <li>
              <strong>Never</strong> images, video, audio or face measurements.
            </li>
          </ul>
        </Block>

        <Block title="No accounts, nothing saved">
          <ul className="space-y-1.5">
            <li>There is no sign-up and no database. You just type a name.</li>
            <li>
              While you play, the server keeps your <strong>name and generated avatar</strong> (no photos) in memory, plus the room you are in. Match results are shown to the two players and then dropped.
            </li>
            <li>
              A random ID in an HTTP-only cookie tells the server which player you are, so a page refresh doesn’t kick you out of a match. No tracking or advertising cookies.
            </li>
            <li>The server forgets you after 12 hours of not using the site, and everything is wiped whenever the server restarts.</li>
            <li>Server logs (which can include IP addresses) are kept by the hosting provider for operations and abuse prevention.</li>
            <li>On your device only: your last name, sound and camera settings, and your practice best.</li>
          </ul>
        </Block>

        <Block title="Your controls">
          <ul className="space-y-1.5">
            <li>Turn off opponent video, or change your name, in Settings.</li>
            <li>Clear this site’s cookies and storage in your browser to forget everything on your side straight away.</li>
          </ul>
        </Block>

        <Block title="A casual game">
          <p>
            Blinks are detected on each player’s own device. The server referees the timing, order and disconnects, but it can’t see your camera, so someone with a modified browser could cheat. Play for fun, not for stakes.
          </p>
        </Block>
      </div>
    </Page>
  );
}
