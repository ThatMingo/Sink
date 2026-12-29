# Icons

Every icon in Sink, by name, in `icons.json`. SinkIcon draws them all from this one map.

- Each icon is drawn in a 16 × 16 box (`viewBox` 0 0 16 16) in the current text color, at the size of an `icon-*` token.
- `stroke_icons`: a stroke path `d`, drawn with round caps and round joins at its own `width`. A `dim` path, where there is one, is drawn under it at 25% opacity.
- `fill_icons`: a filled path `d`, with no stroke.
- Each icon is centered in its box by the bounds of its paths, apart from the icons in `not_centered`, which are drawn as they are.
- `outside` (the working outside Sink sign) is drawn with 2 2.4 dashes.
- The context ring is not in the map: a 20 × 20 box, two circles of radius 7.5 at 2.6 width, the track and the used share, starting at the top.
