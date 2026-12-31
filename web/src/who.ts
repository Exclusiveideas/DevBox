// The name that others see when you write together. It's asked once, and kept in this browser.
const key = "devbox name";
export const mostName = 30;

export const myName = () => localStorage.getItem(key) ?? "";
export function callMe(name: string) {
  localStorage.setItem(key, name.trim().slice(0, mostName));
}

/** One for each person, and none of them is the red of the running box. */
export const colours = ["#2f7fd6", "#1f9a68", "#b45ad0", "#c27a00", "#d1477f", "#0f97a8", "#7a72e0", "#7d8c1c"];

/** Gives each person here their own colour, and keeps it while they stay. */
export class Colours {
  private of = new Map<string, string>();
  for(site: string, people: string[]): string {
    for (const gone of this.of.keys()) if (!people.includes(gone)) this.of.delete(gone);
    for (const one of people) {
      if (this.of.has(one)) continue;
      const taken = new Set(this.of.values());
      this.of.set(one, colours.find((colour) => !taken.has(colour)) ?? colours[0]!);
    }
    return this.of.get(site) ?? colours[0]!;
  }
}
