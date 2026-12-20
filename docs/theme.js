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
    const light = document.documentElement.dataset.theme === "light";
    document.querySelectorAll("[data-light-src]").forEach(image => {
      image.dataset.darkSrc ??= image.getAttribute("src");
      image.setAttribute("src", light ? image.dataset.lightSrc : image.dataset.darkSrc);
    });
    document.querySelectorAll("[data-light-srcset]").forEach(source => {
      source.dataset.darkSrcset ??= source.getAttribute("srcset");
      source.setAttribute("srcset", light ? source.dataset.lightSrcset : source.dataset.darkSrcset);
    });
    document.getElementById("panel-examples")?.contentWindow?.postMessage({ type: "kubegraph-theme", theme: document.documentElement.dataset.theme }, location.origin);
  }
  document.getElementById("panel-examples")?.addEventListener("load", updateLabel);
  window.addEventListener("message", event => {
    if (event.origin === location.origin && event.source === document.getElementById("panel-examples")?.contentWindow &&
      event.data?.type === "kubegraph-examples-ready") updateLabel();
  });
  updateLabel();
  button.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    updateLabel();
    try { localStorage.setItem("kubegraph-theme", theme); }
    catch (error) { console.warn("KubeGraph could not save the theme preference", error); }
  });
});
