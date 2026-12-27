import type { Translate } from "../i18n";

/** Daha çok dosya yeri isteyenin yazacağı adres. Boş bırakılırsa cümle adressiz kurulur. */
export const CONTACT: string = "info@mindfern.app";

/** Dosya yeri dolunca söylenen: neden sınır var, daha çoğu için ne yapılır. */
export const roomNote = (t: Translate, contact = CONTACT) => `${t("files.limit")} ${contact ? t("files.more.at", { address: contact }) : t("files.more")}`;
