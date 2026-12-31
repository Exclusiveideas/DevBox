import type { Content } from "../../project/files.ts";
import { choose, readings, type Entry, type Place } from "../../project/github.ts";
import { gather } from "../../project/zip.ts";

/** Why a project on GitHub couldn't be opened, in words for the person who asked. */
export class NotOpened extends Error {}

const address = (parts: string) => parts.split("/").map(encodeURIComponent).join("/");

async function treeOf({ owner, name }: Place, branch: string): Promise<{ tree: Entry[]; truncated?: boolean } | null> {
  const answer = await fetch(`https://api.github.com/repos/${owner}/${name}/git/trees/${address(branch)}?recursive=1`);
  if (answer.ok) return answer.json() as Promise<{ tree: Entry[]; truncated?: boolean }>;
  if (answer.status === 403 || answer.status === 429) throw new NotOpened("GitHub lets each internet connection open 60 projects an hour, and yours has had that many. Try again a little later.");
  if (answer.status === 409) throw new NotOpened("That project on GitHub is still empty.");
  if (answer.status >= 500) throw new NotOpened("GitHub isn't answering right now. Try again in a moment.");
  return null;
}

/**
 * Gets the files straight from GitHub, so our server never hears about it. A list of what's
 * there comes first, and then only the files that fit in a project.
 */
export async function fromGitHub(place: Place, onStep: (done: number, of: number) => void): Promise<{ files: Map<string, Content>; left: string[]; name: string }> {
  try {
    for (const { branch, folder } of readings(place.rest)) {
      const found = await treeOf(place, branch);
      if (!found) continue;
      const { files: wanted, left } = choose(found.tree, folder);
      if (!wanted.length) {
        if (folder && place.rest.length > 1) continue;
        throw new NotOpened("There are no files there that DevBox can open.");
      }
      const got: [string, Uint8Array][] = [];
      const waiting = wanted.map((one, at) => ({ ...one, at }));
      let done = 0;
      onStep(0, wanted.length);
      const work = async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          const answer = await fetch(`https://raw.githubusercontent.com/${place.owner}/${place.name}/${address(branch)}/${address(next.from)}`);
          if (!answer.ok) throw new NotOpened("GitHub stopped sending the files. Try again in a moment.");
          got[next.at] = [next.path, new Uint8Array(await answer.arrayBuffer())];
          onStep(++done, wanted.length);
        }
      };
      await Promise.all(Array.from({ length: 8 }, work));
      return { files: gather(got, left, false), left, name: folder ? folder.split("/").at(-2)! : place.name };
    }
  } catch (error) {
    if (error instanceof NotOpened) throw error;
    throw new NotOpened("DevBox can't reach GitHub. Check your internet connection, then try again.");
  }
  throw new NotOpened("There's no such public project on GitHub. If it's private, download it from GitHub as a zip file and open that here.");
}
