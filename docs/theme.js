function readTheme() {
  try {
    const theme = localStorage.getItem("kubegraph-theme");
    if (theme === "dark" || theme === "light") return theme;
  } catch (error) { console.warn("KubeGraph could not read the theme preference", error); }
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
document.documentElement.dataset.theme = readTheme();
document.addEventListener("DOMContentLoaded", () => {
  const button = document.getElementById("theme-toggle");
  function updateLabel() {
    button.setAttribute("aria-label", `Switch to ${document.documentElement.dataset.theme === "dark" ? "light" : "dark"} theme`);
  }
  updateLabel();
  button.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    updateLabel();
    try { localStorage.setItem("kubegraph-theme", theme); }
    catch (error) { console.warn("KubeGraph could not save the theme preference", error); }
  });
});
