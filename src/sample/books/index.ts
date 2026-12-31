import type { Area } from "../area";
import type { WriteBook } from "../book";

/** Her alanın yazısı ayrı parçadır: ilk ekran için yalnız açılan alanınki iner. */
const BOOKS: Record<Area, () => Promise<{ book: WriteBook }>> = {
  work: () => import("./work"),
  study: () => import("./learn"),
  teach: () => import("./teach"),
  personal: () => import("./personal"),
};
export const bookOf = async (area: Area): Promise<WriteBook> => (await BOOKS[area]()).book;
