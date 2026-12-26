import { useId, useState, type KeyboardEvent } from "react";
import type { CalendarMember } from "../lib/api.js";
import { IconButton, Avatar, Input } from "./ui.js";

export type Guest = { id: string; name: string; email: string | null };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const guestFromEmail = (email: string): Guest => ({
  id: `mailto:${email.toLowerCase()}`,
  name: email.toLowerCase(),
  email: email.toLowerCase(),
});

export function PeoplePicker({
  members,
  guests,
  organizerId,
  busy,
  onChange,
}: {
  members: CalendarMember[];
  guests: Guest[];
  organizerId: string;
  /** What keeps a guest from coming, by guest id. */
  busy: ReadonlyMap<string, string>;
  onChange: (guests: Guest[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();

  const text = query.trim().toLowerCase();
  const suggestions: Guest[] = members
    .filter((member) => !guests.some((guest) => guest.id === member.id))
    .filter(
      (member) =>
        member.name.toLowerCase().includes(text) ||
        member.email?.includes(text),
    )
    .slice(0, 6);
  if (
    EMAIL.test(text) &&
    ![...suggestions, ...guests].some((person) => person.email === text)
  ) {
    suggestions.push(guestFromEmail(text));
  }

  function add(person: Guest) {
    onChange([...guests, person]);
    setQuery("");
    setActive(0);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setOpen(true);
      setActive(
        (active + step + suggestions.length) % Math.max(1, suggestions.length),
      );
    } else if ((event.key === "Enter" || event.key === ",") && text) {
      event.preventDefault();
      const person = suggestions[active] ?? suggestions[0];
      if (person) add(person);
    } else if (event.key === "Escape" && open) {
      event.stopPropagation();
      event.preventDefault();
      setOpen(false);
    }
  }

  const expanded = open && suggestions.length > 0;
  return (
    <div>
      <div className="relative">
        <Input
          role="combobox"
          aria-label="Add guests"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
          autoComplete="off"
          placeholder="Name or email address"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {expanded && (
          <ul
            id={listId}
            role="listbox"
            className="cal-pop absolute inset-x-0 top-11 z-10 rounded-xl bg-(--cal-raised) py-1 shadow-(--cal-shadow)"
          >
            {suggestions.map((person, index) => (
              <li
                key={person.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                // Keeps the focus, so the list stays open until the choice lands.
                onPointerDown={(event) => event.preventDefault()}
                onPointerEnter={() => setActive(index)}
                onClick={() => add(person)}
                className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm ${index === active ? "bg-(--cal-hover)" : ""}`}
              >
                <Avatar
                  id={person.id}
                  name={person.name}
                  className="size-7 text-[11px]"
                />
                <span className="min-w-0 truncate">
                  {person.id.startsWith("mailto:")
                    ? `Invite ${person.name}`
                    : person.name}
                </span>
                {person.email && person.email !== person.name && (
                  <span className="ml-auto truncate text-xs text-(--cal-dim)">
                    {person.email}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {guests.length > 0 && (
        <ul className="mt-3 space-y-1">
          {guests.map((guest) => (
            <li
              key={guest.id}
              className="flex items-center gap-3 rounded-xl py-1 pl-1 text-sm"
            >
              <Avatar id={guest.id} name={guest.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{guest.name}</span>
                <span className="block truncate text-xs text-(--cal-dim)">
                  {guest.id === organizerId
                    ? "Organizer"
                    : (busy.get(guest.id) ?? "")}
                </span>
              </span>
              {guest.id !== organizerId && (
                <IconButton
                  icon="close"
                  label={`Remove ${guest.name}`}
                  className="size-8 text-sm"
                  onClick={() =>
                    onChange(guests.filter((item) => item.id !== guest.id))
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
