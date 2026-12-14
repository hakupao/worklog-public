import { hmOf, jstDate, mdOf } from "../predict/time";

/** Header / 运行情报 / rows: MAC, WIN, or the last "-"/"_"/"." part of the name in capitals, at most 3 characters (the column fits "MAC")
 *  (studio-dev → DEV). The rows' machine column is sized for "MAC"; a full name like STUDIO-DEV ran into the
 *  next column. The full name stays in the data and in the session drawer. */
export const machineLabel = (name: string) => {
  if (/^mac/i.test(name)) return "MAC";
  if (/^win/i.test(name)) return "WIN";
  const tail = name.split(/[-_.\s]+/).filter(Boolean).pop() ?? "";
  return tail.slice(0, 3).toUpperCase();
};
/** A collection time: HH:MM when it is today in Tokyo, M/D HH:MM otherwise (assumption 1). */
export const seenText = (ms: number, today: string) => (jstDate(ms) === today ? hmOf(ms) : `${mdOf(jstDate(ms))} ${hmOf(ms)}`);
