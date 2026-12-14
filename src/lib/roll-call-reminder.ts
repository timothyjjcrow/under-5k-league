import { escapeDiscordText } from "./discord-escape";

export type WaitingContact = {
  name: string;
  captain: boolean;
  mention: string | null;
  plain: string;
};

// A clipboard message doesn't have allowed_mentions. Only an account linked
// on the website can supply a real mention. Do not trust pasted names,
// unverified Discord handles, team names or the match-night label.
const safe = (s: string) => escapeDiscordText(s.replaceAll("@", "＠"), 80);

export function waitingContact(
  name: string,
  captain: boolean,
  contact?: { discordId: string | null; discordName: string | null },
): WaitingContact {
  const id = contact?.discordId;
  const mention = id && /^\d{17,20}$/.test(id) ? `<@${id}>` : null;
  const handle = contact?.discordName?.trim().replace(/^@+/, "");
  // Preserve unverified handles as text. Deliberately never emit an ASCII
  // @here or @everyone, including when pasted into the middle of a line.
  const plain = !mention && handle
    ? (/^(?:everyone|here)/i.test(handle) ? "＠" : "@") + safe(handle)
    : safe(name);
  return { name, captain, mention, plain };
}

export function rollCallDrafts(
  people: WaitingContact[],
  night: string,
  home: string,
  ping: boolean,
) {
  const intro = `Can you play ${safe(night)} each week? Lock in on Home at <${home}>.\n`;
  const chunks: string[] = [];
  let part = intro;
  for (const person of people) {
    const text = (ping && person.mention) || safe(person.name);
    if (part !== intro && part.length + text.length + 2 > 1950) {
      chunks.push(part);
      part = intro;
    }
    part += (part === intro ? "" : ", ") + text;
  }
  if (part !== intro) chunks.push(part);
  return chunks;
}
