// Runs before the first paint, so the page never flashes in the wrong colours.
(function () {
  var look = {};
  try {
    look = JSON.parse(localStorage.look || "{}");
  } catch {}
  var theme = look.theme && look.theme !== "auto" ? look.theme : matchMedia("(prefers-color-scheme: light)").matches ? "day" : "night";
  document.documentElement.dataset.theme = theme;
})();
