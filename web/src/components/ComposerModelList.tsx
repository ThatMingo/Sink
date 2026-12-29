import { useState } from 'react';
import type { HarnessModelOption } from '@sink/shared';
import { findModels, groupModels, SEARCH_FROM_MODELS } from '../lib/composer-models';
import { SinkPopupItem, SinkTextField, SoftBox } from './primitives';

/**
 * The Composer's list of models, grouped by provider. A long one has a search field above it (PROVIDERS.md "Models"):
 * a cloud catalogue can be hundreds of models.
 */
export function ComposerModelList({
  models,
  chosen,
  phone,
  onPick,
}: {
  models: readonly HarnessModelOption[];
  chosen: string;
  phone: boolean;
  onPick: (modelId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const found = findModels(models, query);
  const says = models.length === 0 ? 'No models reported yet.' : 'No model has that name.';

  return (
    <>
      {models.length >= SEARCH_FROM_MODELS ? (
        <div style={{ flex: 'none' }}>
          <SinkTextField
            icon="search"
            value={query}
            onChange={setQuery}
            onClear={() => setQuery('')}
            placeholder={`Search ${models.length} models`}
            // On the phone it would bring up the keyboard over the list.
            autoFocus={!phone}
            autoComplete="off"
            width="100%"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (query.trim() && found[0]) onPick(found[0].id);
            }}
          />
        </div>
      ) : null}
      <SoftBox
        data-sink-model-list=""
        className={phone ? 'sink-phone-dock-list' : undefined}
        gap={2}
        padding="6px 0"
        box={{
          background: 'var(--on-tint-fill)',
          borderRadius: 'var(--radius-20)',
          maxHeight: phone ? undefined : 240,
        }}
      >
        {found.length === 0 ? (
          <span style={{ padding: '10px 16px', fontSize: 13, color: 'var(--text-3)' }}>{says}</span>
        ) : (
          groupModels(found).map((grp, gIdx) => (
            <div
              key={grp.label ?? `g-${gIdx}`}
              style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
            >
              {grp.label ? (
                <span
                  style={{
                    padding: '6px 16px 2px',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-3)',
                  }}
                >
                  {grp.label}
                </span>
              ) : null}
              {grp.items.map((m) => (
                <div key={m.id} style={{ display: 'grid', padding: '0 6px' }}>
                  <SinkPopupItem
                    surface="tint"
                    role="option"
                    wrap={phone}
                    label={m.label}
                    second={m.description}
                    chosen={m.id === chosen}
                    checkColor="var(--harness)"
                    onClick={() => onPick(m.id)}
                  />
                </div>
              ))}
            </div>
          ))
        )}
      </SoftBox>
    </>
  );
}
