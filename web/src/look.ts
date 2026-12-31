export const themes = [
  { id: "night", name: "Night" }, { id: "day", name: "Day" }, { id: "paper", name: "Solarized" },
  { id: "nord", name: "Nord" }, { id: "monokai", name: "Monokai" }, { id: "contrast", name: "High contrast" },
] as const;

export type Look = { theme: string; size: number; wrap: boolean; files: number; result: number };
const usual: Look = { theme: "auto", size: 14, wrap: false, files: 220, result: 42 };

export function readLook(): Look {
  try {
    return { ...usual, ...(JSON.parse(localStorage.look ?? "{}") as Partial<Look>) };
  } catch {
    return usual;
  }
}

export function useIt(look: Look) {
  const light = matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.dataset.theme = look.theme === "auto" ? (light ? "day" : "night") : look.theme;
  document.documentElement.style.setProperty("--code-size", `${look.size}px`);
  try {
    localStorage.look = JSON.stringify(look);
  } catch {
    // the look lasts until the page closes
  }
}
