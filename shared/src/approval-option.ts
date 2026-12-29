// One answer of an approval card.
export type ApprovalOptionStyle = 'harness' | 'destructive' | 'tinted' | 'secondary' | 'main';

export interface ApprovalOption {
  id: string;
  label: string;
  description?: string;
  /** What the harness goes on allowing after this answer. The card lists all of it under the answer's name. */
  remembers?: string[];
  style: ApprovalOptionStyle;
  role?: 'approve' | 'deny' | 'allow_session' | 'allow_always' | 'custom';
  /**
   * Maps to keyboard Approve / Deny shortcuts.
   * Freeform / extension questions leave this undefined so shortcuts never answer them.
   */
  shortcut?: 'approve' | 'deny';
  /**
   * Exact harness-native decision payload (e.g. Claude PermissionUpdate[],
   * Codex execpolicy/network policy amendment, Pi session scope or selected value).
   */
  payload?: unknown;
  /** Sends the answers of the card's form. */
  submitsForm?: boolean;
  /** Sends the typed answer, which must not be empty. */
  submitsInput?: boolean;
}
