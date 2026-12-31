import type { Documents } from "../editor/documents";
import type { StoredBlock } from "../editor/format";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { VoicePlace } from "./recorder";

interface Places {
  space: Pick<Workspace, "isLive" | "content">;
  documents: Pick<Documents, "update" | "insertAfter" | "append">;
}

/** Sayfa yazılabilir hâlde mi? Yazısı önceden okunur: yazarken beklenmez, sayfa o arada çöpe atılıp ses de onunla gitmez. */
async function isOpen({ space }: Places, page: string): Promise<boolean> {
  if (space.isLive(page)) await space.content(page).catch(() => {});
  return space.isLive(page);
}

/** Kaydı bloğuna koyar; blok silinmişse sayfanın sonuna, sayfa da yoksa `create` ile açılana. */
export async function placeVoice(tools: Places, { page, block }: VoicePlace, props: Record<string, Json>, create: () => string): Promise<VoicePlace> {
  const { documents } = tools;
  if ((await isOpen(tools, page)) && (await documents.update(page, block, props))) return { page, block };
  const place = { page: (await isOpen(tools, page)) ? page : create(), block: crypto.randomUUID() };
  await documents.append(place.page, [{ id: place.block, type: "audio", props }]);
  return place;
}

/** Yazıya çevrilen parçayı, duran son parçanın altına koyar. Yeni sayfa açılırsa `now.page` odur. */
export async function placePart(tools: Places, now: { page: string; blocks: string[] }, block: StoredBlock, create: () => string) {
  const { documents } = tools;
  let found = false;
  // Son parça bu arada silindiyse ondan önceki kalan parçanın altına konur.
  if (await isOpen(tools, now.page)) for (const after of now.blocks.toReversed()) if ((found = await documents.insertAfter(now.page, after, [block]))) break;
  if (!found) {
    if (!(await isOpen(tools, now.page))) now.page = create();
    await documents.append(now.page, [block]);
  }
  now.blocks.push(block.id);
}
