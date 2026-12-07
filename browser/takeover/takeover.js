// The page a Takeover link opens (#60): noVNC's own vnc.html, with this script added when the image is built. noVNC
// reconnects for as long as its link's token is live, as when the person switches to Gmail and back (#21). Once the
// bot ends the Takeover, the browser service removes the token, so websockify refuses it, and leaves a mark under
// `ended/`. Each time the view drops, this page asks for that mark, and says the Takeover has ended instead of retrying
// for ever. A failed request for the mark, as when the phone is offline, lets noVNC go on retrying.
import UI from './app/ui.js';

const path = new URLSearchParams(location.search).get('path') ?? '';
const token = new URLSearchParams(path.split('?')[1] ?? '').get('token') ?? '';

async function ended() {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return true;
  try {
    const answer = await fetch(`ended/${token}`, { cache: 'no-store' });
    return answer.ok;
  } catch {
    return false;
  }
}

function showEnded() {
  const note = document.createElement('p');
  note.textContent = 'This Takeover has ended. Go back to Discord.';
  note.style.cssText = 'font: 20px -apple-system, system-ui, sans-serif; padding: 24px; color: #222; background: #fff; margin: 0;';
  document.body.replaceChildren(note);
  document.title = 'Takeover ended';
}

// noVNC reads this handler when it connects, so replacing it here, before UI.start() has connected, covers every drop.
const disconnectFinished = UI.disconnectFinished;
UI.disconnectFinished = (event) => {
  void ended().then((over) => {
    if (!over) return disconnectFinished(event);
    UI.inhibitReconnect = true;
    showEnded();
  });
};
