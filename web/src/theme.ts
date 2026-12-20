export type Theme = "dark" | "light";
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem("kubegraph-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch (error) { console.warn("KubeGraph could not read the theme preference", error); }
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("kubegraph-theme", theme); }
  catch (error) { console.warn("KubeGraph could not save the theme preference", error); }
}
