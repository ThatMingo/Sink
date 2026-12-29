// Realistic agent prose: headings, lists, inline code, links, tables and code blocks. ~2.2 KB a block.
export const block=(i)=>`## Part ${i}: what changes in the menu

The menu sits below the logo because both share one **stacking context**. I looked at \`src/components/Nav.tsx\` and at [the notes](docs/notes-${i}.md), and the order there decides which one is drawn last. Moving the menu out of the header fixes it without a new rule.

- The header keeps its height, also on small screens.
- \`z-index\` is only set in one place, see \`src/styles/nav.css:${i}\`.
- Nothing else reads the old value.

\`\`\`ts
import { useMemo, useState } from 'react';

export function useMenu${i}(items: readonly MenuItem[], open = false) {
  const [active, setActive] = useState<string | null>(open ? items[0]?.id ?? null : null);
  const visible = useMemo(() => items.filter((item) => !item.hidden && item.level < ${i + 3}), [items]);
  // Closing keeps the last item, so the menu opens where it was.
  const toggle = (id: string) => setActive((now) => (now === id ? null : id));
  return { active, visible, toggle, count: visible.length } as const;
}
\`\`\`

| Screen | Before | After |
| --- | --- | --- |
| Computer | ${i * 3} px | ${i * 2} px |
| Phone | ${i * 5} px | ${i * 4} px |

That leaves one question: whether the *phone* should close the menu by itself after a tap. I left it as it was. The tests around it pass, and I ran the build again to be sure that nothing else changed in the bundle.

`;
export const words=(s)=>s.match(/[\s\S]{1,5}/g);
export const output=(i,kb)=>Array.from({length:Math.ceil(kb*1024/72)},(_,n)=>`src/file-${i}-${n}.ts:${n}:  const value${n} = compute(${n * i}); // ok ${'x'.repeat(12)}`).join('\n');
