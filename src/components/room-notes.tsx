"use client";

import { useRef, useState } from "react";
import Link from "@/components/app-link";
import { Badge, Button, Card, CardBody, CardHeader, textLink } from "@/components/ui";
import {
  noteLimits, parseRoomNotes, reviewTargets, roomTaskGroups, withReview,
  type RoomNotes, type RoomReview, type RoomTask,
} from "@/lib/room-notes";
import type { RoomContext, RoomPerson } from "@/lib/team-room";
import { cn } from "@/lib/utils";

type Props = {
  value: RoomNotes;
  onChange: (next: RoomNotes) => void;
  people: RoomPerson[];
  viewerId: string;
  onTaskDraft: (pending: boolean) => void;
  context: RoomContext;
};
type Page = "scouting" | "practice" | "review";
type Field = "scouting" | "bans" | "coaching" | "scrim" | "keep" | "change" | "next";

const fieldClass = "min-h-11 min-w-0 w-full max-w-full rounded-lg border border-line bg-bg/60 px-3 py-2 text-base text-fg placeholder:text-muted/80 focus:border-accent focus:outline-2 focus:outline-accent/30";
const privateText = { autoComplete: "off", autoCorrect: "off", spellCheck: false } as const;
const control = "min-h-11 sm:min-h-10";

function Entry({ field, label, prompt, value, change, review }: {
  field: Field; label: string; prompt: string; value: string;
  change: (text: string) => void; review?: boolean;
}) {
  const limit = review ? noteLimits.review : noteLimits.text;
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span aria-hidden className={cn("text-xs tabular-nums", value.length >= limit ? "text-accent" : "text-muted")}>
          {value.length}/{limit}
        </span>
      </span>
      <textarea key={field} {...privateText} data-room-note={field} rows={review ? 3 : 5}
        className={cn(fieldClass, "block resize-y")} placeholder={prompt} value={value}
        maxLength={limit} onChange={e => change(e.currentTarget.value)} />
    </label>
  );
}

function newTask(text: string): RoomTask {
  return { id: crypto.getRandomValues(new Uint32Array(4)).join("-"), text, owner: null, done: false };
}

