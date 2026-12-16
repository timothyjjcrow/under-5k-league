import { memo, useId } from "react";

// A local schematic for discussing routes. Symmetric landmarks keep the two
// halves legible at phone sizes. No map tiles or private overlays leave the site.
const lanes = [
  "M126 866 Q90 810 90 722 L90 210 Q85 89 210 91 L782 91 Q846 86 876 136",
  "M134 866 L410 588 Q427 581 452 550 L550 449 Q571 424 598 399 L866 134",
  "M129 867 Q186 914 270 910 L801 910 Q912 910 910 787 L910 258 Q917 188 870 129",
];

const river = "M-35 155 Q65 209 88 216 C164 245 180 317 280 348 S396 410 454 460 " +
  "Q501 500 551 545 C644 648 684 622 752 690 S871 741 933 809 L1050 877";

const forests = [
  [38, 360], [26, 532], [40, 671], [39, 758],
  [165, 340], [206, 395], [173, 541], [253, 535], [182, 675], [252, 653], [346, 536],
  [405, 719], [331, 812], [462, 806], [535, 788], [640, 829], [770, 825],
  [558, 610], [632, 673], [500, 720], [796, 715], [150, 965], [333, 964], [491, 975], [658, 960],
];

const towers = [
  [91, 718], [91, 493], [91, 304], [221, 777], [298, 702], [417, 582],
  [285, 910], [514, 910], [795, 910], [122, 833], [168, 878],
];
const camps = [[245, 455], [339, 475], [272, 588], [163, 608], [415, 665], [580, 717], [702, 744], [735, 838]];
const paths = [
  "M89 411 Q126 499 201 463 T330 477 L406 570 L420 666 L535 708 L608 679 L711 740 L737 910",
  "M87 580 L157 609 L265 588 Q297 579 313 522 L369 404",
  "M181 906 L299 802 L412 782 L419 665 L532 551",
  "M149 784 L142 703 L256 582 M465 910 L501 860 L642 792 L741 842 L908 836",
  "M75 698 L149 705 M198 454 L244 349 M491 654 L547 678 L650 607",
];

function Symbols({ id }: { id: string }) {
  return (
    <defs>
      <radialGradient id={id + "glade"} cx="28%" cy="64%" r="77%">
        <stop stopColor="#265447" />
        <stop offset="1" stopColor="#112d32" />
      </radialGradient>
      <radialGradient id={id + "ash"} cx="70%" cy="32%" r="83%">
        <stop stopColor="#583b44" />
        <stop offset="1" stopColor="#302331" />
      </radialGradient>
      <linearGradient id={id + "stream"} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#15556e" />
        <stop offset=".5" stopColor="#35889b" />
        <stop offset="1" stopColor="#185470" />
      </linearGradient>
      <g id={id + "wood"}>
        <path d="M-35 14 -27 -19 -7 -27 29 -16 35 7 18 32 -20 30Z" fill="#06171b" opacity=".5" />
        <path d="M-25 10 -12 -28 1 12M-38 18 -27 -9 -19 18M1 16 19 -17 34 22M-17 26 1 -15 17 27" fill="#113730" />
        <path d="M-25 7 -12 -28 -13 -4M-38 18 -27 -9 -29 11M1 16 19 -17 16 4M-17 26 1 -15 -2 12" fill="#4a8265" />
      </g>
      <g id={id + "thorn"}>
        <path d="M-31 -19 -9 -26 31 -2 28 23 5 30 -36 16Z" fill="#180f20" opacity=".5" />
        <path d="M-36 18 -13 -24 -7 8 3 -13 18 -17 28 11 5 23Z" fill="#331f2a" />
        <path d="M-36 18 -13 -24 -16 4M-18 15 3 -13 -2 8M2 10 18 -17 12 2" fill="#8b5359" />
        <path d="M20 21 13 8 20 -9 21 5 34 -3 25 10Z" fill="#ae6b69" opacity=".6" />
      </g>
      <g id={id + "tower"} strokeLinejoin="round" strokeWidth="4">
        <circle r="15" fill="#0d1d28" stroke="#101822" />
        <path d="M-12 -10 -5 -7 0 -15 5 -7 12 -10 9 3 0 13 -9 3Z" fill="currentColor" stroke="#0a1522" />
        <path d="M0 -9 5 1 0 9 -5 1Z" fill="#172538" />
      </g>
      <g id={id + "pit"}>
        <path d="M-15 -35 -39 -5 -22 31 12 38 38 14 34 -21 8 -37Z" fill="#131525" stroke="#ad8d65" strokeWidth="4" />
        <path d="M-23 -18 -10 -9 0 -14 10 -9 23 -18 19 2 11 9 6 20 -6 20 -11 9 -19 2Z" fill="#efc181" />
        <path d="M-13 -3 -3 0 -6 5 -11 4 M13 -3 3 0 6 5 11 4" fill="#211c2b" />
      </g>
      <g id={id + "rune"}>
        <circle r="20" fill="#0f3549" stroke="#81dcff" strokeWidth="2" />
        <path d="M0 -14 9 0 0 14 -9 0Z" fill="#b7eeff" />
      </g>
      <g id={id + "camp"}>
        <circle r="13" fill="#1d232c" stroke="#cfb689" strokeWidth="2" />
        <path d="M0 -8 8 6 -8 6Z" fill="#cfb689" />
      </g>
      <g id={id + "base"}>
        <path d="M0 754 49 736 128 736 250 858 263 936 248 978 214 1000H0Z"
          fill="#101e2b" stroke="currentColor" strokeOpacity=".4" strokeWidth="6" />
        <path d="M1 786 111 769 230 888 220 998M7 944 60 913 115 970 74 1006"
          fill="none" stroke="currentColor" strokeOpacity=".22" strokeWidth="6" />
        <g transform="translate(104 897)">
          <circle r="51" fill="#131f2c" stroke="currentColor" strokeOpacity=".4" strokeWidth="3" />
          <circle r="42" fill="#131f2c" stroke="currentColor" strokeWidth="2" strokeDasharray="5 8" />
          <path d="M0 -35 24 1 0 35 -24 1Z" fill="currentColor" />
          <path d="M0 -35 3 5 -24 1 0 35 24 1 3 5Z" fill="#0e2431" opacity=".53" />
        </g>
      </g>
    </defs>
  );
}

