import { heroById } from "@/lib/heroes";
import { DOTA_ROLES } from "@/lib/roles";
import { LANES, type Lane, type RoomDraft, type RoomPool } from "@/lib/room-draft";
import { mapColors, type RoomMap } from "@/lib/room-map";
import { reviewTargets, type RoomNotes } from "@/lib/room-notes";
import type { RoomContext, RoomPerson, RoomSection, RoomSnapshot } from "@/lib/team-room";
import { RoomMapField } from "./room-map-field";
import { markDescription, RoomMapMark } from "./room-map-marks";

const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
const panel = "min-w-0 space-y-1.5 rounded-lg border border-line-soft bg-surface-2/40 p-3";
const hero = (id: number | null) => id === null ? "Open" : heroById(id)?.name ?? "Unknown hero";
const lane = (key: Lane) => LANES.find(l => l.key === key)?.label;
function player(people: RoomPerson[], id: string | null) {
  return id === null ? "Unassigned" : people.find(p => p.id === id)?.name ?? "Former player";
}

function Pool({ pool, people }: { pool: RoomPool; people: RoomPerson[] }) {
  const missing = people.filter(p => !pool.members.some(m => m.userId === p.id));
  const former = pool.members.filter(m => !people.some(p => p.id === m.userId));
  if (!pool.members.length) return <p>No hero pools saved.</p>;
  return (
    <div className={grid}>
      {pool.members.map(member => (
        <div key={member.userId} className={panel}>
          <h3 className="font-semibold">
            {former.includes(member) ? "Former player " + (former.indexOf(member) + 1) : player(people, member.userId)}
          </h3>
          <p className="text-muted">
            {member.positions.map(key => DOTA_ROLES.find(r => r.key === key)?.label).join(", ") || "Any role"}
            {" · "}{member.lanes.map(lane).join(", ") || "Any lane"}
          </p>
          <p>{member.heroes.map(hero).join(", ") || "No comfort picks"}</p>
        </div>
      ))}
      {!!missing.length && <p className="text-muted sm:col-span-2">No saved preferences · {missing.map(p => p.name).join(", ")}</p>}
    </div>
  );
}

function Draft({ draft, people }: { draft: RoomDraft; people: RoomPerson[] }) {
  return (
    <div className={grid}>
      {(["us", "them"] as const).map(side => {
        const ours = side === "us";
        const radiant = (draft.side === "radiant") === ours;
        const { picks, bans } = draft[side];
        return (
          <div key={side} className={panel}>
            <h3 className="font-semibold">
              {ours ? "Our team" : "Opponent"} · {radiant ? "Radiant" : "Dire"}
              {draft.first === side && <span className="text-accent"> · First pick</span>}
            </h3>
            <ul className="divide-y divide-line-soft">
              {DOTA_ROLES.map(({ key, short, label }, i) => (
                <li key={key} className="py-1">
                  <span className="text-muted">{short} {label} · </span>{hero(picks[i])}
                  {ours && <p>{player(people, draft.players[i])} · {lane(draft.lanes[i])}</p>}
                </li>
              ))}
            </ul>
            <p className="text-muted">Bans</p>
            <p>{bans.flatMap((id, i) => id === null ? [] : [`${i + 1}. ${hero(id)}`]).join(" · ") || "None"}</p>
          </div>
        );
      })}
    </div>
  );
}

function Note({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd dir="auto" className="whitespace-pre-wrap">{text || "—"}</dd>
    </div>
  );
}

function Notes({ notes, context, people }: { notes: RoomNotes; context: RoomContext; people: RoomPerson[] }) {
  const targets = reviewTargets(context, notes.reviews);
  return (
    <div className={grid}>
      <dl className={panel}>
        <Note label="Opponent tendencies" text={notes.scouting} />
        <Note label="Target bans and responses" text={notes.bans} />
        <Note label="Coaching notes" text={notes.coaching} />
        <Note label="Scrim notes" text={notes.scrim} />
      </dl>
      <div className={panel}>
        <h3 className="font-semibold">Prep checklist</h3>
        {notes.tasks.length ? (
          <ul className="space-y-2">
            {notes.tasks.map(task => (
              <li key={task.id}>
                <p className="text-muted">{task.done ? "Done" : "To do"} · {player(people, task.owner)}</p>
                <p dir="auto" className="whitespace-pre-wrap">{task.text}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted">No tasks</p>}
      </div>
      {notes.reviews.map(review => (
        <div key={review.gameId ?? ""} className={panel}>
          <h3 className="font-semibold">{targets.find(t => t.id === review.gameId)?.label} review</h3>
          <dl className="space-y-1.5">
            <Note label="Keep doing" text={review.keep} />
            <Note label="Change" text={review.change} />
            <Note label="Next practice" text={review.next} />
          </dl>
        </div>
      ))}
    </div>
  );
}

function TacticalMap({ marks }: RoomMap) {
  if (!marks.length) return <p>No map calls saved.</p>;
  return (
    <div className={grid}>
      <svg role="img" aria-label="Team map with numbered calls" viewBox="0 0 1000 1000"
        className="aspect-square w-full rounded-lg">
        <RoomMapField />
        {marks.map((mark, i) => <RoomMapMark key={i} mark={mark} number={i + 1} />)}
      </svg>
      <ol className="space-y-2">
        {marks.map((mark, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-full font-semibold text-[#091627]"
              style={{ backgroundColor: mapColors[mark.color] }}>{i + 1}</span>
            <div>
              <p className="text-muted">{markDescription(mark)} · {mark.color}</p>
              {mark.note && <p dir="auto" className="whitespace-pre-wrap">{mark.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Show all saved values in the conflicting section, including the ones
 * the editable selectors would otherwise keep behind disabled controls. */
export function RoomPreview({ tab, remote, people }: {
  tab: RoomSection; remote: RoomSnapshot; people: RoomPerson[];
}) {
  const { content, context } = remote;
  return (
    <div data-room-preview={tab} className="min-w-0 text-sm [overflow-wrap:anywhere]">
      {tab === "notes" && <Notes notes={content.notes} context={context} people={people} />}
      {tab === "pool" && <Pool pool={content.pool} people={people} />}
      {tab === "draft" && <Draft draft={content.draft} people={people} />}
      {tab === "map" && <TacticalMap marks={content.map.marks} />}
    </div>
  );
}