function TaskRow({ task, people, number, update, remove, claim }: {
  task: RoomTask; people: RoomPerson[]; number: number;
  update: (next: RoomTask) => void; remove: () => void; claim?: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  // A user may erase the title to replace it. Keep the old title until
  // there's real text again, including if they leave the field empty.
  const [blank, setBlank] = useState<string | null>(null);
  const absent = task.owner && !people.some(p => p.id === task.owner);
  return (
    <li data-task-row="" className="min-w-0 rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input type="checkbox" data-task-done="" className="size-5 shrink-0 accent-accent" checked={task.done}
          onChange={e => update({ ...task, done: e.currentTarget.checked })} />
        <span dir="auto" className={cn("min-w-0 whitespace-pre-wrap font-medium", task.done && "text-muted line-through")}>
          {task.text}
        </span>
      </label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <select data-task-owner="" aria-label={"Assign task " + number} className={cn(fieldClass, "flex-1 basis-32")}
          value={task.owner ?? ""} onChange={e => update({ ...task, owner: e.currentTarget.value || null })}>
          <option value="">Unassigned</option>
          {absent && <option value={task.owner!} disabled>Former player</option>}
          {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {claim && <Button type="button" size="sm" variant="secondary" className={control}
          data-task-claim="" onClick={claim}>Assign to me</Button>}
        <Button type="button" size="sm" variant="ghost" className={control} data-task-remove=""
          aria-expanded={confirm} aria-label={(confirm ? "Keep task " : "Remove task ") + number}
          onClick={() => setConfirm(!confirm)}>{confirm ? "Keep" : "Remove"}</Button>
      </div>
      {confirm && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-sm">Remove this task?</span>
          <Button type="button" size="sm" variant="danger" className={control} data-task-confirm="" onClick={remove}>Remove task</Button>
        </div>
      )}
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm text-info hover:underline">
          Edit task <span className="sr-only">{number}</span>
        </summary>
        <input type="text" {...privateText} data-task-text="" className={fieldClass}
          aria-label={"Task " + number + " title"} placeholder="Enter a new title"
          maxLength={noteLimits.task} value={blank ?? task.text}
          onBlur={() => setBlank(null)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          onChange={e => {
            const text = e.currentTarget.value;
            setBlank(text.trim() ? null : text);
            if (text.trim()) update({ ...task, text });
          }} />
      </details>
    </li>
  );
}

const filters = [["all", "All"], ["mine", "Mine"], ["open", "Open"], ["unclaimed", "Needs owner"]] as const;

function Checklist({ tasks, people, kind, change, viewerId, onTaskDraft }: Pick<Props, "viewerId" | "onTaskDraft"> & {
  tasks: RoomTask[]; people: RoomPerson[]; kind: RoomContext["kind"];
  change: (tasks: RoomTask[]) => boolean;
}) {
  const [title, setTitle] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<(typeof filters)[number][0]>("all");
  const roster = people.map(person => person.id);
  const member = roster.includes(viewerId);
  const groups = roomTaskGroups(tasks, roster, viewerId);
  const visible = groups[filter];
  const draft = (text: string) => {
    setTitle(text);
    onTaskDraft(!!text.trim());
  };
  const done = tasks.filter(task => task.done).length;
  const full = tasks.length >= noteLimits.tasks;
  const add = () => {
    if (!title.trim() || full) return;
    if (change([...tasks, newTask(title)])) {
      draft("");
      setFilter("all");
      input.current?.focus();
    }
  };
  const prep = kind === "scrim"
    ? ["Agree on a practice goal", "Choose a lane matchup to test", "Pick a replay to review together"]
    : ["Confirm roles and lane partners", "Check first-phase bans", "Plan opening vision and rune calls"];

  return (
    <Card className="min-w-0">
      <CardHeader title="Prep checklist" action={
        <Badge tone={done && done === tasks.length ? "success" : "neutral"} role="status">
          {done} of {tasks.length} done
        </Badge>
      } />
      <CardBody className="space-y-3">
        {tasks.length > 0 && (
          <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <div className="h-full bg-success" style={{ width: 100 * done / tasks.length + "%" }} />
          </div>
        )}
        {(!full || title) && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="text" ref={input} {...privateText} data-task-new="" aria-label="New task"
              className={cn(fieldClass, "flex-1 basis-40")} placeholder="What needs doing?" maxLength={noteLimits.task}
              value={title} onChange={e => draft(e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  add();
                }
              }} />
            {title && <Button type="button" variant="ghost" onClick={() => { draft(""); input.current?.focus(); }}>Clear</Button>}
            <Button type="button" data-task-add="" variant="accent" disabled={full || !title.trim()} onClick={add}>Add task</Button>
          </div>
        )}
        {full ? <p className="text-xs text-muted">Remove a task before adding another. Each checklist holds {noteLimits.tasks}.</p>
          : title && <p className="text-xs text-muted">Press Enter or Add task to put this on the team checklist.</p>}
        {tasks.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter tasks">
            {filters.map(([key, label]) => (key === "mine" && !member) ? null : (
              <Button type="button" key={key} size="sm" className={control} data-task-filter={key}
                variant={key === filter ? "selected" : "secondary"} aria-pressed={key === filter}
                onClick={() => setFilter(key)}>{label} · {groups[key].length}</Button>
            ))}
          </div>
        )}
        {tasks.length > 0 && !visible.length && <p role="status" className="text-sm text-muted">
          No tasks in this view. Choose All to see the full checklist.
        </p>}
        {tasks.length ? (
          <ul className="space-y-2">
            {visible.map((task, index) => (
              <TaskRow key={task.id} task={task} people={people} number={index + 1}
                claim={member && groups.unclaimed.includes(task) ? () => {
                  if (change(tasks.map(t => t.id === task.id ? { ...task, owner: viewerId } : t))) {
                    if (filter === "unclaimed") setFilter("mine");
                  }
                } : undefined}
                update={next => change(tasks.map(t => t.id === task.id ? next : t))}
                remove={() => {
                  if (change(tasks.filter(t => t.id !== task.id))) input.current?.focus();
                }} />
            ))}
          </ul>
        ) : (
          <div className="space-y-2 rounded-xl border border-dashed border-line px-3 py-3">
            <p className="text-sm font-medium">Start with a few essentials</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {prep.map(text => <li key={text}>{text}</li>)}
            </ul>
            <Button type="button" variant="secondary" data-task-starter="" onClick={() => change(prep.map(newTask))}>
              Add all three
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

const pages = [["scouting", "Scouting"], ["practice", "Practice"], ["review", "Review"]] as const;
const sections = {
  scouting: [
    ["scouting", "Opponent tendencies", "Comfort picks, lane swaps and early rotations…"],
    ["bans", "Target bans and responses", "Which heroes do we take away? What if they ban our first pick?"],
  ],
  practice: [
    ["coaching", "Coaching notes", "One call, timing or team habit to work on…"],
    ["scrim", "Scrim notes", "What did we test? What should we try in the next lobby?"],
  ],
} as const;

const prompts = [
  ["keep", "Keep doing", "What worked? Include a replay time to revisit."],
  ["change", "Change", "Which decision would we make differently?"],
  ["next", "Next practice", "One specific action for the team…"],
] as const;

export function RoomNotesEditor(props: Props) {
  return <Notebook key={props.context.key} {...props} />;
}

function Notebook({ value, people, context, onChange, viewerId, onTaskDraft }: Props) {
  const [page, setPage] = useState<Page>("scouting");
  const [selection, setSelection] = useState<string | null>(null);
  const [error, setError] = useState("");
  const games = reviewTargets(context, value.reviews);
  const target = games.find(g => g.id === selection);
  const review: RoomReview = value.reviews.find(r => r.gameId === selection) ??
    { gameId: selection, keep: "", change: "", next: "" };
  const actions = review.next.trim();
  const onList = value.tasks.some(t => t.text.trim() === actions);
  const canAdd = !!actions && actions.length <= noteLimits.task && !/[\n\t\u2028\u2029]/u.test(actions);
  const occupied = value.reviews.some(r => r.gameId === selection);
  const limit = value.reviews.length >= noteLimits.reviews && !occupied;
  const change = (notes: RoomNotes) => {
    const checked = parseRoomNotes(notes);
    if (!checked) {
      setError("This edit didn’t fit. Use plain text and keep the notebook under 80 KB.");
      return false;
    }
    setError("");
    onChange(checked);
    return true;
  };
  const hasText = (name: Page) => name === "review" ? value.reviews.length > 0 :
    sections[name].some(([key]) => !!value[key]);

  return (
    <div data-room-notes="" className="grid min-w-0 items-start gap-4 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
      onPaste={event => {
        // Browsers silently crop pasted text at maxLength and strip line breaks from inputs.
        const field = event.target;
        if (!(field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === "text"))) return;
        const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
        const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
        const available = field.maxLength - field.value.length + selected;
        if (field instanceof HTMLInputElement && /[\n\t\u2028\u2029]/u.test(pasted)) {
          event.preventDefault();
          setError("Paste one task at a time on a single line.");
        } else if (pasted.length > available) {
          event.preventDefault();
          setError(`That paste is too long. This field has room for ${available} more characters.`);
        } else setError("");
      }}>
      {error && <p role="alert" className="rounded-lg border border-danger/50 bg-danger/10 p-3 text-sm text-danger-soft lg:col-span-2">{error}</p>}
      <Card className="min-w-0">
        <CardHeader title="Strategy notes" subtitle={context.opponent ? "Facing " + context.opponent : context.label} />
        <CardBody className="space-y-4">
          <div role="group" aria-label="Notebook pages" className="flex flex-wrap gap-1.5">
            {pages.map(([key, label]) => (
              <Button type="button" size="sm" key={key} variant={page === key ? "selected" : "secondary"}
                className={cn(control, "px-2")} data-notes-view={key} aria-pressed={page === key} onClick={() => setPage(key)}>
                {label}
                {hasText(key) && <span className="size-1.5 rounded-full bg-current"><span className="sr-only">Has notes</span></span>}
              </Button>
            ))}
          </div>
          {page === "review" ? <>
            <div role="group" aria-label="Review a game or the whole plan" className="flex flex-wrap gap-1.5">
              {games.map(game => (
                <Button type="button" size="sm" key={game.id ?? ""} variant={selection === game.id ? "accent" : "ghost"}
                  className={cn(control, "h-auto max-w-full whitespace-normal py-1 sm:h-auto")} aria-pressed={selection === game.id}
                  data-review-game={game.id ?? "summary"} onClick={() => setSelection(game.id)}>
                  {game.label}
                  {value.reviews.some(r => r.gameId === game.id) && <>
                    <span aria-hidden>✓</span><span className="sr-only">Has notes</span>
                  </>}
                </Button>
              ))}
            </div>
            {!context.games.length && context.kind !== "general" && (
              <p className="text-sm text-muted">You can review the whole session now. Individual games appear after import.</p>
            )}
            {target?.href && (
              <Link href={target.href} className={textLink("inline-flex min-h-11 items-center text-sm")}>
                Open {target.label} →
              </Link>
            )}
            {!target ? <p role="status" className="text-sm text-muted">Choose another review to continue.</p>
              : limit ? <p role="status" className="text-sm text-muted">Clear an old review before starting another.</p>
              : <div key={target.id ?? ""} className="space-y-3">
                {prompts.map(([key, label, prompt]) => (
                  <Entry key={key} field={key} label={label} prompt={prompt} value={review[key]} review
                    change={text => change(withReview(value, { ...review, [key]: text }))} />
                ))}
                {actions && (onList ? <p role="status" className="text-sm text-success">On the prep checklist</p>
                  : canAdd ? <Button type="button" variant="secondary" data-note-follow-up=""
                    disabled={value.tasks.length >= noteLimits.tasks}
                    onClick={() => change({ ...value, tasks: [...value.tasks, newTask(actions)] })}>
                    Add to checklist
                  </Button>
                  : <p className="text-xs text-muted">Use one line of up to {noteLimits.task} characters to turn this into a task.</p>)}
              </div>}
          </> : sections[page].map(([key, label, prompt]) => (
            <Entry key={key} field={key} label={label} prompt={prompt} value={value[key]}
              change={text => change({ ...value, [key]: text })} />
          ))}
        </CardBody>
      </Card>
      <Checklist tasks={value.tasks} kind={context.kind} people={people} viewerId={viewerId} onTaskDraft={onTaskDraft}
        change={tasks => change({ ...value, tasks })} />
    </div>
  );
}
