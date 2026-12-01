// Run before the stylesheet so the saved appearance is used for the first paint.
(() => {
  const key = "promptKeeper.appearance";
  const system = matchMedia("(prefers-color-scheme: dark)");
  let preference;

  function readPreference() {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function paint() {
    const dark = preference === "dark" || (preference === "system" && system.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "day";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#1a2027" : "#f8fafb";
  }

  function apply(value) {
    preference = value === "day" || value === "dark" ? value : "system";
    paint();
    const select = document.getElementById("appearanceMode");
    if (select) select.value = preference;
    window.webkit?.messageHandlers?.promptKeeper?.postMessage({ type: "appearance", mode: preference });
  }

  apply(readPreference());
  system.addEventListener("change", paint);
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(readPreference());
  });
  document.addEventListener("DOMContentLoaded", () => {
    apply(preference);
    document.getElementById("appearanceMode").addEventListener("change", event => {
      apply(event.target.value);
      try { localStorage.setItem(key, preference); } catch { /* This window still uses the choice. */ }
    });
  });
})();
