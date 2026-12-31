import { Standing } from "../mascot/Duo";
import type { MascotArea } from "../mascot/settings";
import "../mascot/mascot.css";

/** Ferni: anlatımda yanında duran filiz. İş bitince sevinir. */
export function Ferni({ happy, area }: { happy: boolean; area?: MascotArea }) {
  if (area) return <Standing kind="ferni" area={area} happy={happy} />;
  return (
    <svg className="mascot ferni" viewBox="-86 -172 172 174" aria-hidden data-happy={happy ? "" : undefined}>
      <path className="m-limb" d="M-15 -20Q-16.5 -11.5 -15 -3h-7M15 -20Q16.5 -11.5 15 -3h7" />
      <path className="m-leaf" d="M-14 -95C-38.4 -94.2 -56.4 -123 -50 -152.7C-24.1 -143.2 -6.1 -114.4 -14 -95ZM14 -95C2.6 -116.6 20.6 -145.4 50 -152.7C52.9 -125.2 34.9 -96.4 14 -95ZM0 -95C-22.9 -108.3 -22.9 -145.3 0 -169C18.5 -145.3 18.5 -108.3 0 -95Z" />
      <path className="m-leaf-2" d="M-24 -95C-40.4 -82.2 -67.3 -93.1 -77.8 -116.7C-55.1 -123.2 -28.2 -112.4 -24 -95ZM24 -95C26.9 -115.6 53.8 -126.4 77.8 -116.7C66 -96.3 39.1 -85.5 24 -95Z" />
      <path className="m-jade" d="M-41-92H41C62-62 50-16 19-16H-19C-50-16-62-62-41-92Z" />
      <path className="m-leaf" d="M-41-101H41A7 7 0 0 1 48-94V-93A7 7 0 0 1 41-86H-41A7 7 0 0 1-48-93V-94A7 7 0 0 1-41-101Z" />
      {happy ? (
        <>
          <path className="m-line" d="M-22 -52Q-16.5 -61 -11 -52M11 -52Q16.5 -61 22 -52" />
          <path className="m-mouth" d="M-9 -45.5Q0 -37.5 9 -45.5Q0 -31.5 -9 -45.5Z" />
          <path className="m-limb" d="M-47 -62Q-72.1 -49.4 -81 -76" />
          <path className="m-limb" d="M47 -62Q72.1 -49.4 81 -76" />
        </>
      ) : (
        <>
          <ellipse className="m-ink" cx="-16.5" cy="-54" rx="7" ry="8.6" />
          <ellipse className="m-ink" cx="16.5" cy="-54" rx="7" ry="8.6" />
          <path className="m-mouth" d="M-6 -45.5Q0 -40.5 6 -45.5Q0 -40.5 -6 -45.5Z" />
          <path className="m-limb" d="M-47 -62Q-76.5 -62.5 -60 -38" />
          <path className="m-limb" d="M47 -62Q76.5 -62.5 60 -38" />
        </>
      )}
    </svg>
  );
}
