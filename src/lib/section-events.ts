/** Window and element events that let a jump reach a section in a closed view. */

/** Sent to a hidden view that holds the target of a jump. It does not bubble:
 * the view that hears it shows itself. */
export const REVEAL_EVENT = "section-reveal";

/** A section or view that could not open yet now can. */
export const SECTION_READY = "section-ready";

/** The address names a new section, but the reader is already there. */
export const SECTION_SETTLED = "section-settled";
