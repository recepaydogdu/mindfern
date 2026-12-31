import { buildLearn } from "../../starters/learn";
import { short, type WriteBook } from "../book";

/** GEÇİCİ: uygulamadaki kısa takım. Dolu defter yazılınca bütünüyle onunla değişir; biçimi `../book.ts` başında. */
export const book: WriteBook = (options) => short(buildLearn(options));
