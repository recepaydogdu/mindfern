import { useEffect, useRef, useState } from "react";
import type { system as realSystem } from "../shell/system";

/** Kendiliğinden denetleme açık mı? */
export const UPDATES = "updates";
/** Yenilikleri en son gösterilen sürüm. */
export const SEEN_VERSION = "seenVersion";
const FIRST = 15_000;
const DAY = 86_400_000;

export const PROBLEMS = ["offline", "missing", "place", "unsafe", "unsaved", "other"] as const;
export type UpdateProblem = (typeof PROBLEMS)[number];

export interface UpdateState {
  /** Yeni sürüm bulunduysa adı ve yayında yazan yenilikleri. */
  found?: { version: string; changes: unknown };
  step: "rest" | "checking" | "current" | "loading" | "ready" | "installing";
  percent: number;
  problem?: UpdateProblem;
}

export interface UpdateControl {
  state: UpdateState;
  check: () => void;
  load: () => void;
  install: () => void;
}

const problemOf = (error: unknown) => PROBLEMS.find((each) => each === error) ?? "other";

/** `save` her şeyi yazar; yazılamazsa `false` döner ve kurulum başlamaz. */
export function useUpdates({ updates }: Pick<typeof realSystem, "updates">, auto: boolean, save: () => Promise<boolean>): UpdateControl {
  const [state, setState] = useState<UpdateState>({ step: "rest", percent: 0 });
  const busy = useRef(false);
  const latest = useRef(state);
  latest.current = state;
  const work = async (step: UpdateState["step"], failed: UpdateState["step"], job: () => Promise<Partial<UpdateState>>, quiet = false) => {
    if (busy.current) return;
    busy.current = true;
    setState((now) => ({ ...now, step, percent: 0, problem: undefined }));
    try {
      const change = await job();
      setState((now) => ({ ...now, ...change }));
    } catch (error) {
      if (!quiet) console.error("Güncelleme olmadı", error);
      setState((now) => ({ ...now, step: failed, problem: quiet ? undefined : problemOf(error) }));
    } finally {
      busy.current = false;
    }
  };
  // İndirilmiş sürüm beklerken yeniden sorulmaz.
  const check = (quiet = false) =>
    latest.current.step === "ready"
      ? Promise.resolve()
      : work("checking", "rest", async () => {
          const found = (await updates.check()) ?? undefined;
          return { found, step: found ? "rest" : "current" };
        }, quiet);
  const again = useRef(check);
  again.current = check;
  useEffect(() => {
    if (!auto) return;
    // Açılışı yavaşlatmasın diye biraz sonra; internet yoksa sessiz kalır.
    const first = setTimeout(() => void again.current(true), FIRST);
    const daily = setInterval(() => void again.current(true), DAY);
    return () => {
      clearTimeout(first);
      clearInterval(daily);
    };
  }, [auto]);
  return {
    state,
    check: () => void check(),
    load: () =>
      void work("loading", "rest", async () => {
        await updates.load((percent) => setState((now) => ({ ...now, percent })));
        return { step: "ready" };
      }),
    install: () =>
      void work("installing", "ready", async () => {
        if (!(await save())) throw "unsaved";
        await updates.install();
        // Uygulama kapanıp yenisi açılana kadar düğme kapalı kalır.
        return { step: "installing" };
      }),
  };
}
