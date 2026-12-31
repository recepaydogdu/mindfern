import { dayId } from "../editor/dates";
import { starterOf } from "../samples/starter";
import type { Workspace } from "../store/workspace";
import { pagesIn, planExam, readCards, readExam, savePlan } from "../study/exam";
import { buildBlank } from "./blank";
import { buildLearn } from "./learn";
import type { Options, Starter } from "./parts";
import { buildPersonal } from "./personal";
import { buildTeach } from "./teach";
import { buildWork } from "./work";

export type { Options, Starter } from "./parts";

/** Seçilen tür; `role` yalnız eğitimde okunur, yazılmamışsa öğrenendir. */
export interface Choice {
  kind: "work" | "study" | "personal" | "blank";
  role?: "learn" | "teach";
}

/** Seçilen türün örnek takımı. Kimlikleri her çağrıda yenidir; yeniden denemede `prepareStarter`ın sonucu saklanır, bu yeniden çağrılmaz. */
export function buildStarter({ kind, role }: Choice, options: Options): Starter {
  if (kind === "work") return buildWork(options);
  if (kind === "study") return role === "teach" ? buildTeach(options) : buildLearn(options);
  return kind === "personal" ? buildPersonal(options) : buildBlank(options);
}

/**
 * Örnek sınavın kartlarını günlere dağıtır. Takım yazıldıktan sonra, alan açıkken bir kez çağrılır; çağrılmazsa ana sayfa
 * kartları ders notu ilk açılana dek göstermez. İkinci kez çağrılırsa bir şey değişmez.
 */
export async function dealStarterCards(space: Workspace, now = new Date()): Promise<void> {
  const today = dayId(now);
  for (const page of space.livePages()) {
    const exam = starterOf(page)?.exam === undefined ? undefined : readExam(page);
    if (!exam || exam.day < today) continue;
    const { cards } = await readCards(space, pagesIn(space, page.id, today), () => "", today);
    savePlan(space, planExam(space, exam, today, cards));
  }
}
