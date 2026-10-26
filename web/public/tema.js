/* Before the first paint (index.html loads this ahead of the styles): the theme picked with the lamp or, for a patient,
 * their psychologist's (App.tsx useTheme), so a dark screen never flashes light. A file of its own because the pages
 * allow scripts only from Navid's address (Content-Security-Policy script-src 'self'). */
try {
  var t = localStorage.getItem("diva:tema") || localStorage.getItem("navid:tema-padrao");
  if (t === "dark" || t === "light") {
    document.documentElement.dataset.theme = t;
    var m = document.querySelector('meta[name="color-scheme"]');
    if (m) m.content = t;
  }
} catch (e) { /* private mode: the device's theme */ }
