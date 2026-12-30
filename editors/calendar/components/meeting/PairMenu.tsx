/** What lies over the picture while two people see each other. */
import type { Corner, PairView } from "../../lib/call/call-layout.js";
import { useSmallPicture } from "../../lib/call/pair-view.js";
import { Icon, type IconName } from "../icons.js";

function MenuItem({
  icon,
  label,
  pressed,
  className = "",
  onClick,
}: {
  icon: IconName;
  className?: string;
  label: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`grid size-10 place-items-center rounded-full hover:bg-white/20 aria-pressed:bg-white/20! ${className}`}
    >
      <Icon name={icon} />
    </button>
  );
}

export type FullScreen = {
  can: boolean;
  isFull: boolean;
  toggle: () => void;
};

/** How the two look at each other. */
export function PairMenu({
  shown,
  view,
  onView,
  isUpright,
  isWhole,
  fullScreen,
}: {
  shown: boolean;
  view: PairView;
  onView: (change: Partial<PairView>) => void;
  /** The stage of a phone: two of one size stand one above the other. */
  isUpright: boolean;
  /** Whether all of the large picture shows now. */
  isWhole: boolean;
  fullScreen: FullScreen;
}) {
  return (
    <div
      data-over-picture=""
      role="toolbar"
      aria-label="How you see each other"
      className={`absolute top-3 right-3 z-20 flex rounded-full bg-black/60 p-1 text-white transition-opacity duration-200 max-sm:top-2! max-sm:right-2! ${shown ? "" : "pointer-events-none opacity-0"}`}
    >
      <MenuItem
        icon="swap"
        label="Swap the pictures"
        onClick={() => onView({ swapped: !view.swapped })}
      />
      <MenuItem
        icon={view.halves ? "smallOver" : "halves"}
        className={isUpright && !view.halves ? "[&>svg]:rotate-90" : ""}
        label={view.halves ? "One large" : "Both the same size"}
        onClick={() => onView({ halves: !view.halves })}
      />
      <MenuItem
        icon="whole"
        label="Show the whole picture"
        pressed={isWhole}
        onClick={() => onView({ whole: !isWhole })}
      />
      {fullScreen.can && (
        <MenuItem
          icon="fullScreen"
          label="Full screen"
          pressed={fullScreen.isFull}
          onClick={fullScreen.toggle}
        />
      )}
    </div>
  );
}

/** Lies on the small picture: a press swaps the two, dragging moves it. */
export function SmallPictureButton({
  name,
  corner,
  onCorner,
  onSwap,
}: {
  name: string;
  corner: Corner;
  onCorner: (corner: Corner) => void;
  onSwap: () => void;
}) {
  const press = useSmallPicture(corner, onCorner, onSwap);
  return (
    <button
      type="button"
      aria-label={`Enlarge: ${name}. The arrow keys move it to another corner.`}
      title="Click to enlarge, drag to move"
      {...press}
      className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
    />
  );
}