/** Keep the static terrain outside the pen preview's render path. */
export const RoomMapField = memo(function RoomMapField() {
  const id = useId();
  return (
    <g aria-hidden="true" pointerEvents="none">
      <Symbols id={id} />
      <rect width="1000" height="1000" fill={"url(#" + id + "glade)"} />
      <path d={river + " V-30 H-35Z"} fill={"url(#" + id + "ash)"} />
      {[false, true].map(dire => (
        <g key={String(dire)} transform={dire ? "rotate(180 500 500)" : undefined}>
          <path d="M113 489 161 446 201 357 290 400 395 499 314 579 266 620 180 646 134 630Z
            M357 862 394 713 455 631 517 604 667 682 859 782 864 865 729 881 583 846Z"
            fill={dire ? "#64434d" : "#345d51"} stroke="#091c27" strokeWidth="14" opacity=".5" />
          <g fill="none" stroke="#af997a" strokeLinecap="round" opacity=".5">
            {paths.map(path => <path key={path} d={path} strokeWidth="10" />)}
          </g>
          {forests.map(([x, y], i) => (
            <use key={x + "-" + y} href={"#" + id + (dire ? "thorn" : "wood")}
              transform={"translate(" + x + " " + y + ") rotate(" + ((i * 17) % 53 - 26) + ")"} />
          ))}
          {camps.map(([x, y]) => <use key={x} href={"#" + id + "camp"} x={x} y={y} />)}
        </g>
      ))}
      <g strokeLinejoin="round" fill="none">
        {lanes.map(lane => (
          <g key={lane}>
            <path d={lane} stroke="#172532" strokeWidth="42" />
            <path d={lane} stroke="#8f7e67" strokeWidth="33" />
            <path d={lane} stroke="#d5be92" strokeWidth="14" opacity=".68" />
            <path d={lane} stroke="#eee0b5" strokeDasharray="4 25" strokeWidth="4" />
          </g>
        ))}
        <path d={river} stroke="#092335" strokeWidth="100" />
        <path d={river} stroke="#6998a9" strokeOpacity=".68" strokeWidth="82" />
        <path d={river} stroke={"url(#" + id + "stream)"} strokeWidth="72" />
        <path d={river} stroke="#b4e0e8" opacity=".37" strokeDasharray="40 13 26 89" strokeWidth="4" />
      </g>
      {[false, true].map(dire => (
        <g key={String(dire)} transform={dire ? "rotate(180 500 500)" : undefined} color={dire ? "#ff9893" : "#6ce5ae"}>
          <use href={"#" + id + "base"} />
          {towers.map(([x, y]) => <use key={x + "-" + y} href={"#" + id + "tower"} x={x} y={y} />)}
          <use href={"#" + id + "rune"} x="323" y="365" />
          <use href={"#" + id + "pit"} x="166" y="165" />
        </g>
      ))}
      <g fontWeight="700" fontSize="30" textAnchor="middle" fill="#f3efe1"
        stroke="#0d1927" strokeWidth="10" paintOrder="stroke" strokeLinejoin="round">
        <text x="520" y="57" letterSpacing="4">TOP</text>
        <text x="505" y="514" letterSpacing="4">MID</text>
        <text x="480" y="963" letterSpacing="4">BOT</text>
        <text fill="#91f9c3" x="122" y="975" letterSpacing="2">RADIANT</text>
        <text fill="#ffb9ac" x="879" y="44" letterSpacing="2">DIRE</text>
      </g>
      <rect x="3" y="3" width="994" height="994" fill="none" stroke="#f9edc7" strokeWidth="6" opacity=".21" />
    </g>
  );
});
