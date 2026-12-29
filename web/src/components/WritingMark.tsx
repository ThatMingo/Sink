/** The mark at the end of text that is still being written. */
export function WritingMark() {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: 7,
        height: 14,
        marginLeft: 2,
        verticalAlign: -2,
        background: 'var(--harness)',
      }}
    />
  );
}
