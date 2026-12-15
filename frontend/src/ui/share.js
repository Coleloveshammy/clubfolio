// "Share" button: put the club's setup in a link, and load such a link on open.

import { buildSharePayload, encodeShare, decodeShare } from '../engine/share.js';
import { practiceData } from '../engine/practice.js';
import { loadLiveTickers } from '../api.js';
import { state, update, parsedHoldings } from '../state.js';
import { h } from './dom.js';

const PREFIX = '#share=';

/** Banner shown at the top of the page after opening a shared link. */
export const shareBanner = { kind: null, text: '' };

export async function openShareDialog() {
  const str = await encodeShare(buildSharePayload(state, parsedHoldings()));
  const url = `${location.origin}${location.pathname}${PREFIX}${str}`;
  const status = h('span.muted.small', { role: 'status' });
  const input = h('input', { type: 'text', readonly: true, value: url, 'aria-label': 'Share link', onfocus: (e) => e.target.select() });
  const src = state.data.source;
  const dlg = h(
    'dialog.share-dialog',
    { 'aria-labelledby': 'share-title' },
    h('h2#share-title', 'Share this setup'),
    h('p', 'Anyone who opens this link sees ClubFolio with your setup, limits, holdings, scenarios and current step. Nothing is stored on a server: everything is inside the link.'),
    src === 'live' ? h('p.muted.small', `Live stocks: the link lists your ${state.data.stocks.length} tickers, and their browser downloads fresh prices for them (about 30 seconds).`) : null,
    src === 'upload' ? h('p.notice.warn', 'Uploaded CSV files are too big for a link, so the person you share with will see practice data instead.') : null,
    h('p.muted.small', 'Their changes stay on their own device and never affect yours.'),
    input,
    h(
      'div.row-actions',
      h('button.btn.primary', {
        type: 'button',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(url);
            status.textContent = 'Link copied. Paste it into an email or message.';
          } catch {
            input.focus();
            input.select();
            status.textContent = 'Press Ctrl+C (or ⌘C) to copy the selected link.';
          }
        },
      }, 'Copy link'),
      h('button.btn.ghost', { type: 'button', onclick: () => dlg.close() }, 'Close'),
      status
    )
  );
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close()); // click outside to close
  document.body.append(dlg);
  dlg.showModal();
  input.select();
}

/** If the page was opened from a share link, load it. Returns true when it did. */
export async function loadSharedLinkIfAny() {
  if (!location.hash.startsWith(PREFIX)) return false;
  const str = location.hash.slice(PREFIX.length);
  // Remove the link data from the address bar so a reload doesn't re-apply it.
  history.replaceState(null, '', location.pathname + location.search);
  let shared;
  try {
    shared = await decodeShare(str);
  } catch (e) {
    Object.assign(shareBanner, { kind: 'error', text: e.message });
    update(() => {});
    return true;
  }
  const name = shared.profile.clubName ? `“${shared.profile.clubName}”` : 'a shared club';
  update((s) => {
    s.profile = shared.profile;
    s.holdings = shared.holdings;
    s.scenarios = shared.scenarios;
    s.method = shared.method;
    s.liveCount = shared.liveCount;
    s.step = shared.step;
    s.selectedTicker = null;
    s.data = practiceData();
  });
  if (shared.data.src === 'live' && shared.data.tickers.length) {
    Object.assign(shareBanner, { kind: 'info', text: `Opened the setup for ${name}. Downloading live prices for its ${shared.data.tickers.length} stocks…`, busy: true });
    update(() => {});
    try {
      const data = await loadLiveTickers(shared.data.tickers);
      const missing = shared.data.tickers.length - data.stocks.length;
      Object.assign(shareBanner, { kind: 'info', busy: false, text: `Opened the setup for ${name} with live prices as of ${data.asOf}.${missing > 0 ? ` ${missing} stock(s) had no data today and were left out.` : ''}` });
      update((s) => (s.data = data));
    } catch (e) {
      Object.assign(shareBanner, { kind: 'warn', busy: false, text: `Opened the setup for ${name}, but live prices could not be loaded (${e.message}) so practice data is shown. Try Live market in step 3.` });
      update(() => {});
    }
  } else {
    const note = shared.data.src === 'upload' ? ' It used uploaded files, which links cannot carry, so practice data is shown.' : '';
    Object.assign(shareBanner, { kind: 'info', text: `Opened the setup for ${name}.${note}` });
    update(() => {});
  }
  return true;
}

export function renderShareBanner() {
  if (!shareBanner.kind) return null;
  return h(
    `div.notice.share-banner.${shareBanner.kind}`,
    { role: 'status' },
    shareBanner.busy ? h('span.spinner', { 'aria-hidden': 'true' }) : null,
    h('span', shareBanner.text),
    shareBanner.busy
      ? null
      : h('button.link', { type: 'button', 'aria-label': 'Dismiss', onclick: () => { shareBanner.kind = null; update(() => {}); } }, 'Dismiss')
  );
}
