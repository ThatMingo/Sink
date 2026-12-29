// What must always be true of a layout (tests use it).
import type { LayoutInvariants, LayoutSection, LayoutState, PanelId } from './types.js';
import { findPanelLocation, findTileById } from './queries.js';

// ----------------------------------------------------------------------------
// Universal Layout Invariants
// ----------------------------------------------------------------------------

export function computeLayoutInvariants(
  layout: LayoutState,
  openIconPopupPanelId: PanelId | null,
  collapsedPanels: ReadonlySet<PanelId>,
): LayoutInvariants {
  const isPanelInShownPlace = (panelId: PanelId): boolean => {
    const loc = findPanelLocation(layout, panelId);
    if (!loc) return false;

    if (loc.host === 'container') {
      const container = layout.containers[loc.containerId];
      return container.enabled && container.visible;
    }
    if (loc.host === 'tile') {
      const tile = findTileById(layout.mainTiles, loc.tileId);
      return Boolean(tile?.visible);
    }
    const floating = layout.floatings.find((f) => f.id === loc.floatingId);
    return Boolean(floating?.visible);
  };

  const isPanelShownInFull = (panelId: PanelId): boolean => {
    if (openIconPopupPanelId === panelId) return true;

    const loc = findPanelLocation(layout, panelId);
    if (!loc) return false;

    let section: LayoutSection | undefined;
    if (loc.host === 'container') {
      const container = layout.containers[loc.containerId];
      if (!container.enabled || !container.visible) return false;
      section = container.sections[loc.sectionIndex];
    } else if (loc.host === 'tile') {
      const tile = findTileById(layout.mainTiles, loc.tileId);
      if (!tile || !tile.visible) return false;
      section = tile.section;
    } else {
      const floating = layout.floatings.find((f) => f.id === loc.floatingId);
      if (!floating || !floating.visible) return false;
      section = floating.sections[loc.sectionIndex];
    }

    if (!section) return false;
    if (section.activeItemId !== panelId) return false;
    if (collapsedPanels.has(panelId)) return false;
    return true;
  };

  return {
    hideInlineComposerInChat: isPanelInShownPlace('composer'),
    collapseStepsInChat: isPanelInShownPlace('steps'),
    hideInlineApprovalsInChat: isPanelShownInFull('approvals'),
    hideFilesChangedInChat: isPanelInShownPlace('changed-files'),
    isPanelInShownPlace,
    isPanelShownInFull,
  };
}
