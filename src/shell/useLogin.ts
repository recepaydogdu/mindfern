import { useEffect, useState } from "react";
import type { LoginState, system as realSystem } from "./system";

/** Girişte başlatmanın durumu; kullanıcı Sistem Ayarları'nda değiştirip dönebilir. */
export function useLogin({ login }: Pick<typeof realSystem, "login">, wanted: boolean) {
  const [state, setState] = useState<LoginState>();
  useEffect(() => {
    if (!wanted) return;
    const read = () => void login.state().then(setState, () => setState("unsupported"));
    read();
    addEventListener("focus", read);
    return () => removeEventListener("focus", read);
  }, [login, wanted]);
  return { state, set: async (on: boolean) => setState(await login.set(on)) };
}
