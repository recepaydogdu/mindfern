import { dayDate, dayId } from "../editor/dates";

export const monthName = (month: string, language: string) =>
  new Intl.DateTimeFormat(language, { month: "long", year: "numeric" }).format(dayDate(`${month}-01`));

export const moveMonth = (month: string, by: number) => {
  const date = dayDate(`${month}-01`);
  return dayId(new Date(date.getFullYear(), date.getMonth() + by, 1, 12)).slice(0, 7);
};
