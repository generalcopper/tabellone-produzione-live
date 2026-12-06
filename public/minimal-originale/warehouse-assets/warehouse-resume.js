// Tab-return continuity · 6 December 2026. Presentation only.
// Reads, SHA-256 checks, expiry rules, authentication, polling and alarm commands are untouched.
//
// While the page is hidden the dashboard stops reading (by design). Before this module,
// on return the last verified readings were judged against the current time before the
// first new reads arrived: for about a second every value showed as expired ("—", empty
// queues, "N problemi aperti"), then everything reappeared counting up from zero.
//
// Now the view the user last saw — data together with the time it was valid at — stays
// on screen, marked as re-syncing, until each primary feed has answered once after the
// return (new verified data or its own error), or for at most HOLD_MS. Then the current
// state is shown in a single step, exactly as computed today.
export const MIN_HIDDEN_MS = 4000;
export const HOLD_MS = 15000;

export function createResumeHold(React) {
  return function useResumeHold(live, feeds) {
    const latest = React.useRef(live);
    latest.current = live;
    const feedsRef = React.useRef(feeds);
    feedsRef.current = feeds;
    const state = React.useRef(null);
    state.current ||= { hiddenAt: 0, snapshot: null, baseline: null, timer: 0, release: () => {} };
    const [held, setHeld] = React.useState(null);

    React.useEffect(() => {
      const s = state.current;
      const release = () => {
        clearTimeout(s.timer);
        s.timer = 0;
        s.baseline = null;
        s.snapshot = null;
        setHeld(null);
      };
      const hide = () => {
        if (s.hiddenAt) return;
        s.hiddenAt = Date.now();
        clearTimeout(s.timer);
        // Keep what was on screen; a hold already in progress keeps its original view.
        s.snapshot = s.snapshot ?? latest.current;
        s.baseline = null;
        setHeld(s.snapshot);
      };
      const show = () => {
        if (!s.hiddenAt) return;
        const away = Date.now() - s.hiddenAt;
        s.hiddenAt = 0;
        if (away < MIN_HIDDEN_MS) {
          release();
          return;
        }
        s.baseline = feedsRef.current.map(([data]) => data);
        clearTimeout(s.timer);
        s.timer = setTimeout(release, HOLD_MS);
      };
      s.release = release;
      const sync = () => (document.visibilityState === "hidden" ? hide() : show());
      const pageshow = () => {
        if (document.visibilityState !== "hidden") show();
      };
      if (document.visibilityState === "hidden") hide();
      document.addEventListener("visibilitychange", sync);
      document.addEventListener("freeze", hide);
      document.addEventListener("resume", pageshow);
      window.addEventListener("pagehide", hide);
      window.addEventListener("pageshow", pageshow);
      return () => {
        clearTimeout(s.timer);
        document.removeEventListener("visibilitychange", sync);
        document.removeEventListener("freeze", hide);
        document.removeEventListener("resume", pageshow);
        window.removeEventListener("pagehide", hide);
        window.removeEventListener("pageshow", pageshow);
      };
    }, []);

    // Release as soon as every primary feed has answered since the return.
    React.useEffect(() => {
      const s = state.current;
      if (!held || !s.baseline) return;
      if (feeds.every(([data, error], i) => data !== s.baseline[i] || !!error)) s.release();
    });

    return held ? { ...held, holding: true } : { ...live, holding: false };
  };
}
