/**
 * Small structural types shared by the tree builders — kept separate so the
 * tree module does not depend on the whole API surface.
 */

/** The instance identity the office tree shows in its root node. */
export interface OfficeHealthLike {
  ok?: boolean;
  db?: boolean;
  users_loaded?: number;
  agents_running?: number;
  channels?: unknown[];
}
