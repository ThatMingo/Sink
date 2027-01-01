/**
 * An address an <img> can show an SVG's text from. Sink's server never sends an SVG as a picture, because one opened as
 * a page of its own could run scripts. So the text itself is the address (`data:`): opened in a tab of its own it is a
 * page without an origin, which reaches nothing of Sink. Never a `blob:` address: that one belongs to Sink's own.
 */
export const svgPicture = (text: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
