'use strict';
// Eigene Symbole (SVG, Farbe folgt dem Text). Sie sehen auf jedem System gleich aus,
// anders als Schriftzeichen wie ☀ oder ✎, die je nach Gerät unterschiedlich gezeichnet werden.

const ICON = (() => {
  const mk = (body, fill) => `<svg class="ic" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  return {
    today: mk('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>'),
    calendar: mk('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    check: mk('<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.4l2.8 2.8 4.8-5.6"/>'),
    note: mk('<path d="M6 3.5h8.5L19 8v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h5"/>'),
    plus: mk('<path d="M12 5v14M5 12h14"/>'),
    star: mk('<path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>', true),
    trash: mk('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5.5M14 11v5.5"/>'),
    close: mk('<path d="M6 6l12 12M18 6L6 18"/>'),
    repeat: mk('<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19l-3-3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5l3 3"/>'),
    menu: mk('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    clip: mk('<path d="M20 11.5l-7.8 7.8a4.6 4.6 0 0 1-6.5-6.5l8.2-8.2a3 3 0 0 1 4.3 4.3l-8.2 8.2a1.4 1.4 0 0 1-2-2l7.5-7.5"/>'),
    link: mk('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>'),
    ul: mk('<path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20"/><circle cx="4.8" cy="6.5" r=".9" fill="currentColor"/><circle cx="4.8" cy="12" r=".9" fill="currentColor"/><circle cx="4.8" cy="17.5" r=".9" fill="currentColor"/>'),
    ol: mk('<path d="M10 6.5h10M10 12h10M10 17.5h10M4.5 4.8l1.2-.8v4M4 14.5h2.4L4 17.7h2.6"/>'),
    todo: mk('<rect x="3.8" y="4.5" width="6.6" height="6.6" rx="1.5"/><path d="M5.3 7.9l1.5 1.5 2.2-2.6M13.5 7.8H20M13.5 16.8H20"/><rect x="3.8" y="13.5" width="6.6" height="6.6" rx="1.5"/>'),
    table: mk('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 10h17M3.5 14.5h17M9.2 5v14M14.8 5v14"/>'),
    quote: mk('<path d="M9.5 7.5C7 8 5.5 9.8 5.5 12.5V16h4.2v-4H7.5M18.5 7.5C16 8 14.5 9.8 14.5 12.5V16h4.2v-4h-2.2"/>'),
    code: mk('<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5"/>'),
    sun: mk('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2"/>'),
    density: mk('<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>'),
    theme: mk('<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/>'),
    gear: mk('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>'),
    sidebar: mk('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M9 4.5v15"/>'),
    send: mk('<path d="M21 3 10 14M21 3l-6.5 18-4-8-8-4z"/>'),
    kbd: mk('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 14h.01M18 14h.01M9 14h6"/>'),
    box: mk('<path d="M3.5 8.5h17v11a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1zM3.5 8.5l1.7-4h13.6l1.7 4M9.5 12.5h5"/>'),
    out: mk('<path d="M14 4.5h4.5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H14M10 16l4-4-4-4M14 12H4.5"/>'),
    lock: mk('<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7"/>'),
    clock: mk('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    bell: mk('<path d="M6.5 16.5h11l-1.3-1.8V10a4.2 4.2 0 0 0-8.4 0v4.7z"/><path d="M10.3 18.8a1.8 1.8 0 0 0 3.4 0"/>'),
    tag: mk('<path d="M4 12.2V5.5A1.5 1.5 0 0 1 5.5 4h6.7l7.6 7.6a1.5 1.5 0 0 1 0 2.1l-6.2 6.2a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8.5" cy="8.5" r="1.3"/>'),
    upload: mk('<path d="M12 15.5V4.5M7.2 9.3 12 4.5l4.8 4.8M5 19.5h14"/>'),
    share: mk('<path d="M12 14.5V3.8M8 7.6l4-3.8 4 3.8"/><path d="M8.5 10.5H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1.5"/>'),
    folder: mk('<path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l2 2.2h7.2a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
    chev: mk('<path d="M9.5 6.5l5.5 5.5-5.5 5.5"/>'),
    download: mk('<path d="M12 4v11M7.2 10.5l4.8 4.8 4.8-4.8M5 19.5h14"/>'),
    more: mk('<circle cx="5" cy="12" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="19" cy="12" r="1.1" fill="currentColor"/>'),
  };
})();

// Platzhalter <i data-i="name"> im Dokument durch das jeweilige Symbol ersetzen
function paintIcons(root = document) {
  root.querySelectorAll('[data-i]').forEach(el => {
    const name = el.dataset.i;
    if (ICON[name] && !el.firstChild) el.innerHTML = ICON[name];
  });
}
paintIcons();
